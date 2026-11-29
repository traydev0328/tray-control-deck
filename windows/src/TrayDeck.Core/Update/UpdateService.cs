using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json.Nodes;

namespace TrayDeck.Core.Update;

/// <summary>One downloadable file described by <c>GET https://tray-control-deck.pages.dev/api/version</c>.</summary>
public sealed record UpdateTarget(
    string Id, string? Edition, string AppName, string Platform, string? PackageId, string UpdateMode,
    string Version, string FileName, long Size, string Sha256, string DownloadUrl)
{
    /// <summary>True for the English-profile build of the same product (file names end in _EN).</summary>
    public bool IsEnglishEdition => string.Equals(Edition, "en", StringComparison.OrdinalIgnoreCase)
        || FileName.Contains("_EN.", StringComparison.OrdinalIgnoreCase)
        || FileName.EndsWith("_EN.exe", StringComparison.OrdinalIgnoreCase);
}

public sealed record UpdateManifest(
    string Product, string Version, string Tag, string ReleaseUrl, string? ReleaseNotesUrl, string? ChangelogUrl,
    IReadOnlyList<UpdateTarget> Targets)
{
    public static string? PickChecksumUrl(JsonNode? root) => root?["checksums"]?["downloadUrl"]?.ToString();
}

public sealed record UpdateCheckResult(
    bool Ok, string CurrentVersion, string? LatestVersion, bool Available, UpdateTarget? Target, UpdateTarget? OtherEdition,
    string? ReleaseUrl, string? ReleaseNotesUrl, string? ChangelogUrl, string? ManifestUrl, DateTime CheckedAtUtc, string? Error)
{
    public static UpdateCheckResult Fail(string current, string manifestUrl, string message) =>
        new(false, current, null, false, null, null, null, null, null, manifestUrl, DateTime.UtcNow, message);
}

public sealed record UpdateDownloadResult(bool Ok, string? Path, long Bytes, string? Sha256, bool Verified, string? Error)
{
    public static UpdateDownloadResult Fail(string message) => new(false, null, 0, null, false, message);
}

/// <summary>
/// In-app update: reads the public version manifest, compares it with the running build, and downloads a file while
/// checking the SHA-256 the manifest advertises. Nothing is installed without the user pressing the button in Studio
/// or on the tablet, and nothing is fetched while the feature is switched off.
/// The manifest is the same one the website uses, so there is no second place to keep in sync.
/// </summary>
public sealed class UpdateService(HttpClient? http = null)
{
    public const string DefaultManifestUrl = "https://tray-control-deck.pages.dev/api/version";
    public static readonly TimeSpan Timeout = TimeSpan.FromSeconds(12);

    private readonly HttpClient _http = http ?? CreateDefault();

    private static HttpClient CreateDefault()
    {
        var c = new HttpClient(new SocketsHttpHandler { ConnectTimeout = TimeSpan.FromSeconds(6) }) { Timeout = UpdateService.Timeout };
        c.DefaultRequestHeaders.TryAddWithoutValidation("User-Agent", "TRAY-Control-Deck/" + Protocol.ProtocolInfo.AppVersion);
        return c;
    }

    /// <summary>Reads and parses the manifest. Exposed for tests and for the Studio "details" view.</summary>
    public async Task<(UpdateManifest? manifest, string? error)> FetchManifestAsync(string url, CancellationToken ct)
    {
        try
        {
            using var r = await _http.GetAsync(url, HttpCompletionOption.ResponseContentRead, ct);
            if (!r.IsSuccessStatusCode) return (null, $"HTTP {(int)r.StatusCode} {r.ReasonPhrase}");
            var text = await r.Content.ReadAsStringAsync(ct);
            if (text.Length is 0 or > 512 * 1024) return (null, "manifest size out of range");
            return ParseManifest(text);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return (null, "timeout"); }
        catch (Exception ex) { return (null, ex.Message); }
    }

    /// <summary>Parses the manifest body. Tolerates the v1.3 shape (no edition) and the v1.5 shape (edition per file).</summary>
    public static (UpdateManifest? manifest, string? error) ParseManifest(string json)
    {
        JsonNode? root;
        try { root = JsonNode.Parse(json); } catch (Exception ex) { return (null, "invalid JSON: " + ex.Message); }
        if (root is not JsonObject o) return (null, "manifest is not an object");
        if (o["ok"]?.GetValue<bool>() == false) return (null, o["error"]?.ToString() ?? "manifest reported failure");
        var version = o["version"]?.ToString();
        if (string.IsNullOrWhiteSpace(version)) return (null, "manifest has no version");
        var list = new List<UpdateTarget>();
        if (o["targets"] is JsonArray arr)
        {
            foreach (var n in arr)
            {
                if (n is not JsonObject t) continue;
                var fileName = t["fileName"]?.ToString();
                var url = t["downloadUrl"]?.ToString();
                if (string.IsNullOrWhiteSpace(fileName) || string.IsNullOrWhiteSpace(url)) continue;
                list.Add(new UpdateTarget(
                    t["id"]?.ToString() ?? fileName,
                    t["edition"]?.ToString(),
                    t["appName"]?.ToString() ?? fileName,
                    t["platform"]?.ToString() ?? "",
                    t["packageId"]?.ToString(),
                    t["updateMode"]?.ToString() ?? "in_place",
                    t["version"]?.ToString() ?? version,
                    fileName,
                    t["size"]?.GetValue<long>() ?? 0,
                    (t["sha256"]?.ToString() ?? "").ToLowerInvariant(),
                    url));
            }
        }
        if (list.Count == 0) return (null, "manifest lists no downloadable files");
        return (new UpdateManifest(
            o["product"]?.ToString() ?? "TRAY Control Deck", version, o["tag"]?.ToString() ?? "v" + version,
            o["releaseUrl"]?.ToString() ?? "", o["releaseNotesUrl"]?.ToString(), o["changelogUrl"]?.ToString(), list), null);
    }

    /// <summary>
    /// Chooses the file that matches this build: same platform, same package id when the manifest names one, and the
    /// Korean or English edition as requested. Falls back to the only file for the platform, so an older manifest
    /// (which has one file per platform) still works.
    /// </summary>
    public static (UpdateTarget? match, UpdateTarget? other) ChooseTarget(UpdateManifest m, string platform, string? packageId, bool english)
    {
        var samePlatform = m.Targets.Where(t => string.Equals(t.Platform, platform, StringComparison.OrdinalIgnoreCase)).ToList();
        if (samePlatform.Count == 0) return (null, null);
        var byPackage = packageId is { Length: > 0 }
            ? samePlatform.Where(t => string.Equals(t.PackageId, packageId, StringComparison.OrdinalIgnoreCase)).ToList()
            : [];
        var pool = byPackage.Count > 0 ? byPackage : samePlatform;
        var want = pool.FirstOrDefault(t => t.IsEnglishEdition == english) ?? pool[0];
        var other = pool.FirstOrDefault(t => !ReferenceEquals(t, want) && t.IsEnglishEdition != want.IsEnglishEdition);
        return (want, other);
    }

    public static bool IsNewer(string current, string latest)
    {
        static Version? V(string s)
        {
            var clean = new string(s.Trim().TrimStart('v', 'V').TakeWhile(c => char.IsDigit(c) || c == '.').ToArray());
            return Version.TryParse(clean, out var v) ? v : null;
        }
        var a = V(current); var b = V(latest);
        if (a is null || b is null) return !string.Equals(current, latest, StringComparison.OrdinalIgnoreCase);
        return b > a;
    }

    public async Task<UpdateCheckResult> CheckAsync(string currentVersion, string platform, string? packageId, bool english, string url, CancellationToken ct)
    {
        var (m, err) = await FetchManifestAsync(url, ct);
        if (m is null) return UpdateCheckResult.Fail(currentVersion, url, err ?? "manifest unavailable");
        var (match, other) = ChooseTarget(m, platform, packageId, english);
        if (match is null) return new UpdateCheckResult(false, currentVersion, m.Version, false, null, null, m.ReleaseUrl, m.ReleaseNotesUrl, m.ChangelogUrl, url, DateTime.UtcNow, "no file for this platform");
        return new UpdateCheckResult(true, currentVersion, m.Version, IsNewer(currentVersion, match.Version), match, other,
            m.ReleaseUrl, m.ReleaseNotesUrl, m.ChangelogUrl, url, DateTime.UtcNow, null);
    }

    /// <summary>
    /// Downloads to <paramref name="folder"/> and verifies the SHA-256 while streaming. The file only gets its final
    /// name after the hash matches; a mismatch or a cancel leaves the .part file removed and reports the actual hash.
    /// </summary>
    public async Task<UpdateDownloadResult> DownloadAsync(UpdateTarget t, string folder, IProgress<double>? progress, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(t.Sha256)) return UpdateDownloadResult.Fail("manifest has no SHA-256 for this file");
        Directory.CreateDirectory(folder);
        var safe = string.Concat(Path.GetFileName(t.FileName).Select(c => Path.GetInvalidFileNameChars().Contains(c) ? '_' : c));
        var final = Path.Combine(folder, safe);
        var part = final + ".part";
        try
        {
            using var r = await _http.GetAsync(t.DownloadUrl, HttpCompletionOption.ResponseHeadersRead, ct);
            if (!r.IsSuccessStatusCode) return UpdateDownloadResult.Fail($"HTTP {(int)r.StatusCode} {r.ReasonPhrase}");
            var total = r.Content.Headers.ContentLength ?? t.Size;
            await using var src = await r.Content.ReadAsStreamAsync(ct);
            await using var dst = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 16, true);
            using var sha = SHA256.Create();
            var buf = new byte[1 << 16];
            long done = 0;
            while (true)
            {
                var n = await src.ReadAsync(buf, ct);
                if (n <= 0) break;
                sha.TransformBlock(buf, 0, n, null, 0);
                await dst.WriteAsync(buf.AsMemory(0, n), ct);
                done += n;
                if (total > 0) progress?.Report(Math.Clamp(done / (double)total, 0, 1));
            }
            sha.TransformFinalBlock(buf, 0, 0);
            var hash = Convert.ToHexString(sha.Hash!).ToLowerInvariant();
            await dst.FlushAsync(ct);
            dst.Close();
            if (!string.Equals(hash, t.Sha256, StringComparison.OrdinalIgnoreCase))
            {
                try { File.Delete(part); } catch { }
                return new UpdateDownloadResult(false, null, done, hash, false, "SHA-256 mismatch: expected " + t.Sha256);
            }
            if (File.Exists(final)) File.Delete(final);
            File.Move(part, final);
            progress?.Report(1);
            return new UpdateDownloadResult(true, final, done, hash, true, null);
        }
        catch (OperationCanceledException)
        {
            try { if (File.Exists(part)) File.Delete(part); } catch { }
            return UpdateDownloadResult.Fail("cancelled");
        }
        catch (Exception ex)
        {
            try { if (File.Exists(part)) File.Delete(part); } catch { }
            return UpdateDownloadResult.Fail(ex.Message);
        }
    }

    /// <summary>Verifies an already downloaded file against the manifest (used before launching an installer).</summary>
    public static async Task<(bool ok, string hash)> VerifyFileAsync(string path, string expected, CancellationToken ct)
    {
        await using var f = File.OpenRead(path);
        var hash = Convert.ToHexString(await SHA256.HashDataAsync(f, ct)).ToLowerInvariant();
        return (string.Equals(hash, expected, StringComparison.OrdinalIgnoreCase), hash);
    }
}
