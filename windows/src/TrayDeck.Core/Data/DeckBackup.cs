using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using TrayDeck.Core.Model;
using TrayDeck.Core.Protocol;
using TrayDeck.Core.Storage;

namespace TrayDeck.Core.Data;

/// <summary>Summary shown after an import; nothing is applied until the user confirms.</summary>
public sealed record DeckBackupInfo(
    string Kind, int SchemaVersion, string AppVersion, string ExportedAt, string? DeviceName,
    string? ProfileId, string? ProfileName, int Pages, int Tiles, int Actions, int Themes, int Macros,
    long Bytes, string Sha256, List<string> Issues);

/// <summary>
/// Deck backup / restore (v1.6.0).
///
/// One file carries everything the user built: the whole profile (pages, buttons, macros, rules, themes, ambient
/// settings) plus the deck settings that live outside it. Two shapes are written from the same document:
/// <c>.json</c> for pasting into a chat or a cloud note, and <c>.traydeck</c> (a ZIP with the same JSON, a checksum
/// file and a small README) for a file manager / cloud drive.
///
/// Restore is deliberately conservative: the file is validated and the profile goes into a *draft* first, so a broken
/// or malicious backup can be inspected and discarded without touching the deck the tablet is using.
/// </summary>
public static class DeckBackup
{
    public const string JsonKind = "traydeck.deck";
    public const int SchemaVersion = 1;
    public const long MaxBytes = 32L * 1024 * 1024;

    /// <summary>Writes either <c>path</c> (JSON) or, when it ends with .traydeck/.zip, a ZIP with the JSON inside.</summary>
    public static DeckBackupInfo Write(Profile profile, string appVersion, string path, string? deviceName = null, string? note = null)
    {
        var json = Build(profile, appVersion, deviceName, note);
        var bytes = Encoding.UTF8.GetBytes(json);
        var dir = Path.GetDirectoryName(Path.GetFullPath(path));
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
        var ext = Path.GetExtension(path).ToLowerInvariant();
        if (ext is ".traydeck" or ".zip")
        {
            var tmp = path + ".tmp";
            using (var fs = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None))
            using (var zip = new ZipArchive(fs, ZipArchiveMode.Create))
            {
                var entry = zip.CreateEntry("deck-backup.json", CompressionLevel.Optimal);
                using (var s = entry.Open()) s.Write(bytes);
                var sum = zip.CreateEntry("SHA256SUMS.txt", CompressionLevel.Optimal);
                using (var s = sum.Open())
                {
                    var line = Encoding.UTF8.GetBytes($"{Hashing.Sha256Hex(bytes)}  deck-backup.json\n");
                    s.Write(line);
                }
                var readme = zip.CreateEntry("README.txt", CompressionLevel.Optimal);
                using (var s = readme.Open())
                {
                    var text = Encoding.UTF8.GetBytes(
                        "TRAY Control Deck deck backup.\n" +
                        "deck-backup.json is the whole deck; SHA256SUMS.txt is its SHA-256.\n" +
                        "Restore with TRAY Control Deck → Deck → Back up / Restore, or paste the JSON.\n" +
                        "Images, videos and other files referenced by the deck are NOT included in this file.\n");
                    s.Write(text);
                }
            }
            File.Move(tmp, path, overwrite: true);
        }
        else
        {
            var tmp = path + ".tmp";
            File.WriteAllBytes(tmp, bytes);
            File.Move(tmp, path, overwrite: true);
        }
        var info = Inspect(json, new FileInfo(path).Length);
        return info!;
    }

    /// <summary>The JSON document itself (also used by the tablet, which saves it through the share sheet).</summary>
    public static string Build(Profile profile, string appVersion, string? deviceName = null, string? note = null)
    {
        var doc = new JsonObject
        {
            ["kind"] = JsonKind,
            ["schemaVersion"] = SchemaVersion,
            ["appVersion"] = appVersion,
            ["exportedAt"] = DateTime.UtcNow.ToString("O"),
            ["device"] = deviceName,
            ["note"] = note,
            ["profile"] = Json.ToObject(profile),
            ["settings"] = Json.ToObject(profile.Settings),
        };
        return doc.ToJsonString(new JsonSerializerOptions { WriteIndented = true });
    }

    public static DeckBackupInfo? Inspect(string json, long bytes = 0)
    {
        try
        {
            var issues = new List<string>();
            var root = JsonNode.Parse(json, documentOptions: new JsonDocumentOptions { MaxDepth = 32 }) as JsonObject;
            if (root is null) return null;
            if (root["kind"]?.ToString() != JsonKind) return null;
            var schema = root["schemaVersion"]?.GetValue<int>() ?? 0;
            if (schema is < 1 or > SchemaVersion) return null;
            var profileNode = root["profile"] as JsonObject;
            var p = profileNode?.Deserialize<Profile>(Json.Options);
            if (p is null) return null;
            if (p.Pages.Count == 0) issues.Add("no pages in the backup");
            var v = ProfileValidator.Validate(p, _ => true);
            issues.AddRange(v.Where(i => i.Severity == "error").Take(6).Select(i => $"{i.Path}: {i.Message}"));
            var sha = Hashing.Sha256Hex(Encoding.UTF8.GetBytes(json));
            return new DeckBackupInfo(JsonKind, schema, root["appVersion"]?.ToString() ?? "", root["exportedAt"]?.ToString() ?? "",
                root["device"]?.ToString(), p.ProfileId, p.Name, p.Pages.Count, p.Pages.Sum(x => x.Tiles.Count), p.Actions.Count, p.Themes.Count, p.Macros.Count,
                bytes, sha, issues);
        }
        catch { return null; }
    }

    /// <summary>Reads a JSON or .traydeck file with size, kind and checksum checks.</summary>
    public static (Profile? profile, DeckBackupInfo? info, string? error) Read(string path)
    {
        try
        {
            var fi = new FileInfo(path);
            if (!fi.Exists) return (null, null, "file not found");
            if (fi.Length > MaxBytes) return (null, null, "backup is larger than the limit");
            string json;
            var ext = fi.Extension.ToLowerInvariant();
            if (ext is ".traydeck" or ".zip")
            {
                using var zip = ZipFile.OpenRead(path);
                var entry = zip.GetEntry("deck-backup.json") ?? throw new InvalidDataException("deck-backup.json is missing");
                if (entry.Length > MaxBytes) return (null, null, "backup is too large");
                using var sr = new StreamReader(entry.Open(), Encoding.UTF8);
                json = sr.ReadToEnd();
                var sum = zip.GetEntry("SHA256SUMS.txt");
                if (sum is not null)
                {
                    using var sr2 = new StreamReader(sum.Open(), Encoding.UTF8);
                    var line = sr2.ReadToEnd().Split('\n', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
                    var expected = line?.Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
                    var actual = Hashing.Sha256Hex(Encoding.UTF8.GetBytes(json));
                    if (expected is { Length: 64 } && !string.Equals(expected, actual, StringComparison.OrdinalIgnoreCase))
                        return (null, null, "checksum mismatch — the file was modified or damaged");
                }
            }
            else json = File.ReadAllText(path);
            var info = Inspect(json, fi.Length);
            if (info is null) return (null, null, "not a TRAY Control Deck deck backup");
            var p = (JsonNode.Parse(json)!["profile"] as JsonObject)!.Deserialize<Profile>(Json.Options)!;
            if (info.Issues.Count > 0 && ProfileValidator.Validate(p, _ => true).Any(i => i.Severity == "error"))
                return (null, info, "the backup does not pass validation");
            return (p, info, null);
        }
        catch (Exception ex) { return (null, null, ex.Message); }
    }

    /// <summary>
    /// Prepares a restore: fresh profile id (so the current deck is never overwritten), assets the file references but
    /// this PC does not have removed with a note. Returns a draft the caller can show and then save/apply.
    /// </summary>
    public static (Profile? draft, DeckBackupInfo? info, string? error, List<string> missing) Prepare(string path, Func<string, bool> assetExists, bool keepId = false)
    {
        var (profile, info, error) = Read(path);
        if (profile is null) return (null, info, error, []);
        var missing = new List<string>();
        var p = Json.Clone(profile);
        if (!keepId) { p.ProfileId = "p" + Guid.NewGuid().ToString("N")[..10]; p.Revision = 0; }
        foreach (var pg in p.Pages)
        {
            if (pg.Background?.AssetHash is { } bh && !assetExists(bh)) { pg.Background.AssetHash = null; missing.Add(bh); }
            foreach (var tl in pg.Tiles)
            {
                if (tl.Style?.ImageHash is { } ih && !assetExists(ih)) { tl.Style.ImageHash = null; missing.Add(ih); }
                if (tl.Media?.AssetHash is { } mh && !assetExists(mh)) { tl.Media.AssetHash = null; if (tl.Kind == TileKinds.Video) tl.Kind = TileKinds.Action; missing.Add(mh); }
                if (tl.Widget?.AssetHashes is { Count: > 0 } hs)
                {
                    var kept = hs.Where(assetExists).ToList();
                    if (kept.Count != hs.Count) { tl.Widget.AssetHashes = kept; missing.AddRange(hs.Except(kept)); }
                }
            }
        }
        if (p.Ambient.PhotoHashes.Count > 0)
        {
            var kept = p.Ambient.PhotoHashes.Where(assetExists).ToList();
            missing.AddRange(p.Ambient.PhotoHashes.Except(kept));
            p.Ambient.PhotoHashes = kept;
        }
        if (!p.Pages.Any(x => x.PageId == p.HomePageId) && p.Pages.Count > 0) p.HomePageId = p.Pages[0].PageId;
        return (p, info, null, missing.Distinct().ToList());
    }
}
