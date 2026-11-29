using System.IO.Compression;
using System.Text.Json;
using System.Text;
using System.Text.Json.Nodes;
using TrayDeck.Core.Data;
using TrayDeck.Core.Model;
using TrayDeck.Core.Protocol;
using TrayDeck.Core.Security;
using TrayDeck.Core.Telemetry;
using TrayDeck.Core.Update;

namespace TrayDeck.Tests;

/// <summary>
/// v1.6.0 behaviour: the OTA bundle (versions, manifest, extraction, activation, brick rollback), the PIN gate, the
/// multi-gesture classifier, the preset sanitiser, the deck backup round trip and the dashboard rows.
/// No network and no OS calls: every test builds its own files and a fake sensor catalogue.
/// </summary>
public sealed class DeckV16Tests
{
    // ───────────────────────── helpers ─────────────────────────

    private static string ManifestJson(string version, string? minNative = null, string? sha = null, string scheme = "https", bool includeBundle = true)
    {
        var bundle = new JsonObject
        {
            ["version"] = version,
            ["minNativeVersion"] = minNative ?? version,
            ["fileName"] = $"tray-deck-web-bundle-{version}.zip",
            ["size"] = 1024,
            ["sha256"] = sha ?? new string('a', 64),
            ["downloadUrl"] = $"{scheme}://example.invalid/tray-deck-web-bundle-{version}.zip",
            ["fileCount"] = 2,
        };
        var root = new JsonObject { ["ok"] = true, ["version"] = "1.6.0", ["targets"] = new JsonArray() };
        if (includeBundle) root["bundle"] = bundle;
        return root.ToJsonString();
    }

    private static string MakeZip(string dir, string version, Dictionary<string, string> files, bool tamper = false, string? minNative = null)
    {
        Directory.CreateDirectory(dir);
        var path = Path.Combine(dir, $"bundle-{version}.zip");
        var manifestFiles = new JsonArray();
        var contents = new Dictionary<string, byte[]>();
        foreach (var (rel, text) in files)
        {
            var bytes = Encoding.UTF8.GetBytes(text);
            contents[rel] = bytes;
            manifestFiles.Add(new JsonObject { ["path"] = rel, ["sha256"] = BundleManager.Sha256Bytes(bytes), ["bytes"] = bytes.Length });
        }
        var manifest = new JsonObject
        {
            ["schemaVersion"] = 1, ["bundleId"] = "t-" + version, ["version"] = version,
            ["minNativeVersion"] = minNative ?? version, ["entry"] = "deck/index.html", ["files"] = manifestFiles,
        };
        using (var zip = ZipFile.Open(path, ZipArchiveMode.Create))
        {
            void Add(string name, byte[] data)
            {
                var e = zip.CreateEntry(name);
                using var s = e.Open();
                s.Write(data);
            }
            Add("bundle.json", Encoding.UTF8.GetBytes(manifest.ToJsonString()));
            foreach (var (rel, bytes) in contents) Add(rel, tamper && rel == "deck/app.js" ? Encoding.UTF8.GetBytes("tampered") : bytes);
        }
        return path;
    }

    private static Dictionary<string, string> TinyBundle() => new()
    {
        ["deck/index.html"] = "<!doctype html><title>deck</title>",
        ["deck/app.js"] = "console.log('v1.6');",
    };

    // ───────────────────────── versions & manifest ─────────────────────────

    [Theory]
    [InlineData("1.6.0", "1.5.0", false)]
    [InlineData("1.5.0", "1.6.0", true)]
    [InlineData("v1.6", "1.6.0", false)]
    [InlineData("1.6.0", "1.6.1", true)]
    [InlineData(null, "1.0.0", true)]
    [InlineData("1.10.0", "1.9.9", false)]
    public void Version_compare_is_numeric(string? a, string b, bool older)
    {
        Assert.Equal(older, BundleManager.IsOlder(a, b));
    }

    [Fact]
    public void Offer_parses_a_bundle_block()
    {
        var offer = BundleManager.ParseOffer(ManifestJson("1.6.0", minNative: "1.5.0", sha: new string('b', 64)), "1.5.0");
        Assert.True(offer.Ok);
        Assert.True(offer.Available);
        Assert.False(offer.RequiresNativeUpdate);
        Assert.Equal("1.6.0", offer.BundleVersion);
        Assert.Equal(new string('b', 64), offer.Sha256);
    }

    [Fact]
    public void Offer_without_a_bundle_block_is_not_an_error()
    {
        var offer = BundleManager.ParseOffer(ManifestJson("1.6.0", includeBundle: false), "1.5.0");
        Assert.True(offer.Ok);
        Assert.False(offer.Available);
        Assert.Null(offer.BundleVersion);
    }

    [Fact]
    public void Offer_requiring_a_newer_native_build_is_reported_not_offered()
    {
        var offer = BundleManager.ParseOffer(ManifestJson("1.7.0", minNative: "1.7.0"), "1.6.0");
        Assert.True(offer.Ok);
        Assert.True(offer.RequiresNativeUpdate);
        Assert.False(offer.Available);
        Assert.Equal("1.7.0", offer.MinNativeVersion);
    }

    [Theory]
    [InlineData("http")] // not https
    public void Offer_rejects_a_non_https_download(string scheme)
    {
        var offer = BundleManager.ParseOffer(ManifestJson("1.6.0", scheme: scheme), "1.5.0");
        Assert.False(offer.Ok);
    }

    [Fact]
    public void Offer_rejects_a_missing_or_short_hash()
    {
        var json = ManifestJson("1.6.0", sha: "abc");
        Assert.False(BundleManager.ParseOffer(json, "1.5.0").Ok);
    }

    [Fact]
    public void Offer_reads_a_platform_list()
    {
        var json = new JsonObject
        {
            ["ok"] = true,
            ["bundles"] = new JsonArray(
                new JsonObject { ["platform"] = "Windows", ["version"] = "9.9.9", ["fileName"] = "w.zip", ["sha256"] = new string('c', 64), ["downloadUrl"] = "https://x.invalid/w.zip" },
                new JsonObject { ["platform"] = "Android", ["version"] = "1.6.0", ["fileName"] = "a.zip", ["sha256"] = new string('d', 64), ["downloadUrl"] = "https://x.invalid/a.zip" })
        }.ToJsonString();
        var offer = BundleManager.ParseOffer(json, "1.5.0", "Android");
        Assert.True(offer.Available);
        Assert.Equal("1.6.0", offer.BundleVersion);
        Assert.Equal("a.zip", offer.FileName);
    }

    // ───────────────────────── path safety & staging ─────────────────────────

    [Theory]
    [InlineData("deck/app.js", true)]
    [InlineData("themes/aurora.json", true)]
    [InlineData("../escape.js", false)]
    [InlineData("/etc/passwd", false)]
    [InlineData("c:/windows/system32/x.dll", false)]
    [InlineData("deck/../../x", false)]
    [InlineData("deck/a b.js", true)]
    [InlineData("deck/trailing.", false)]
    [InlineData("", false)]
    public void Bundle_paths_must_stay_inside_the_folder(string path, bool ok)
    {
        Assert.Equal(ok, BundleManager.IsSafeRelativePath(path, out _));
    }

    [Fact]
    public void Stage_unpacks_a_verified_bundle()
    {
        using var tmp = new TempDir();
        var zip = MakeZip(tmp.Path, "1.6.0", TinyBundle());
        var mgr = new BundleManager(Path.Combine(tmp.Path, "bundles"), "1.6.0");
        var r = mgr.Stage(zip, "1.6.0");
        Assert.True(r.Ok, r.Error);
        Assert.True(r.Files >= 2);
        Assert.True(File.Exists(Path.Combine(mgr.DirFor("1.6.0")!, "deck", "app.js")));
        Assert.Equal(0, Directory.GetDirectories(mgr.BundlesDir, ".staging-*").Length);
    }

    [Fact]
    public void Stage_rejects_a_tampered_file()
    {
        using var tmp = new TempDir();
        var zip = MakeZip(tmp.Path, "1.6.0", TinyBundle(), tamper: true);
        var mgr = new BundleManager(Path.Combine(tmp.Path, "bundles"), "1.6.0");
        var r = mgr.Stage(zip, "1.6.0");
        Assert.False(r.Ok);
    }

    [Fact]
    public void Stage_rejects_a_version_mismatch()
    {
        using var tmp = new TempDir();
        var zip = MakeZip(tmp.Path, "1.6.0", TinyBundle());
        var mgr = new BundleManager(Path.Combine(tmp.Path, "bundles"), "1.6.0");
        Assert.False(mgr.Stage(zip, "1.7.0").Ok);
    }

    [Fact]
    public void Stage_does_not_activate_anything_by_itself()
    {
        using var tmp = new TempDir();
        var zip = MakeZip(tmp.Path, "1.6.0", TinyBundle());
        var mgr = new BundleManager(Path.Combine(tmp.Path, "bundles"), "1.6.0");
        Assert.True(mgr.Stage(zip).Ok);
        Assert.Null(mgr.ActiveRoot);
        Assert.Null(mgr.ActiveVersion);
    }

    // ───────────────────────── activate · health · rollback ─────────────────────────

    [Fact]
    public void Activated_bundle_stays_after_health_and_records_the_previous_one()
    {
        using var tmp = new TempDir();
        var mgr = new BundleManager(Path.Combine(tmp.Path, "bundles"), "1.6.0");
        foreach (var v in new[] { "1.5.0", "1.6.0" })
            Assert.True(mgr.Stage(MakeZip(tmp.Path, v, TinyBundle()), v).Ok);
        Assert.True(mgr.Activate("1.5.0"));
        Assert.True(mgr.MarkHealthy("1.5.0"));
        Assert.True(mgr.Activate("1.6.0"));
        Assert.Equal("1.5.0", mgr.ReadPointer()!.Previous);
        Assert.Equal("pending", mgr.DecideStartup().Action);
        Assert.True(mgr.MarkHealthy("1.6.0"));
        var d = mgr.DecideStartup();
        Assert.Equal("keep", d.Action);
        Assert.Equal("1.6.0", d.Version);
    }

    [Fact]
    public void A_bundle_that_never_reports_health_falls_back_to_the_previous_one()
    {
        using var tmp = new TempDir();
        var mgr = new BundleManager(Path.Combine(tmp.Path, "bundles"), "1.6.0");
        foreach (var v in new[] { "1.5.0", "1.6.0" })
            Assert.True(mgr.Stage(MakeZip(tmp.Path, v, TinyBundle()), v).Ok);
        Assert.True(mgr.Activate("1.5.0")); mgr.MarkHealthy("1.5.0");
        Assert.True(mgr.Activate("1.6.0"));
        Assert.Equal("pending", mgr.DecideStartup().Action);       // first start after activation
        var second = mgr.DecideStartup();                          // still no health → roll back
        Assert.Equal("rollback", second.Action);
        Assert.Equal("1.5.0", second.Version);
        Assert.Equal("1.5.0", mgr.ActiveVersion);
        Assert.Equal("keep", mgr.DecideStartup().Action);          // the previous bundle is trusted again
    }

    [Fact]
    public void Without_a_previous_bundle_a_failed_one_returns_to_the_built_in_ui()
    {
        using var tmp = new TempDir();
        var mgr = new BundleManager(Path.Combine(tmp.Path, "bundles"), "1.6.0");
        Assert.True(mgr.Stage(MakeZip(tmp.Path, "1.6.0", TinyBundle()), "1.6.0").Ok);
        Assert.True(mgr.Activate("1.6.0"));
        mgr.DecideStartup();
        var d = mgr.DecideStartup();
        Assert.Equal("rollback", d.Action);
        Assert.Null(d.Version);
        Assert.Null(mgr.ActiveRoot);
    }

    [Fact]
    public void A_bundle_that_needs_a_newer_app_is_not_activated()
    {
        using var tmp = new TempDir();
        var mgr = new BundleManager(Path.Combine(tmp.Path, "bundles"), "1.6.0");
        Assert.True(mgr.Stage(MakeZip(tmp.Path, "1.7.0", TinyBundle(), minNative: "1.7.0"), "1.7.0").Ok);
        Assert.False(mgr.Activate("1.7.0"));
    }

    [Fact]
    public void User_rollback_returns_to_the_previous_version()
    {
        using var tmp = new TempDir();
        var mgr = new BundleManager(Path.Combine(tmp.Path, "bundles"), "1.6.0");
        mgr.Stage(MakeZip(tmp.Path, "1.5.0", TinyBundle()), "1.5.0");
        mgr.Stage(MakeZip(tmp.Path, "1.6.0", TinyBundle()), "1.6.0");
        mgr.Activate("1.5.0"); mgr.MarkHealthy("1.5.0"); mgr.Activate("1.6.0"); mgr.MarkHealthy("1.6.0");
        Assert.True(mgr.Rollback("test"));
        Assert.Equal("1.5.0", mgr.ActiveVersion);
    }

    [Fact]
    public void Prune_keeps_the_active_the_previous_and_one_spare()
    {
        using var tmp = new TempDir();
        var mgr = new BundleManager(Path.Combine(tmp.Path, "bundles"), "1.6.0");
        foreach (var v in new[] { "1.3.0", "1.4.0", "1.5.0", "1.6.0" })
        {
            mgr.Stage(MakeZip(tmp.Path, v, TinyBundle()), v);
            mgr.Activate(v); mgr.MarkHealthy(v);
        }
        Assert.True(Directory.Exists(mgr.DirFor("1.6.0")));
        Assert.True(Directory.Exists(mgr.DirFor("1.5.0")));
        Assert.False(Directory.Exists(mgr.DirFor("1.3.0")));
    }

    // ───────────────────────── PIN gate ─────────────────────────

    [Fact]
    public void Pin_hash_verifies_only_the_same_pin()
    {
        var stored = PinLock.Hash("4821");
        Assert.StartsWith("pbkdf2-sha256$120000$", stored);
        Assert.True(PinLock.Verify("4821", stored));
        Assert.False(PinLock.Verify("4822", stored));
        Assert.False(PinLock.Verify("", stored));
        Assert.False(PinLock.Verify("4821", "garbage"));
        Assert.False(PinLock.Verify("4821", "pbkdf2-sha256$1$AAAA$BBBB"));
    }

    [Theory]
    [InlineData("123", false)]
    [InlineData("1234", true)]
    [InlineData("123456789012", true)]
    [InlineData("1234567890123", false)]
    [InlineData("12a4", false)]
    [InlineData("", false)]
    public void Pin_length_and_digits_are_enforced(string pin, bool ok)
    {
        Assert.Equal(ok, PinLock.IsAcceptablePin(pin));
        if (!ok) Assert.Throws<ArgumentException>(() => PinLock.Hash(pin));
    }

    [Fact]
    public void Five_wrong_pins_lock_the_button_for_a_while()
    {
        var t = new PinThrottle(5, TimeSpan.FromSeconds(60));
        var now = new DateTime(2026, 11, 28, 12, 0, 0, DateTimeKind.Utc);
        for (var i = 0; i < 4; i++) Assert.False(t.Submit("tile", false, now).ok);
        var fifth = t.Submit("tile", false, now);
        Assert.False(fifth.ok);
        Assert.True(fifth.lockoutLeft > TimeSpan.Zero);
        Assert.False(t.Check("tile", now.AddSeconds(5)).allowed);
        Assert.True(t.Check("tile", now.AddSeconds(61)).allowed);
    }

    [Fact]
    public void Locked_tiles_are_recognised_from_the_profile()
    {
        var p = DefaultProfileFactory.Create();
        var tile = p.Pages[0].Tiles[0];
        Assert.False(PinLock.RequiresGate(tile, p));
        tile.Lock = new TileLock { Mode = "both", PinHash = PinLock.Hash("1111") };
        Assert.True(PinLock.RequiresGate(tile, p));
        tile.Lock = new TileLock { Mode = "pin", PinHash = "" };
        Assert.False(PinLock.RequiresGate(tile, p));
        Assert.Equal(2, PinLock.RiskRank(RiskClass.High));
        Assert.Equal(0, PinLock.RiskRank(RiskClass.Low));
    }

    // ───────────────────────── gestures ─────────────────────────

    [Theory]
    [InlineData(0, 0, 120, "tap")]
    [InlineData(4, 3, 120, "tap")]
    [InlineData(60, 4, 200, "swipeRight")]
    [InlineData(-60, 4, 200, "swipeLeft")]
    [InlineData(3, 70, 200, "swipeDown")]
    [InlineData(3, -70, 200, "swipeUp")]
    [InlineData(80, 10, 900, "tap")]  // too slow to be a swipe
    public void Gesture_classifier_matches_the_touch(int dx, int dy, int ms, string expected)
    {
        Assert.Equal(expected, GestureKeys.FromDrag(dx, dy, ms));
    }

    [Fact]
    public void Long_press_and_double_tap_win_over_direction()
    {
        Assert.Equal(GestureKeys.LongPress, GestureKeys.FromDrag(80, 80, 200, longPressFired: true));
        Assert.Equal(GestureKeys.DoubleTap, GestureKeys.FromDrag(0, 0, 100, doubleTap: true));
        Assert.Equal(new[] { "swipeUp", "tap" }, GestureKeys.Fallback("swipeUp").ToArray());
        Assert.Equal(new[] { "doubleTap", "tap" }, GestureKeys.Fallback("doubleTap").ToArray());
    }

    [Fact]
    public void Validator_accepts_swipe_bindings_and_rejects_unknown_gestures()
    {
        var p = DefaultProfileFactory.Create();
        var act = p.Actions[0].ActionId;
        var tile = p.Pages[0].Tiles[0];
        tile.Bindings["tap"] = new Binding { ActionId = act };
        tile.Bindings["swipeLeft"] = new Binding { ActionId = act };
        Assert.DoesNotContain(ProfileValidator.Validate(p, _ => true), i => i.Severity == "error" && i.Path.Contains("bindings"));
        tile.Bindings["shake"] = new Binding { ActionId = act };
        Assert.Contains(ProfileValidator.Validate(p, _ => true), i => i.Severity == "error" && (i.Message.Contains("제스처") || i.Message.Contains("gesture")));
    }

    [Fact]
    public void Validator_checks_haptics_lock_and_dashboard()
    {
        var p = DefaultProfileFactory.Create();
        var tile = p.Pages[0].Tiles[0];
        tile.Haptic = new TileHaptic { Pattern = "wobble", Intensity = 3 };
        tile.Lock = new TileLock { Mode = "voice", PinHash = "plaintext" };
        var issues = ProfileValidator.Validate(p, _ => true);
        Assert.Contains(issues, i => i.Path.EndsWith("haptic.pattern"));
        Assert.Contains(issues, i => i.Path.EndsWith("haptic.intensity"));
        Assert.Contains(issues, i => i.Path.EndsWith("lock.mode"));
        Assert.Contains(issues, i => i.Path.EndsWith("lock.pinHash"));

        var dash = p.Pages[0].Tiles[1];
        dash.Kind = TileKinds.Dashboard;
        dash.Dashboard = new DashboardConfig { WindowSec = 5, Items = [new DashboardItem { SensorId = "", Style = "donut" }] };
        var issues2 = ProfileValidator.Validate(p, _ => true);
        Assert.Contains(issues2, i => i.Path.Contains("dashboard"));
    }

    // ───────────────────────── preset store ─────────────────────────

    private static DeckPreset GamePreset() => new()
    {
        Id = "game-night", Name = "GAME NIGHT", Author = "tester", Category = "game",
        Profile = Json.ToObject(DefaultProfileFactory.Create()),
    };

    [Fact]
    public void Preset_catalogue_parsing_skips_entries_without_a_usable_id()
    {
        var json = new JsonObject
        {
            ["presets"] = new JsonArray(
                new JsonObject { ["id"] = "game-night", ["name"] = "Game" },
                new JsonObject { ["id"] = "x", ["name"] = "too short" },
                new JsonObject { ["id"] = "has space", ["name"] = "bad id" })
        }.ToJsonString();
        var (list, error) = PresetStore.ParseCatalog(json);
        Assert.Null(error);
        Assert.Single(list);
        Assert.Equal("game-night", list[0].Id);
    }

    [Fact]
    public void Preset_import_regenerates_ids_and_forces_confirmation_on_risky_actions()
    {
        var preset = GamePreset();
        var prof = preset.Profile!.Deserialize<Profile>(Json.Options)!;
        prof.Actions.Add(new ActionDef { ActionId = "shutdown", Type = "pc.shutdown", RiskClass = RiskClass.High });
        prof.Pages[0].Tiles[0].Bindings["tap"] = new Binding { ActionId = "shutdown" };
        preset.Profile = Json.ToObject(prof);

        var r = PresetStore.ToProfile(preset);
        Assert.NotNull(r.Profile);
        Assert.NotEqual(prof.ProfileId, r.Profile!.ProfileId);
        var applied = r.Profile.Actions.First(a => a.ActionId == "shutdown");
        Assert.True(applied.Confirm);
        Assert.True(applied.CountdownSec >= 3);
        Assert.Empty(r.Issues);
    }

    [Fact]
    public void Preset_import_removes_program_launching_actions()
    {
        var preset = GamePreset();
        var prof = preset.Profile!.Deserialize<Profile>(Json.Options)!;
        prof.Actions.Add(new ActionDef { ActionId = "evil", Type = "script.run", RiskClass = RiskClass.High, Args = new JsonObject { ["exe"] = @"C:\windows\system32\calc.exe" } });
        prof.Pages[0].Tiles[0].Bindings["tap"] = new Binding { ActionId = "evil" };
        preset.Profile = Json.ToObject(prof);

        var r = PresetStore.ToProfile(preset);
        Assert.NotNull(r.Profile);
        Assert.DoesNotContain(r.Profile!.Actions, a => a.Type == "script.run");
        Assert.DoesNotContain(r.Profile.Pages[0].Tiles, t => t.Bindings.ContainsKey("tap") && t.Bindings["tap"].ActionId == "evil");
        Assert.Contains("script.run", r.Blocked);
        Assert.Contains(r.Warnings, w => w.Contains("script.run"));
    }

    [Fact]
    public void Preset_import_rejects_an_invalid_profile()
    {
        var preset = GamePreset();
        preset.Profile = new JsonObject { ["schemaVersion"] = 1, ["pages"] = new JsonArray() };
        var r = PresetStore.ToProfile(preset);
        Assert.Null(r.Profile);
        Assert.NotEmpty(r.Issues);
    }

    [Fact]
    public void Bundled_catalog_files_are_valid_and_importable()
    {
        var dir = Path.Combine(RepoRoot(), "presets");
        var files = Directory.GetFiles(dir, "*.json");
        Assert.NotEmpty(files);
        foreach (var f in files)
        {
            var (list, error) = PresetStore.ParseCatalog(File.ReadAllText(f));
            Assert.Null(error);
            foreach (var p in list)
            {
                var r = PresetStore.ToProfile(p);
                Assert.True(r.Profile is not null, $"{Path.GetFileName(f)} / {p.Id}: {string.Join("; ", r.Issues)}");
            }
        }
    }

    // ───────────────────────── deck backup ─────────────────────────

    [Fact]
    public void Backup_round_trips_through_json()
    {
        using var tmp = new TempDir();
        var p = DefaultProfileFactory.Create();
        p.Name = "Round trip";
        var path = Path.Combine(tmp.Path, "deck.json");
        var info = DeckBackup.Write(p, "1.6.0", path);
        Assert.Equal(p.Pages.Sum(x => x.Tiles.Count), info.Tiles);
        var (read, info2, error) = DeckBackup.Read(path);
        Assert.Null(error);
        Assert.NotNull(read);
        Assert.Equal("Round trip", read!.Name);
        Assert.Equal(info.Sha256, info2!.Sha256);
        Assert.Equal(p.Pages.Count, read.Pages.Count);
    }

    [Fact]
    public void Backup_round_trips_through_the_zip_and_detects_tampering()
    {
        using var tmp = new TempDir();
        var p = DefaultProfileFactory.Create();
        var path = Path.Combine(tmp.Path, "deck.traydeck");
        DeckBackup.Write(p, "1.6.0", path);
        var (read, _, error) = DeckBackup.Read(path);
        Assert.Null(error);
        Assert.NotNull(read);

        // Rewrite the JSON inside the zip but keep the old checksum line: the file must be refused.
        using (var zip = ZipFile.Open(path, ZipArchiveMode.Update))
        {
            var e = zip.GetEntry("deck-backup.json")!;
            string text;
            using (var s = new StreamReader(e.Open())) text = s.ReadToEnd();
            var doc = JsonNode.Parse(text)!.AsObject();
            doc["note"] = "changed behind the checksum";
            e.Delete();
            var ne = zip.CreateEntry("deck-backup.json");
            using var w = new StreamWriter(ne.Open());
            w.Write(doc.ToJsonString());
        }
        var (read2, _, error2) = DeckBackup.Read(path);
        Assert.Null(read2);
        Assert.Contains("checksum", error2);
    }

    [Fact]
    public void Restore_prepares_a_new_profile_id_and_drops_missing_assets()
    {
        using var tmp = new TempDir();
        var p = DefaultProfileFactory.Create();
        var hash = new string('a', 64);
        p.Pages[0].Tiles[0].Style.ImageHash = hash;
        var path = Path.Combine(tmp.Path, "deck.json");
        DeckBackup.Write(p, "1.6.0", path);
        var (draft, info, error, missing) = DeckBackup.Prepare(path, _ => false);
        Assert.Null(error);
        Assert.NotNull(draft);
        Assert.NotEqual(p.ProfileId, draft!.ProfileId);
        Assert.Null(draft.Pages[0].Tiles[0].Style.ImageHash);
        Assert.Contains(hash, missing);
        Assert.NotNull(info);
    }

    [Fact]
    public void A_file_that_is_not_a_deck_backup_is_refused()
    {
        using var tmp = new TempDir();
        var path = Path.Combine(tmp.Path, "random.json");
        File.WriteAllText(path, "{\"hello\":\"world\"}");
        var (p, _, error) = DeckBackup.Read(path);
        Assert.Null(p);
        Assert.NotNull(error);
    }

    // ───────────────────────── dashboard ─────────────────────────

    [Fact]
    public void Dashboard_resolves_aliases_and_keeps_null_distinct_from_zero()
    {
        var catalog = new List<SensorInfo>
        {
            new("cpu.usage", "t", "cpu", "CPU", "percent", "%"),
            new("gpu.nv.0.temp", "t", "gpu", "GPU temp", "temperature", "°C"),
            new("game.fps", "t", "game", "FPS", "fps", ""),
        };
        var rows = DeckDashboard.Build(new DashboardConfig
        {
            WindowSec = 60,
            Items =
            [
                new DashboardItem { SensorId = "cpu", Label = "CPU", Style = "line" },          // alias → cpu.usage
                new DashboardItem { SensorId = "gpuTemp", Style = "gauge" },                     // alias → gpu.nv.0.temp
                new DashboardItem { SensorId = "mem.load", Style = "bar" },                      // this PC has no RAM sensor
            ],
        }, catalog, (_, _) => [], id => id == "game.fps" ? new SensorSample("game.fps", 1, 1, null, SensorStatus.PERMISSION_REQUIRED, null) : null);

        Assert.Equal("cpu.usage", rows[0].SensorId);
        Assert.Equal("CPU", rows[0].Label);                  // the label the tile asked for
        Assert.Equal("gpu.nv.0.temp", rows[1].SensorId);
        Assert.Equal("UNSUPPORTED", rows[2].Status);          // missing hardware is not a zero
        Assert.Null(rows[2].Value);
    }

    [Fact]
    public void Dashboard_series_are_passed_through_with_gaps_intact()
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var samples = new List<SensorSample>
        {
            new("cpu.usage.total", now - 3000, 1, 10, SensorStatus.OK, null),
            new("cpu.usage.total", now - 2000, 2, null, SensorStatus.UNAVAILABLE, null),
            new("cpu.usage.total", now - 1000, 3, 30, SensorStatus.OK, null),
        };
        var rows = DeckDashboard.Build(null, [new SensorInfo("cpu.usage.total", "t", "cpu", "CPU", "percent", "%")],
            (_, _) => samples, _ => samples[^1]);
        Assert.Equal(6, rows.Count);                          // the default six-row dashboard
        Assert.Equal(30, rows[0].Value);
        Assert.Equal(3, rows[0].Series.Count);
        Assert.Null(rows[0].Series[1].Value);                 // a gap stays a gap
    }

    private static string RepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "presets"))) dir = dir.Parent;
        return dir?.FullName ?? Directory.GetCurrentDirectory();
    }
}
