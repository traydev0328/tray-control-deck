using System.Text.Json;
using System.Text.Json.Nodes;
using TrayDeck.Core.Actions;
using TrayDeck.Core.Data;
using TrayDeck.Core.I18n;
using TrayDeck.Core.Ipc;
using TrayDeck.Core.Model;
using TrayDeck.Core.Network;
using TrayDeck.Core.Platform;
using TrayDeck.Core.Protocol;
using TrayDeck.Core.Storage;

namespace TrayDeck.Core.Engine;

/// <summary>Exposes EngineHost to Studio over IPC. Every method operates on real engine state.</summary>
public static class EngineIpc
{
    public static string PipeName(string userKey) => "TrayControlDeck.Engine." + userKey;

    private static string Req(JsonObject p, string k) => p[k]?.ToString() is { Length: > 0 } s ? s : throw new ArgumentException(k + " required");
    private static JsonNode? J<T>(T v) => JsonNodeFrom(v);
    private static JsonNode? JsonNodeFrom<T>(T v) => System.Text.Json.JsonSerializer.SerializeToNode(v, Json.Options);

    public static JsonObject QrPayload(EngineHost e, Security.PairingTicket t) => new()
    {
        ["v"] = 1, ["hostId"] = e.Identity.HostId, ["hostName"] = e.HostName, ["addresses"] = new JsonArray(NetUtil.LanAddresses().Select(a => (JsonNode)a).ToArray()),
        ["port"] = e.Server.Port, ["spkiSha256"] = e.Identity.SpkiPin, ["pairingId"] = t.PairingId, ["nonce"] = t.Nonce, ["expiresAt"] = t.ExpiresAtUtc.ToString("O")
    };

    public static void Register(IpcServer ipc, EngineHost e)
    {
        e.Events += ev => ipc.Push(ev.Type, ev.Body);
        foreach (var (method, handler) in Build(e)) ipc.Register(method, handler);
    }

    /// <summary>
    /// The same method table the named pipe exposes, also usable in-process (browser Studio on Linux/macOS).
    /// Registration order and bodies are shared, so there is one implementation of every IPC method.
    /// </summary>
    public static Dictionary<string, IpcServer.Handler> Build(EngineHost e)
    {
        var map = new Dictionary<string, IpcServer.Handler>(StringComparer.Ordinal);
        void Reg(string method, IpcServer.Handler handler) => map[method] = handler;
        void RegJson(string method, Func<JsonObject, JsonNode?> syncHandler) => map[method] = p => Task.FromResult(syncHandler(p));

        RegJson("status.get", _ => new JsonObject
        {
            ["product"] = "TRAY Control Deck", ["version"] = ProtocolInfo.AppVersion, ["protocol"] = ProtocolInfo.Version, ["hostName"] = e.HostName, ["hostId"] = e.Identity.HostId,
            ["platform"] = e.Platform.Name, ["os"] = e.Platform.OsDescription, ["port"] = e.Server.Port, ["serverError"] = e.Server.StartError, ["spkiPin"] = e.Identity.SpkiPin,
            ["addresses"] = new JsonArray(NetUtil.LanAddresses().Select(a => (JsonNode)a).ToArray()), ["dataRoot"] = e.Options.DataRoot,
            ["activeProfile"] = e.ActiveProfile.ProfileId, ["activeName"] = e.ActiveProfile.Name, ["revision"] = e.ActiveProfile.Revision, ["currentPage"] = e.CurrentPageId,
            ["remotePaused"] = e.RemotePaused, ["automationPaused"] = e.Rules.Paused, ["manualPinned"] = e.ManualPinned,
            ["sessions"] = new JsonArray(e.Server.Sessions.Where(s => s.Authenticated).Select(s => (JsonNode)new JsonObject
            {
                ["deviceId"] = s.DeviceId, ["name"] = s.DeviceName, ["address"] = s.Remote?.ToString(), ["connectedAt"] = s.ConnectedUtc.ToString("O"),
                ["ackRevision"] = s.LastAckRevision, ["rttMedian"] = s.Rtt.Get().median, ["rttP95"] = s.Rtt.Get().p95, ["page"] = s.CurrentPageId, ["deviceState"] = s.DeviceState?.DeepClone()
            }).ToArray()),
            ["appState"] = e.AppStateJson(),
        });

        // ── profiles
        RegJson("profile.list", _ => new JsonArray(e.Profiles.List().Select(p => (JsonNode)new JsonObject { ["profileId"] = p.id, ["name"] = p.name, ["activeRevision"] = p.active, ["active"] = p.id == e.ActiveProfileId }).ToArray()));
        RegJson("profile.getDraft", p => J(e.Profiles.GetDraft(p["profileId"]?.ToString() ?? e.ActiveProfileId)));
        RegJson("profile.getActive", _ => J(e.ActiveProfile));
        RegJson("profile.validate", p => J(ProfileValidator.Validate(Json.Deserialize<Profile>(p["profile"])!, e.Assets.Exists)));
        RegJson("profile.saveDraft", p => J(e.SaveDraft(Json.Deserialize<Profile>(p["profile"]) ?? throw new ArgumentException("profile"))));
        RegJson("profile.apply", p =>
        {
            var r = e.Apply(Json.Deserialize<Profile>(p["profile"]) ?? throw new ArgumentException("profile"), p["note"]?.ToString());
            return new JsonObject { ["ok"] = r.ok, ["revision"] = r.revision, ["issues"] = J(r.issues) };
        });
        RegJson("profile.revisions", p => J(e.Profiles.Revisions(p["profileId"]?.ToString() ?? e.ActiveProfileId)));
        RegJson("profile.restoreRevision", p => JsonValue.Create(e.RestoreRevision(Req(p, "profileId"), p["revision"]!.GetValue<long>())));
        RegJson("profile.create", p =>
        {
            var prof = p["template"]?.ToString() == "empty"
                ? new Profile { Pages = [new Page { PageId = "main", Name = "MAIN" }] }
                : DefaultProfileFactory.Create();
            prof.ProfileId = "p" + Guid.NewGuid().ToString("N")[..10];
            prof.Name = p["name"]?.ToString() ?? "새 프로필";
            prof.HomePageId = prof.Pages[0].PageId;
            e.Profiles.SaveDraft(prof);
            return JsonValue.Create(prof.ProfileId);
        });
        RegJson("profile.delete", p =>
        {
            var id = Req(p, "profileId");
            if (id == e.ActiveProfileId) throw new InvalidOperationException("사용 중인 프로필은 삭제할 수 없습니다");
            e.Profiles.Delete(id); return JsonValue.Create(true);
        });
        RegJson("profile.switch", p => e.SwitchProfile(Req(p, "profileId")).ToJson());
        RegJson("profile.export", p =>
        {
            var prof = e.Profiles.GetDraft(p["profileId"]?.ToString() ?? e.ActiveProfileId)!;
            ProfilePackage.Export(prof, e.Assets, Req(p, "path"));
            return JsonValue.Create(true);
        });
        RegJson("profile.import", p =>
        {
            var rep = ProfilePackage.Import(Req(p, "path"), e.Assets, path => File.Exists(path) || !Path.IsPathRooted(path));
            var prof = rep.Profile;
            if (e.Profiles.GetDraft(prof.ProfileId) != null) prof.ProfileId = "p" + Guid.NewGuid().ToString("N")[..10];
            prof.Name += " (가져옴)";
            e.Profiles.SaveDraft(prof);
            e.Audit.Add("profile", "PROFILE_IMPORTED", "info", $"{prof.Name}, disabled={rep.Disabled.Count}");
            return new JsonObject { ["profileId"] = prof.ProfileId, ["disabled"] = J(rep.Disabled), ["missingApps"] = J(rep.MissingApps), ["issues"] = J(rep.Issues) };
        });

        // ── theme packs (.traytheme) — import stores assets and returns the themes; the Studio adds them to the draft (undoable)
        RegJson("theme.importPack", p =>
        {
            var rep = ThemePackage.Import(Req(p, "path"), e.Assets);
            e.Audit.Add("profile", "THEME_PACK_IMPORTED", "info", $"{rep.Meta.Name}: {rep.Themes.Count} themes, {rep.AssetsImported} assets");
            return new JsonObject
            {
                ["meta"] = JsonSerializer.SerializeToNode(rep.Meta, Json.Options), ["themes"] = JsonSerializer.SerializeToNode(rep.Themes, Json.Options),
                ["issues"] = J(rep.Issues), ["assetsImported"] = rep.AssetsImported, ["previewHash"] = rep.PreviewHash, ["license"] = rep.LicenseText, ["readme"] = rep.Readme,
            };
        });
        RegJson("theme.exportPack", p =>
        {
            var themes = JsonSerializer.Deserialize<List<ThemeDef>>(p["themes"]!.ToJsonString(), Json.Options) ?? [];
            var m = p["meta"] as JsonObject ?? new JsonObject();
            var meta = new ThemePackMeta(m["name"]?.ToString() ?? themes.FirstOrDefault()?.Name ?? "Theme pack", m["author"]?.ToString(), m["description"]?.ToString(), m["license"]?.ToString(), m["homepage"]?.ToString());
            var errs = new List<string>();
            foreach (var t in themes) ProfileValidator.ValidateTheme(t, t.ThemeId, (path, msg) => errs.Add($"{path}: {msg}"), (_, _) => { });
            if (errs.Count > 0) throw new InvalidDataException("테마 검증 실패:\n" + string.Join("\n", errs.Take(10)));
            ThemePackage.Export(themes, meta, e.Assets, Req(p, "path"), p["previewHash"]?.ToString(), p["licenseText"]?.ToString());
            return JsonValue.Create(true);
        });
        RegJson("theme.builtins", _ => JsonSerializer.SerializeToNode(BuiltinThemes.All(), Json.Options));

        // ── assets
        RegJson("assets.import", p => J(e.Assets.Import(Req(p, "path"), p["tags"]?.ToString())));
        RegJson("assets.importBytes", p => J(e.Assets.ImportBytes(Convert.FromBase64String(Req(p, "base64")), Req(p, "name"), p["mime"]?.ToString(), p["tags"]?.ToString())));
        RegJson("assets.list", _ => J(e.Assets.List()));
        RegJson("assets.path", p => JsonValue.Create(e.Assets.PathFor(Req(p, "hash"))));
        RegJson("assets.meta", p => { e.Assets.SetMeta(Req(p, "hash"), p["tags"]?.ToString(), p["favorite"]?.GetValue<bool>()); return JsonValue.Create(true); });
        RegJson("assets.usage", p =>
        {
            var h = Req(p, "hash");
            var used = new JsonArray();
            foreach (var (id, name, _) in e.Profiles.List())
                if (e.Profiles.GetDraft(id) is { } d && ProfileValidator.CollectAssetHashes(d).Contains(h)) used.Add(name);
            return used;
        });
        RegJson("assets.delete", p =>
        {
            var all = e.Profiles.List().Select(x => e.Profiles.GetDraft(x.id)).Where(x => x != null).Cast<Profile>().Append(e.ActiveProfile);
            var ok = e.Assets.TryDelete(Req(p, "hash"), all, out var reason);
            return new JsonObject { ["ok"] = ok, ["reason"] = reason };
        });

        // ── app library
        RegJson("apps.scan", _ =>
        {
            var apps = e.Platform.Apps.Scan();
            var rows = new List<(string, string, string, string, string?, string)>();
            foreach (var a in apps)
            {
                string? icon = null;
                if (a.IconPng is { Length: > 0 and < 2_000_000 }) icon = e.Assets.ImportBytes(a.IconPng, a.Name + ".png", "image/png", "app-icon").Hash;
                rows.Add((a.AppId, a.Name, a.LaunchType, a.LaunchTarget, icon, a.Source));
            }
            e.AppCatalog.Replace(rows);
            e.Audit.Add("library", "APPS_SCANNED", "info", $"{rows.Count} apps");
            return new JsonArray(e.AppCatalog.List().Select(x => (JsonNode)x).ToArray());
        });
        RegJson("apps.list", _ => new JsonArray(e.AppCatalog.List().Select(x => (JsonNode)x).ToArray()));

        // ── sensors
        RegJson("sensors.catalog", _ => e.TelemetryCatalogJson());
        RegJson("sensors.snapshot", p => e.TelemetrySnapshotJson((p["ids"] as JsonArray)?.Select(x => x!.ToString()) ?? e.Sensors.Catalog.Select(c => c.SensorId), (int)(p["history"]?.GetValue<int>() ?? 0)));
        RegJson("sensors.health", _ => J(e.Sensors.Health()));
        RegJson("sensors.history", p =>
        {
            var id = Req(p, "sensorId");
            long to = p["toMs"]?.GetValue<long>() ?? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), from = p["fromMs"]?.GetValue<long>() ?? to - 3_600_000;
            return p["aggregate"]?.GetValue<bool>() == true
                ? new JsonArray(e.TelemetryStore.Aggregates(id, from, to).Select(a => (JsonNode)new JsonArray(a.bucket, a.min, a.max, a.avg, a.count)).ToArray())
                : new JsonArray(e.TelemetryStore.Raw(id, from, to).Select(r => (JsonNode)new JsonArray(r.ts, r.value, r.status)).ToArray());
        });
        RegJson("sensors.exportCsv", p =>
        {
            long to = p["toMs"]?.GetValue<long>() ?? DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), from = p["fromMs"]?.GetValue<long>() ?? to - 86_400_000;
            e.TelemetryStore.Flush();
            return JsonValue.Create(e.TelemetryStore.ExportCsv(Req(p, "sensorId"), from, to, Req(p, "path")));
        });
        RegJson("sensors.recorded.get", _ => J(e.TelemetryStore.Recorded));
        RegJson("sensors.recorded.set", p =>
        {
            var set = (p["ids"] as JsonArray)?.Select(x => x!.ToString()).Take(100).ToHashSet() ?? [];
            e.TelemetryStore.Recorded = set; e.Settings.Set("history.sensors", set); return JsonValue.Create(set.Count);
        });

        // ── pairing & devices
        RegJson("pairing.start", _ =>
        {
            var t = e.Pairing.Start();
            return new JsonObject
            {
                ["qr"] = QrPayload(e, t).ToJsonString(), ["expiresAt"] = t.ExpiresAtUtc.ToString("O"), ["pairingId"] = t.PairingId,
                ["shortCode"] = t.ShortCode[..5] + "-" + t.ShortCode[5..], ["fingerprint"] = Security.ShortCodeGen.Fingerprint(e.Identity.SpkiPin),
                ["addresses"] = new JsonArray(NetUtil.LanAddresses().Select(a => (JsonNode)a).ToArray()), ["port"] = e.Server.Port
            };
        });
        RegJson("pairing.pending", _ => new JsonArray(e.Pairing.Pending().Select(c => (JsonNode)new JsonObject { ["claimId"] = c.ClaimId, ["deviceName"] = c.DeviceName, ["model"] = c.Model, ["address"] = c.Address, ["createdAt"] = c.CreatedUtc.ToString("O") }).ToArray()));
        RegJson("pairing.decide", p => JsonValue.Create(e.Pairing.Decide(Req(p, "claimId"), p["approve"]?.GetValue<bool>() == true)));
        RegJson("devices.list", _ => new JsonArray(e.Devices.List().Select(d => (JsonNode)new JsonObject
        {
            ["deviceId"] = d.DeviceId, ["name"] = d.FriendlyName, ["model"] = d.Model, ["pairedAt"] = d.PairedAt, ["revokedAt"] = d.RevokedAt, ["lastSeen"] = d.LastSeen, ["lastAddress"] = d.LastAddress,
            ["online"] = e.Server.Sessions.Any(s => s.DeviceId == d.DeviceId && s.Authenticated)
        }).ToArray()));
        Reg("devices.revoke", async p => { await e.RevokeDevice(Req(p, "deviceId")); return JsonValue.Create(true); });
        Reg("devices.forget", async p => { var id = Req(p, "deviceId"); await e.RevokeDevice(id); e.Devices.Forget(id); return JsonValue.Create(true); });

        // ── actions, macros, automation
        RegJson("action.catalog", _ => J(ActionCatalog.All));
        Reg("action.test", async p => (await e.TestAction(Json.Deserialize<ActionDef>(p["action"])!)).ToJson());
        RegJson("macro.active", _ => J(e.Macros.Active.Select(r => new { r.ExecutionId, r.MacroId, r.Name, r.State, r.CompletedSteps, r.TotalSteps })));
        RegJson("macro.cancel", p => e.Macros.Cancel(p["macroId"]?.ToString()).ToJson());
        RegJson("macro.steps", p => J(e.Ledger.Steps(Req(p, "executionId")).Select(x => new { x.step, x.status, x.ts, x.log })));
        RegJson("automation.log", _ => J(e.Rules.Log()));
        RegJson("automation.setPaused", p =>
        {
            var want = p["paused"]?.GetValue<bool>() == true;
            if (e.Rules.Paused != want) e.ToggleAutomationPause();
            return JsonValue.Create(e.Rules.Paused);
        });
        RegJson("automation.testEvent", p =>
        {
            // dry evaluation: which enabled rules would match the event; nothing is executed
            var ev = new Automation.DeckEvent(Req(p, "type"), ProcessName: p["processName"]?.ToString(), MediaStatus: p["mediaStatus"]?.ToString());
            return new JsonArray(e.ActiveProfile.Rules.Where(r => Automation.RuleEngine.TriggerMatches(r.Trigger, ev)).Select(r => (JsonNode)new JsonObject { ["ruleId"] = r.RuleId, ["name"] = r.Name, ["enabled"] = r.Enabled }).ToArray());
        });
        RegJson("remote.setPaused", p => { e.SetRemotePaused(p["paused"]?.GetValue<bool>() == true); return JsonValue.Create(e.RemotePaused); });
        RegJson("deck.setPinned", p => { e.SetManualPinned(p["pinned"]?.GetValue<bool>() == true); return JsonValue.Create(e.ManualPinned); });
        RegJson("deck.selectPage", p => { e.SelectPage(Req(p, "pageId"), "studio", null); return JsonValue.Create(true); });
        RegJson("confirm.answer", p => { e.AnswerConfirmation(Req(p, "confirmId"), p["accept"]?.GetValue<bool>() == true); return JsonValue.Create(true); });
        RegJson("visualizer.setConsent", p => { e.SetVisualizerConsent(p["enabled"]?.GetValue<bool>() == true); return JsonValue.Create(true); });

        // ── v1.5.0 in-app update (manifest: GET /api/version on the public site)
        Reg("update.check", async p => JsonNodeFrom(EngineHost.UpdateJson(await e.CheckForUpdateAsync(p["force"]?.GetValue<bool>() == true, CancellationToken.None))));
        Reg("update.download", async p => await e.DownloadUpdateAsync(p["edition"]?.ToString() ?? (e.UiEnglish ? "en" : "ko"), CancellationToken.None));
        Reg("update.install", async p => await e.InstallUpdateAsync(Req(p, "path"), CancellationToken.None));
        RegJson("update.cache", _ => new JsonArray(e.CachedPackages().Select(p => (JsonNode)new JsonObject
        {
            ["id"] = p.Id, ["platform"] = p.Platform, ["edition"] = p.Edition, ["version"] = p.Version, ["fileName"] = p.FileName,
            ["sha256"] = p.Sha256, ["size"] = p.Size, ["at"] = p.AtUtc.ToString("O"), ["exists"] = File.Exists(p.Path),
        }).ToArray()));
        RegJson("update.openPage", p =>
        {
            var url = Req(p, "url");
            if (!url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return new JsonObject { ["ok"] = false, ["error"] = "https only" };
            var r = e.Platform.Shell.OpenUri(url);
            return new JsonObject { ["ok"] = r.Ok, ["error"] = r.Message };
        });

        // ── v1.5.0 live integration state (OBS · Discord · media) and theme audio meter
        Reg("integrations.status", async _ => e.IntegrationStatusJson(await e.Live.RefreshMediaAsync(CancellationToken.None)));
        Reg("integrations.obs.test", async _ => (await e.ObsLink.TestAsync()).ToJson());
        Reg("integrations.obs.scene", async p => (await e.ObsLink.SetSceneAsync(p["scene"]?.ToString(), (int)(p["step"]?.GetValue<int>() ?? 0))).ToJson());
        Reg("integrations.obs.mic", async p => (await e.ObsLink.MicMuteAsync(p["mute"]?.GetValue<bool>())).ToJson());
        Reg("integrations.discord.set", async p => (await e.Discord.SetAsync(p["mute"]?.GetValue<bool>(), p["deaf"]?.GetValue<bool>())).ToJson());
        RegJson("theme.audioStatus", _ => e.FxAudioStatusJson());
        Reg("integrations.ha.test", async p => (await NetworkActions.HomeAssistantPingAsync(Req(p, "baseUrl"), p["token"]?.ToString() ?? e.Setting("ha.token"), CancellationToken.None)).ToJson());
        RegJson("theme.audioWatch", p => { e.StudioAudioWatch = p["on"]?.GetValue<bool>() == true; e.RefreshSpectrum(); return JsonValue.Create(e.StudioAudioWatch); });

        // ── v1.6.0 OTA web bundle (APK/Setup 없이 UI·테마·언어팩·프리셋·동작 카탈로그 갱신)
        RegJson("bundle.status", _ => e.Bundle.StateJson());
        Reg("bundle.check", async p => await e.CheckBundleAsync(p["force"]?.GetValue<bool>() == true, CancellationToken.None));
        Reg("bundle.apply", async _ => await e.ApplyBundleAsync(null, CancellationToken.None));
        RegJson("bundle.rollback", p => e.RollbackBundle(p["reason"]?.ToString() ?? "studio"));
        RegJson("bundle.healthy", p => JsonValue.Create(e.Bundle.MarkHealthy(p["version"]?.ToString())));

        // ── v1.6.0 live dashboard rows (resolved against the running sensor catalogue)
        RegJson("deck.dashboard", p => e.DashboardJson(p["config"] is JsonObject c ? c.Deserialize<DashboardConfig>(Json.Options) : null, p["windowSec"]?.GetValue<int>()));

        // ── v1.6.0 community preset store (bundled presets + /api/presets)
        Reg("presets.list", async p =>
        {
            var (list, error, at) = await e.PresetsAsync(p["force"]?.GetValue<bool>() == true, CancellationToken.None);
            return e.PresetsJson(list, error, at);
        });
        Reg("presets.import", async p =>
        {
            DeckPreset? preset = null;
            if (p["preset"] is JsonObject raw) { try { preset = raw.Deserialize<DeckPreset>(Json.Options); } catch { } }
            if (preset is null && p["id"]?.ToString() is { Length: > 0 } id)
            {
                var (list, _, _) = await e.PresetsAsync(false, CancellationToken.None);
                preset = list.FirstOrDefault(x => x.Id == id) ?? (await e.PresetsAsync(true, CancellationToken.None)).presets.FirstOrDefault(x => x.Id == id);
            }
            if (preset is null) return new JsonObject { ["ok"] = false, ["issues"] = new JsonArray((JsonNode)JsonValue.Create("preset not found")) };
            return e.ImportPreset(preset).result;
        });

        // ── v1.6.0 deck backup / restore (whole profile as JSON or .traydeck)
        RegJson("deck.backupExport", p =>
        {
            var prof = e.Profiles.GetDraft(p["profileId"]?.ToString() ?? e.ActiveProfileId) ?? throw new ArgumentException("profile not found");
            var info = DeckBackup.Write(prof, ProtocolInfo.AppVersion, Req(p, "path"), p["device"]?.ToString(), p["note"]?.ToString());
            return J(info);
        });
        RegJson("deck.backupInspect", p =>
        {
            var (profile, info, error) = DeckBackup.Read(Req(p, "path"));
            return new JsonObject { ["ok"] = profile is not null, ["error"] = error, ["info"] = info is null ? null : J(info) };
        });
        RegJson("deck.backupImport", p =>
        {
            var (draft, info, error, missing) = DeckBackup.Prepare(Req(p, "path"), e.Assets.Exists);
            if (draft is null) return new JsonObject { ["ok"] = false, ["error"] = error ?? "invalid backup", ["info"] = info is null ? null : J(info) };
            e.SaveDraft(draft);
            e.Audit.Add("profile", "DECK_BACKUP_IMPORTED", "info", $"{draft.Name}: {draft.Pages.Count} pages, {missing.Count} missing assets");
            return new JsonObject
            {
                ["ok"] = true, ["profileId"] = draft.ProfileId, ["name"] = draft.Name, ["info"] = J(info),
                ["missingAssets"] = new JsonArray(missing.Take(20).Select(x => (JsonNode)JsonValue.Create(x)).ToArray()),
            };
        });

        // ── data
        RegJson("backup.create", _ => J(e.Backups.Create("manual")));
        RegJson("backup.list", _ => J(e.BackupRecords.List().Select(b => new { b.BackupId, b.FilePath, b.Bytes, b.Kind, b.CreatedAt, b.Status, ok = File.Exists(b.FilePath) })));
        RegJson("backup.preview", p => J(e.Backups.Preview(Find(e, Req(p, "backupId")))));
        RegJson("backup.restore", p =>
        {
            var n = e.Backups.Restore(Find(e, Req(p, "backupId")));
            return JsonValue.Create(n);
        });
        RegJson("backup.verify", p => JsonValue.Create(e.Backups.Verify(Find(e, Req(p, "backupId")))));
        RegJson("backup.delete", p => { e.Backups.Delete(Find(e, Req(p, "backupId"))); return JsonValue.Create(true); });
        RegJson("storage.usage", _ =>
        {
            long Dir(string d) => Directory.Exists(d) ? new DirectoryInfo(d).EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length) : 0;
            return new JsonObject
            {
                ["db"] = new FileInfo(e.Db.Path).Length, ["assets"] = Dir(e.Assets.Root), ["backups"] = Dir(e.Backups.BackupDir),
                ["logs"] = Dir(Path.Combine(e.Options.DataRoot, "logs")), ["telemetryRows"] = e.TelemetryStore.RawRowCount(), ["dataRoot"] = e.Options.DataRoot
            };
        });

        // ── diagnostics & settings
        RegJson("logs.tail", p => J(e.Log.Tail(p["lines"]?.GetValue<int>() ?? 300)));
        RegJson("logs.setVerbose", p => { e.Log.Verbose = p["enabled"]?.GetValue<bool>() == true; e.Log.VerboseUntil = DateTime.UtcNow.AddHours(1); return JsonValue.Create(e.Log.Verbose); });
        RegJson("audit.recent", p => J(e.Audit.Recent(p["n"]?.GetValue<int>() ?? 200, p["category"]?.ToString(), p["search"]?.ToString())));
        RegJson("ledger.recent", p => J(e.Ledger.Recent(p["n"]?.GetValue<int>() ?? 100).Select(l => new { l.RequestId, l.State, l.ResultJson, l.Ts })));
        RegJson("settings.get", p => e.Settings.Get(Req(p, "key")) is { } v ? JsonNode.Parse(v) : null);
        RegJson("settings.set", p =>
        {
            var k = Req(p, "key");
            e.Settings.Set(k, p["value"]);
            if (k.StartsWith("weather.")) e.Weather.ForceRefresh();
            if (k == "ui.lang") Loc.Set(p["value"]?.ToString());
            return JsonValue.Create(true);
        });
        // weather (opt-in, Open-Meteo, no key) — place search runs only when the user presses search in Studio
        Reg("weather.geocode", async p => await e.Weather.GeocodeAsync(Req(p, "query"), CancellationToken.None));
        RegJson("weather.refresh", _ => { e.Weather.ForceRefresh(); return JsonValue.Create(true); });
        RegJson("network.diagnostics", _ => new JsonObject
        {
            ["port"] = e.Server.Port, ["serverError"] = e.Server.StartError, ["addresses"] = new JsonArray(NetUtil.LanAddresses().Select(a => (JsonNode)a).ToArray()),
            ["adapters"] = J(e.Platform.Network.Adapters()), ["mdns"] = "광고 중 (_traydeck._tcp)", ["sessions"] = e.Server.Sessions.Count
        });
        RegJson("wol.adapters", _ => J(e.Platform.Network.Adapters()));
        RegJson("wol.info", _ => e.WolInfo());
        RegJson("monitors.list", _ => J(e.Platform.Display.Monitors()));
        RegJson("audio.sessions", _ => J(e.Platform.Audio.Sessions()));
        RegJson("audio.devices", _ => J(e.Platform.Audio.Devices()));
        Reg("media.sessions", async _ => J((await e.Platform.Media.GetSessionsAsync()).Select(m => new { m.SessionKey, m.AppId, m.Title, m.Artist, m.Status, m.CanSeek })));
        RegJson("processes.top", p => J(e.Platform.Processes.Top(p["n"]?.GetValue<int>() ?? 15)));
        RegJson("ping", _ => JsonValue.Create("pong"));
        return map;
    }

    private static Storage.BackupRecord Find(EngineHost e, string id) => e.BackupRecords.List().FirstOrDefault(b => b.BackupId == id) ?? throw new ArgumentException("백업 없음");
}
