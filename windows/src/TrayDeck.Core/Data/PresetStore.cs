using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Nodes;
using TrayDeck.Core.Model;
using TrayDeck.Core.Protocol;

namespace TrayDeck.Core.Data;

/// <summary>One community deck preset as the public catalogue (<c>/api/presets</c>) publishes it.</summary>
public sealed class DeckPreset
{
    public string Id { get; set; } = "";
    public string Name { get; set; } = "";
    /// <summary>Optional per-language names: <c>{"ko":"…","en":"…","ja":"…","zh-CN":"…"}</c>.</summary>
    public Dictionary<string, string>? Names { get; set; }
    public string? Author { get; set; }
    public string? Description { get; set; }
    public Dictionary<string, string>? Descriptions { get; set; }
    public List<string> Tags { get; set; } = [];
    public string Category { get; set; } = "general"; // game | stream | coding | general
    public string? Thumb { get; set; }
    public int Downloads { get; set; }
    public JsonObject? Profile { get; set; }

    public string NameIn(string? lang) =>
        Names is not null && lang is not null && Names.TryGetValue(lang, out var v) && !string.IsNullOrWhiteSpace(v) ? v : Name;

    public string? DescriptionIn(string? lang) =>
        Descriptions is not null && lang is not null && Descriptions.TryGetValue(lang, out var v) && !string.IsNullOrWhiteSpace(v) ? v : Description;
}

public sealed record PresetCatalogResult(bool Ok, string? Error, string? Source, DateTime FetchedAtUtc, List<DeckPreset> Presets);

public sealed record PresetImport(Profile? Profile, List<string> Issues, List<string> Warnings, List<string> Blocked);

/// <summary>
/// Community deck preset store (v1.6.0).
///
/// A preset is a complete deck (pages, tiles, actions, macros, themes) published as JSON. The store is a *catalogue*:
/// nothing runs on import. The preset is copied into a draft profile with fresh ids, risky actions get a confirmation
/// prompt, and actions that would execute an arbitrary program (<c>script.run</c>) are removed with a visible reason —
/// a stranger's deck may lay out buttons, it may not ship a program for this PC to run.
/// </summary>
public sealed class PresetStore
{
    public const int SchemaVersion = 1;
    public const int MaxCatalogBytes = 2 * 1024 * 1024;
    public const int MaxPresets = 200;
    public const int MaxPresetProfileBytes = 512 * 1024;
    public const int MaxPages = 24;
    public const int MaxTiles = 600;
    public const int MaxActions = 800;

    /// <summary>Action types a community preset may not carry: they run code the reviewer cannot see.</summary>
    public static readonly HashSet<string> BlockedActionTypes = new(StringComparer.Ordinal) { "script.run" };

    private readonly HttpClient _http;

    public PresetStore(HttpClient? http = null)
    {
        _http = http ?? new HttpClient(new SocketsHttpHandler { ConnectTimeout = TimeSpan.FromSeconds(8) }) { Timeout = TimeSpan.FromSeconds(15) };
        _http.DefaultRequestHeaders.TryAddWithoutValidation("User-Agent", "TRAY-Control-Deck/" + ProtocolInfo.AppVersion);
    }

    /// <summary>Parses the catalogue body (tolerant: accepts a bare array or <c>{ "presets": [...] }</c>).</summary>
    public static (List<DeckPreset> presets, string? error) ParseCatalog(string json)
    {
        if (json.Length is 0 or > MaxCatalogBytes) return ([], "catalogue size out of range");
        JsonNode? root;
        try { root = JsonNode.Parse(json, documentOptions: new JsonDocumentOptions { MaxDepth = 24 }); }
        catch (Exception ex) { return ([], "invalid JSON: " + ex.Message); }
        if (root is JsonObject o && o["ok"]?.GetValue<bool>() == false) return ([], o["error"]?.ToString() ?? "catalogue reported failure");
        var arr = root switch
        {
            JsonArray a => a,
            JsonObject obj when obj["presets"] is JsonArray pa => pa,
            _ => null
        };
        if (arr is null) return ([], "catalogue has no presets array");
        var list = new List<DeckPreset>();
        foreach (var node in arr.Take(MaxPresets))
        {
            if (node is not JsonObject p) continue;
            DeckPreset? preset = null;
            try { preset = p.Deserialize<DeckPreset>(Json.Options); } catch { }
            if (preset is null || !IsValidId(preset.Id) || string.IsNullOrWhiteSpace(preset.Name)) continue;
            if (preset.Name.Length > 64) preset.Name = preset.Name[..64];
            if ((preset.Description?.Length ?? 0) > 600) preset.Description = preset.Description![..600];
            preset.Tags = preset.Tags.Where(x => !string.IsNullOrWhiteSpace(x) && x.Length <= 24).Take(12).ToList();
            preset.Category = preset.Category is "game" or "stream" or "coding" or "general" ? preset.Category : "general";
            list.Add(preset);
        }
        return (list, null);
    }

    public static bool IsValidId(string? id) =>
        !string.IsNullOrEmpty(id) && id.Length is >= 3 and <= 48 && id.All(c => char.IsAsciiLetterLower(c) || char.IsAsciiDigit(c) || c == '-');

    public async Task<PresetCatalogResult> FetchAsync(string url, CancellationToken ct = default)
    {
        if (!url.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            return new PresetCatalogResult(false, "catalogue URL must be https", null, DateTime.UtcNow, []);
        try
        {
            using var r = await _http.GetAsync(url, HttpCompletionOption.ResponseContentRead, ct);
            if (!r.IsSuccessStatusCode) return new PresetCatalogResult(false, $"HTTP {(int)r.StatusCode}", url, DateTime.UtcNow, []);
            var text = await r.Content.ReadAsStringAsync(ct);
            var (list, error) = ParseCatalog(text);
            return new PresetCatalogResult(error is null, error, url, DateTime.UtcNow, list);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return new PresetCatalogResult(false, "timeout", url, DateTime.UtcNow, []); }
        catch (Exception ex) { return new PresetCatalogResult(false, ex.Message, url, DateTime.UtcNow, []); }
    }

    /// <summary>
    /// Turns a catalogue entry into an importable draft: fresh profile id, no id collisions, no privileged actions,
    /// risky actions forced to ask for confirmation. Never throws — a broken preset comes back with issues.
    /// </summary>
    public static PresetImport ToProfile(DeckPreset preset, Profile? active = null, string suffix = "")
    {
        var issues = new List<string>();
        var warnings = new List<string>();
        var blocked = new List<string>();
        if (preset.Profile is null) return new PresetImport(null, ["preset has no profile"], warnings, blocked);
        Profile? p;
        try { p = preset.Profile.Deserialize<Profile>(Json.Options); }
        catch (Exception ex) { return new PresetImport(null, ["preset profile is invalid: " + ex.Message], warnings, blocked); }
        if (p is null) return new PresetImport(null, ["preset profile is empty"], warnings, blocked);
        if (preset.Profile.ToJsonString().Length > MaxPresetProfileBytes) return new PresetImport(null, ["preset is too large"], warnings, blocked);
        if (p.Pages.Count is 0 or > MaxPages) return new PresetImport(null, [$"preset has {p.Pages.Count} pages (limit {MaxPages})"], warnings, blocked);
        if (p.Pages.Sum(x => x.Tiles.Count) > MaxTiles) return new PresetImport(null, ["preset has too many tiles"], warnings, blocked);
        if (p.Actions.Count > MaxActions) return new PresetImport(null, ["preset has too many actions"], warnings, blocked);

        // Blocked actions are removed together with any binding / macro step that pointed at them.
        var removed = p.Actions.Where(a => BlockedActionTypes.Contains(a.Type)).ToList();
        if (removed.Count > 0)
        {
            var ids = removed.Select(a => a.ActionId).ToHashSet();
            p.Actions.RemoveAll(a => ids.Contains(a.ActionId));
            foreach (var pg in p.Pages)
                foreach (var tl in pg.Tiles)
                    foreach (var key in tl.Bindings.Where(kv => ids.Contains(kv.Value.ActionId)).Select(kv => kv.Key).ToList())
                        tl.Bindings.Remove(key);
            foreach (var m in p.Macros)
                m.Steps?.RemoveAll(s => s.ActionId is { } aid && ids.Contains(aid));
            blocked.AddRange(removed.Select(a => a.Type));
            warnings.Add($"removed {removed.Count} privileged action(s) a community preset may not ship: {string.Join(", ", removed.Select(a => a.Type).Distinct())}");
        }

        // Risky actions always ask before they run, whatever the preset author wrote.
        foreach (var a in p.Actions)
        {
            var info = ActionCatalog.Get(a.Type);
            if (info is null) { warnings.Add($"unknown action type {a.Type} (kept disabled)"); a.Enabled = false; continue; }
            if (info.Risk == RiskClass.High) { a.Confirm = true; if (a.CountdownSec < 3) a.CountdownSec = 3; }
        }

        // Fresh identity: importing twice must not merge two decks into one.
        p.ProfileId = "p" + Guid.NewGuid().ToString("N")[..10];
        p.Revision = 0;
        p.Name = (preset.NameIn(null) + (string.IsNullOrEmpty(suffix) ? "" : " " + suffix)).Trim();
        if (p.Name.Length > 60) p.Name = p.Name[..60];

        // Ids inside the preset must stay unique; the validator rejects duplicates instead of guessing.
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var a in p.Actions) if (!seen.Add("a:" + a.ActionId)) a.ActionId = "a" + Guid.NewGuid().ToString("N")[..10];
        foreach (var m in p.Macros) if (!seen.Add("m:" + m.MacroId)) m.MacroId = "m" + Guid.NewGuid().ToString("N")[..10];
        foreach (var pg in p.Pages)
        {
            if (!seen.Add("pg:" + pg.PageId)) pg.PageId = "g" + Guid.NewGuid().ToString("N")[..10];
            foreach (var tl in pg.Tiles) if (!seen.Add("t:" + tl.TileId)) tl.TileId = "t" + Guid.NewGuid().ToString("N")[..10];
        }
        if (!p.Pages.Any(x => x.PageId == p.HomePageId)) p.HomePageId = p.Pages[0].PageId;

        // Community presets must not point at another machine's files or assets that were not shipped.
        foreach (var a in p.Actions.Where(a => a.Args.Count > 0))
        {
            foreach (var key in new[] { "path", "folder", "exe", "workingDir" })
            {
                var v = a.Args[key]?.ToString();
                if (v is not null && (v.Contains(':') || v.StartsWith('/') || v.StartsWith("\\\\")))
                { a.Args[key] = null; warnings.Add($"removed local path from {a.Type}"); }
            }
        }
        foreach (var pg in p.Pages)
        {
            if (pg.Background?.AssetHash is not null) { pg.Background.AssetHash = null; }
            foreach (var tl in pg.Tiles)
            {
                if (tl.Style?.ImageHash is not null) tl.Style.ImageHash = null;
                if (tl.Media?.AssetHash is not null) { tl.Media.AssetHash = null; tl.Kind = TileKinds.Action; }
                if (tl.Widget?.AssetHashes.Count > 0) tl.Widget.AssetHashes.Clear();
            }
        }
        p.Themes.Clear();
        p.Ambient.PhotoHashes.Clear();
        p.Ambient.VideoHash = null;

        var issuesFound = ProfileValidator.Validate(p, _ => true);
        var errors = issuesFound.Where(i => i.Severity == "error").ToList();
        if (errors.Count > 0)
            return new PresetImport(null, errors.Take(8).Select(e => $"{e.Path}: {e.Message}").ToList(), warnings, blocked);
        warnings.AddRange(issuesFound.Where(i => i.Severity == "warning").Select(i => $"{i.Path}: {i.Message}").Take(8));
        return new PresetImport(p, issues, warnings, blocked);
    }
}
