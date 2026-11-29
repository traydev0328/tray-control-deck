using System.Text.Json;
using System.Text.Json.Nodes;
using TrayDeck.Core.Data;
using TrayDeck.Core.I18n;
using TrayDeck.Core.Model;
using TrayDeck.Core.Network;
using TrayDeck.Core.Protocol;
using TrayDeck.Core.Telemetry;
using TrayDeck.Core.Update;

namespace TrayDeck.Core.Engine;

/// <summary>
/// v1.6.0 additions to the composition root: the OTA bundle manager, the live dashboard rows, the device-side deck
/// editor (<c>profile.edit</c>) and the settings that point the browser surfaces at the active bundle.
/// Kept in a partial file so the v1.5 engine code that the release was tested on stays untouched.
/// </summary>
public sealed partial class EngineHost
{
    private BundleManager? _bundle;
    public const string PublicVersionManifest = "https://tray-control-deck.pages.dev/api/version";
    public const string PublicPresetCatalog = "https://tray-control-deck.pages.dev/api/presets";

    // ───────────────────────── OTA bundle ─────────────────────────

    // ───────────────────────── community preset store ─────────────────────────

    private Data.PresetStore? _presetStore;
    private (List<DeckPreset> List, DateTime AtUtc)? _presetCache;

    public Data.PresetStore PresetCatalogStore => _presetStore ??= new Data.PresetStore();

    /// <summary>
    /// Catalogue = the bundled presets that ship with this build (offline, one per file in <c>presets/</c>) merged with
    /// the public catalogue. A network failure is not fatal: the bundled ones still list and the error is reported.
    /// </summary>
    public async Task<(List<DeckPreset> presets, string? error, DateTime at)> PresetsAsync(bool force, CancellationToken ct)
    {
        if (!force && _presetCache is { } c && DateTime.UtcNow - c.AtUtc < TimeSpan.FromMinutes(30)) return (c.List, null, c.AtUtc);
        var list = BundledPresets();
        string? error = null;
        try
        {
            var r = await PresetCatalogStore.FetchAsync(PublicPresetCatalog, ct);
            if (r.Ok) list.AddRange(r.Presets.Where(p => list.All(x => x.Id != p.Id)));
            else error = r.Error;
        }
        catch (Exception ex) { error = ex.Message; }
        _presetCache = (list, DateTime.UtcNow);
        return (list, error, DateTime.UtcNow);
    }

    /// <summary>Presets that ship inside the app / active bundle (<c>presets/*.json</c>), so the store works offline.</summary>
    public List<DeckPreset> BundledPresets()
    {
        var list = new List<DeckPreset>();
        var roots = new[] { Bundle.ActiveRoot is { } b ? Path.Combine(b, "presets") : null, Path.Combine(AppContext.BaseDirectory, "presets") }
            .Where(x => x is not null).Select(x => x!).Distinct().ToArray();
        foreach (var dir in roots)
        {
            if (!Directory.Exists(dir)) continue;
            foreach (var file in Directory.EnumerateFiles(dir, "*.json").OrderBy(x => x).Take(100))
            {
                try
                {
                    if (new FileInfo(file).Length > Data.PresetStore.MaxPresetProfileBytes) continue;
                    var (items, _) = Data.PresetStore.ParseCatalog(File.ReadAllText(file));
                    list.AddRange(items.Where(p => list.All(x => x.Id != p.Id)));
                }
                catch { }
            }
        }
        return list;
    }

    public JsonObject PresetsJson(List<DeckPreset> list, string? error, DateTime at) => new()
    {
        ["ok"] = true,
        ["error"] = error,
        ["at"] = at.ToString("O"),
        ["presets"] = new JsonArray(list.Select(p => (JsonNode)new JsonObject
        {
            ["id"] = p.Id, ["name"] = p.Name, ["names"] = p.Names is null ? null : Json.ToObject(p.Names),
            ["author"] = p.Author, ["description"] = p.Description,
            ["descriptions"] = p.Descriptions is null ? null : Json.ToObject(p.Descriptions),
            ["tags"] = new JsonArray(p.Tags.Select(x => (JsonNode)x!).ToArray()), ["category"] = p.Category, ["thumb"] = p.Thumb,
            ["downloads"] = p.Downloads, ["pages"] = p.Profile?["pages"] is JsonArray pa ? pa.Count : 0,
        }).ToArray()),
    };

    /// <summary>Imports a preset (from the cached catalogue or a pasted document) into a new draft profile.</summary>
    public (JsonObject result, Profile? draft) ImportPreset(DeckPreset preset)
    {
        var import = Data.PresetStore.ToProfile(preset, _active);
        if (import.Profile is null)
            return (new JsonObject { ["ok"] = false, ["issues"] = new JsonArray(import.Issues.Take(8).Select(x => (JsonNode)JsonValue.Create(x)).ToArray()) }, null);
        SaveDraft(import.Profile);
        Audit.Add("profile", "PRESET_IMPORTED", "info", $"{import.Profile.Name} from {preset.Author ?? "community"}");
        return (new JsonObject
        {
            ["ok"] = true, ["profileId"] = import.Profile.ProfileId, ["name"] = import.Profile.Name,
            ["pages"] = import.Profile.Pages.Count, ["tiles"] = import.Profile.Pages.Sum(x => x.Tiles.Count),
            ["warnings"] = new JsonArray(import.Warnings.Take(10).Select(x => (JsonNode)JsonValue.Create(x)).ToArray()),
            ["blocked"] = new JsonArray(import.Blocked.Select(x => (JsonNode)JsonValue.Create(x)).ToArray()),
        }, import.Profile);
    }

    /// <summary>Full-source web bundle shared by the desktop host and the tablet (see BundleManager).</summary>
    public BundleManager Bundle => _bundle ??= new BundleManager(Path.Combine(Options.DataRoot, "bundles"), ProtocolInfo.AppVersion);

    /// <summary>
    /// Runs the start-up decision before the browser surfaces are served: a bundle that never painted is rolled back
    /// first, then the Studio / web deck roots are pointed at the active bundle when there is one.
    /// </summary>
    public BundleDecision ApplyBundleAtStartup()
    {
        var decision = Bundle.DecideStartup();
        if (decision.Action == "rollback")
            Log.Warn("update", "BUNDLE_ROLLED_BACK", decision.Reason ?? "");
        ApplyBundleUiRoots();
        return decision;
    }

    /// <summary>Points the served Studio / web deck at the active bundle (null → the copies shipped with the build).</summary>
    public void ApplyBundleUiRoots()
    {
        var root = Bundle.ActiveRoot;
        DeckServer.StudioRoot = root is not null && Directory.Exists(Path.Combine(root, "studio"))
            ? Path.Combine(root, "studio")
            : Path.Combine(AppContext.BaseDirectory, "studio");
        DeckServer.WebDeckRoot = root is not null && Directory.Exists(Path.Combine(root, "deck"))
            ? Path.Combine(root, "deck")
            : Path.Combine(AppContext.BaseDirectory, "webdeck");
        // The tablet fetches a bundle through the PC when it has no internet (same file the PC just verified).
        BundleFileForDevice = root is not null && Bundle.ActiveVersion is { } v
            ? Path.Combine(Bundle.Root, "downloads", $"tray-deck-web-bundle-{v}.zip")
            : null;
    }

    /// <summary>Path of the verified bundle ZIP this engine can hand to a paired device (null when none).</summary>
    public string? BundleFileForDevice { get; private set; }

    public async Task<JsonObject> CheckBundleAsync(bool force, CancellationToken ct)
    {
        if (!force && _bundleOfferCache is { } cached && DateTime.UtcNow - cached.AtUtc < TimeSpan.FromHours(6))
            return BundleOfferJson(cached.Offer, cached.AtUtc);
        var offer = await Bundle.CheckAsync(PublicVersionManifest, Platform.Name, ct);
        _bundleOfferCache = (offer, DateTime.UtcNow);
        return BundleOfferJson(offer, DateTime.UtcNow);
    }

    private (BundleOffer Offer, DateTime AtUtc)? _bundleOfferCache;

    public JsonObject BundleOfferJson(BundleOffer offer, DateTime checkedAt) => new()
    {
        ["ok"] = offer.Ok,
        ["error"] = offer.Error,
        ["native"] = ProtocolInfo.AppVersion,
        ["version"] = offer.BundleVersion,
        ["minNativeVersion"] = offer.MinNativeVersion,
        ["available"] = offer.Available,
        ["requiresNativeUpdate"] = offer.RequiresNativeUpdate,
        ["requiresNativeVersion"] = offer.RequiresNativeUpdate ? offer.MinNativeVersion : null,
        ["fileName"] = offer.FileName,
        ["size"] = offer.Size,
        ["sha256"] = offer.Sha256,
        ["downloadUrl"] = offer.DownloadUrl,
        ["fileCount"] = offer.FileCount,
        ["notesUrl"] = offer.NotesUrl,
        ["checkedAt"] = checkedAt.ToString("O"),
        ["state"] = Bundle.StateJson(),
    };

    /// <summary>Download → verify → stage → activate. The new UI appears after the next reload; health is reported by the page.</summary>
    public async Task<JsonObject> ApplyBundleAsync(IProgress<int>? progress, CancellationToken ct)
    {
        var (offer, stage, activated) = await Bundle.ApplyAsync(PublicVersionManifest, Platform.Name, progress, ct);
        if (activated) ApplyBundleUiRoots();
        Audit.Add("update", activated ? "BUNDLE_ACTIVATED" : "BUNDLE_APPLY_FAILED", activated ? "info" : "warning",
            $"{offer.BundleVersion}: {stage.Error ?? "ok"}");
        return new JsonObject
        {
            ["ok"] = activated,
            ["version"] = stage.Version ?? offer.BundleVersion,
            ["files"] = stage.Files,
            ["bytes"] = stage.Bytes,
            ["sha256"] = stage.Sha256,
            ["error"] = stage.Error,
            ["offer"] = BundleOfferJson(offer, DateTime.UtcNow),
            ["state"] = Bundle.StateJson(),
        };
    }

    public JsonObject RollbackBundle(string reason = "user")
    {
        var ok = Bundle.Rollback(reason);
        if (ok) ApplyBundleUiRoots();
        Audit.Add("update", "BUNDLE_ROLLED_BACK", "warning", reason);
        return new JsonObject { ["ok"] = ok, ["state"] = Bundle.StateJson() };
    }

    // ───────────────────────── live dashboard ─────────────────────────

    /// <summary>Resolved dashboard rows for a tile (or the default six-gauge layout).</summary>
    public JsonObject DashboardJson(DashboardConfig? config, int? windowSec = null)
    {
        var cfg = config is { Items.Count: > 0 } ? config : DashboardConfig.Default();
        if (windowSec is > 0) cfg = new DashboardConfig { Items = cfg.Items, WindowSec = windowSec.Value, CountUp = cfg.CountUp };
        var rows = DeckDashboard.Build(cfg, Sensors.Catalog, (id, n) => Sensors.History(id, n), id => Sensors.Latest(id));
        var arr = new JsonArray();
        foreach (var r in rows)
        {
            var series = new JsonArray();
            foreach (var (ts, v) in r.Series) series.Add(new JsonArray(ts, v is null ? null : JsonValue.Create(v.Value)));
            arr.Add(new JsonObject
            {
                ["sensorId"] = r.SensorId, ["label"] = r.Label, ["unit"] = r.Unit, ["style"] = r.Style,
                ["min"] = r.Min, ["max"] = r.Max, ["value"] = r.Value, ["status"] = r.Status, ["text"] = r.Text, ["series"] = series,
            });
        }
        return new JsonObject { ["windowSec"] = cfg.WindowSec, ["countUp"] = cfg.CountUp, ["rows"] = arr, ["catalogSize"] = Sensors.Catalog.Count };
    }

    // ───────────────────────── deck editor (device → PC) ─────────────────────────

    /// <summary>
    /// A backup taken on the tablet (or in Studio) restored from the deck: always a *new* profile, so the deck currently
    /// on screen is never replaced by accident. Assets this PC does not have are dropped and reported.
    /// </summary>
    private void HandleDeckRestore(ClientSession s, JsonObject b)
    {
        var requestId = b.GetString("requestId", 64) ?? "";
        void Reply(bool ok, string? profileId, JsonNode? issues, string? error) =>
            s.Send(MessageTypes.DeckRestoreResult, new JsonObject { ["requestId"] = requestId, ["ok"] = ok, ["profileId"] = profileId, ["issues"] = issues, ["error"] = error });
        try
        {
            if (b["profile"] is not JsonObject node) { Reply(false, null, null, "profile required"); return; }
            var p = node.Deserialize<Profile>(Json.Options);
            if (p is null || p.Pages.Count == 0) { Reply(false, null, null, "profile is invalid"); return; }
            if (p.Pages.Sum(x => x.Tiles.Count) > ProfileValidator.MaxTilesTotal) { Reply(false, null, null, "profile is too large"); return; }
            p.ProfileId = "p" + Guid.NewGuid().ToString("N")[..10];
            p.Revision = 0;
            p.Name = (b.GetString("name", 60) ?? p.Name ?? Loc.T("가져온 조작대"));
            if (p.Name.Length > 60) p.Name = p.Name[..60];
            var missing = new List<string>();
            foreach (var pg in p.Pages)
            {
                if (pg.Background?.AssetHash is { } bh && !Assets.Exists(bh)) { pg.Background.AssetHash = null; missing.Add(bh); }
                foreach (var tl in pg.Tiles)
                {
                    if (tl.Style?.ImageHash is { } ih && !Assets.Exists(ih)) { tl.Style.ImageHash = null; missing.Add(ih); }
                    if (tl.Media?.AssetHash is { } mh && !Assets.Exists(mh)) { tl.Media.AssetHash = null; if (tl.Kind == TileKinds.Video) tl.Kind = TileKinds.Action; missing.Add(mh); }
                }
            }
            var (ok, _, issues) = Apply(p, Loc.T("조작대 백업에서 가져옴"));
            if (!ok)
            {
                Reply(false, null, new JsonArray(issues.Take(8).Select(i => (JsonNode)JsonValue.Create(i.Path + ": " + i.Message)).ToArray()), "validation");
                return;
            }
            Audit.Add("profile", "DECK_RESTORED_FROM_DEVICE", "info", $"{s.DeviceName}: {p.Name} ({missing.Count} missing assets)");
            Reply(true, p.ProfileId, new JsonArray(missing.Take(20).Select(x => (JsonNode)JsonValue.Create(x)).ToArray()), null);
        }
        catch (Exception ex) { Reply(false, null, null, ex.Message); }
    }

    /// <summary>Community preset import from the tablet: sanitised by <see cref="PresetStore"/> first.</summary>
    private void HandlePresetImport(ClientSession s, JsonObject b)
    {
        var requestId = b.GetString("requestId", 64) ?? "";
        try
        {
            DeckPreset? preset = null;
            if (b["preset"] is JsonObject raw) { try { preset = raw.Deserialize<DeckPreset>(Json.Options); } catch { } }
            if (preset is null) { s.Send(MessageTypes.PresetImportResult, new JsonObject { ["requestId"] = requestId, ["ok"] = false, ["error"] = "preset required" }); return; }
            var (result, _) = ImportPreset(preset);
            result["requestId"] = requestId;
            s.Send(MessageTypes.PresetImportResult, result);
        }
        catch (Exception ex) { s.Send(MessageTypes.PresetImportResult, new JsonObject { ["requestId"] = requestId, ["ok"] = false, ["error"] = ex.Message }); }
    }

    /// <summary>
    /// The tablet's in-app editor commits through the same validate → revision → broadcast path as the Studio.
    /// A base revision that no longer matches is rejected instead of silently overwriting a newer deck.
    /// </summary>
    private void HandleProfileEdit(ClientSession s, JsonObject b)
    {
        var requestId = b.GetString("requestId", 64) ?? "";
        void Reply(bool ok, long revision, List<ValidationIssue> issues, string? error = null) =>
            s.Send(MessageTypes.ProfileEditResult, new JsonObject
            {
                ["requestId"] = requestId, ["ok"] = ok, ["revision"] = revision, ["error"] = error,
                ["issues"] = new JsonArray(issues.Take(12).Select(i => (JsonNode)new JsonObject { ["severity"] = i.Severity, ["path"] = i.Path, ["message"] = i.Message }).ToArray()),
            });
        try
        {
            if (b["profile"] is not JsonObject node) { Reply(false, _active.Revision, [], "profile required"); return; }
            if (node.ToJsonString().Length > 8 * 1024 * 1024) { Reply(false, _active.Revision, [], "profile too large"); return; }
            var incoming = node.Deserialize<Profile>(Json.Options);
            if (incoming is null) { Reply(false, _active.Revision, [], "profile is invalid"); return; }
            if (incoming.ProfileId != _active.ProfileId) { Reply(false, _active.Revision, [], "unknown profile"); return; }
            var baseRevision = b.GetLong("baseRevision");
            if (b.GetBool("force") != true && baseRevision is { } br && br != _active.Revision)
            {
                Reply(false, _active.Revision, [new ValidationIssue("error", "revision", Loc.T("PC에서 조작대가 바뀌었습니다. 새로 고친 뒤 다시 저장해 주세요"))], "revision");
                return;
            }
            incoming.Revision = _active.Revision;
            var (ok, revision, issues) = Apply(incoming, b.GetString("note", 120) ?? Loc.T("태블릿에서 편집"));
            if (ok) Audit.Add("profile", "PROFILE_EDITED_FROM_DEVICE", "info", $"{s.DeviceName}: r{revision}");
            Reply(ok, revision, issues);
        }
        catch (Exception ex)
        {
            Log.Error("profile", "PROFILE_EDIT_FAILED", ex.Message);
            Reply(false, _active.Revision, [], ex.Message);
        }
    }
}
