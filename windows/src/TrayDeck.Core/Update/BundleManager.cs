using System.IO.Compression;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TrayDeck.Core.Update;

/// <summary>One file inside a web bundle, with the hash that must match after extraction.</summary>
public sealed record BundleFileInfo(string Path, string Sha256, long Bytes);

/// <summary>The <c>bundle.json</c> that every <c>tray-deck-web-bundle-*.zip</c> carries at its root.</summary>
public sealed class BundleManifest
{
    public int SchemaVersion { get; set; } = 1;
    public string BundleId { get; set; } = "";
    public string Version { get; set; } = "";
    /// <summary>Oldest native (APK / Setup) build that can run this bundle.</summary>
    public string MinNativeVersion { get; set; } = "1.0.0";
    public string CreatedAt { get; set; } = "";
    public string Entry { get; set; } = "deck/index.html";
    public string? Notes { get; set; }
    public List<BundleFileInfo> Files { get; set; } = [];
}

/// <summary>What the public manifest (<c>GET /api/version</c>) offers for a bundle; "no bundle" is a normal answer.</summary>
public sealed record BundleOffer(
    bool Ok, string? Error, string NativeVersion, string? BundleVersion, string? MinNativeVersion,
    bool Available, bool RequiresNativeUpdate, string? FileName, long Size, string? Sha256, string? DownloadUrl,
    int FileCount, string? NotesUrl)
{
    public static BundleOffer Fail(string native, string error) => new(false, error, native, null, null, false, false, null, 0, null, null, 0, null);
    public static BundleOffer None(string native) => new(true, null, native, null, null, false, false, null, 0, null, null, 0, null);
}

public sealed record BundleStageResult(bool Ok, string? Version, string? Dir, int Files, long Bytes, string? Sha256, string? Error)
{
    public static BundleStageResult Fail(string error) => new(false, null, null, 0, 0, null, error);
}

/// <summary>Pointer written when a bundle is activated; <see cref="Previous"/> is the rollback target.</summary>
public sealed class BundlePointer
{
    public string Version { get; set; } = "";
    public string? Previous { get; set; }
    public string ActivatedAt { get; set; } = "";
    public int Attempts { get; set; }
}

public sealed record BundleHealth(string Version, bool Healthy, string At, string? Reason);

/// <summary>Result of the start-up decision: keep what is active, or fall back before showing a broken UI.</summary>
public sealed record BundleDecision(string Action, string? Version, string? Reason);

/// <summary>
/// OTA full-source hot update engine (v1.6.0).
///
/// The installed APK / Setup keeps only the native engine (sockets, TLS, haptics, biometrics, file I/O and the WebView
/// container). The UI, themes, language packs, presets and the action catalogue are downloaded as one ZIP, verified
/// file by file against the hashes in <c>bundle.json</c>, unpacked next to the previous version and switched with a
/// one-file pointer. Nothing is ever written over a live bundle, so a failed download or a bad extraction leaves the
/// running version untouched.
///
/// Brick protection: after <see cref="Activate"/> the page must call <see cref="MarkHealthy"/> once it has painted.
/// If the app starts again and the active bundle has no health record (it crashed or hung while loading), the pointer
/// moves back to the previous bundle — or to the built-in UI when there is none.
/// </summary>
public sealed class BundleManager
{
    public const int ManifestSchema = 1;
    public const long MaxBundleBytes = 64L * 1024 * 1024;
    public const long MaxSingleFileBytes = 24L * 1024 * 1024;
    public const int MaxFiles = 4_000;
    public const string ManifestName = "bundle.json";
    public const string HealthFileName = "health.json";
    public const string PointerFileName = "current.json";

    private readonly HttpClient _http;
    private readonly object _gate = new();

    public BundleManager(string root, string nativeVersion, HttpClient? http = null)
    {
        Root = root;
        NativeVersion = nativeVersion;
        _http = http ?? CreateDefault(nativeVersion);
    }

    public string Root { get; }
    public string NativeVersion { get; }
    public string BundlesDir => Path.Combine(Root, "bundles");
    public string PointerPath => Path.Combine(Root, PointerFileName);
    public string HealthPath => Path.Combine(Root, HealthFileName);
    public string DownloadsDir => Path.Combine(Root, "downloads");

    private static HttpClient CreateDefault(string nativeVersion)
    {
        var c = new HttpClient(new SocketsHttpHandler { ConnectTimeout = TimeSpan.FromSeconds(8) })
        {
            Timeout = TimeSpan.FromMinutes(3)
        };
        c.DefaultRequestHeaders.TryAddWithoutValidation("User-Agent", "TRAY-Control-Deck/" + nativeVersion);
        return c;
    }

    // ───────────────────────── versions ─────────────────────────

    /// <summary>"v1.6.0" / "1.6" / "1.6.0-beta.2" → [1,6,0]; null when there is no number.</summary>
    public static int[]? ParseVersion(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var s = text.Trim();
        if (s.StartsWith('v') || s.StartsWith('V')) s = s[1..];
        var end = 0;
        while (end < s.Length && (char.IsDigit(s[end]) || s[end] == '.')) end++;
        if (end == 0) return null;
        var parts = s[..end].Split('.');
        var nums = new List<int>();
        foreach (var p in parts)
        {
            if (p.Length == 0) continue;
            if (!int.TryParse(p, out var n) || n < 0) return null;
            nums.Add(n);
        }
        return nums.Count == 0 ? null : nums.ToArray();
    }

    /// <summary>True when <paramref name="a"/> is an older version than <paramref name="b"/> (numeric segments, missing = 0).</summary>
    public static bool IsOlder(string? a, string? b)
    {
        var x = ParseVersion(a);
        var y = ParseVersion(b);
        if (y is null) return false;
        if (x is null) return true;
        for (var i = 0; i < Math.Max(x.Length, y.Length); i++)
        {
            var p = i < x.Length ? x[i] : 0;
            var q = i < y.Length ? y[i] : 0;
            if (p != q) return p < q;
        }
        return false;
    }

    // ───────────────────────── manifest reading ─────────────────────────

    /// <summary>
    /// Reads the <c>bundle</c> block of the public version manifest. A manifest without it (v1.5.0 site, or a release
    /// that ships no bundle) is not an error — it simply means there is nothing to hot-update.
    /// </summary>
    public static BundleOffer ParseOffer(string manifestJson, string nativeVersion, string? platform = null)
    {
        JsonNode? root;
        try { root = JsonNode.Parse(manifestJson, documentOptions: new JsonDocumentOptions { MaxDepth = 16 }); }
        catch (Exception ex) { return BundleOffer.Fail(nativeVersion, "invalid JSON: " + ex.Message); }
        if (root is not JsonObject o) return BundleOffer.Fail(nativeVersion, "manifest is not an object");
        if (o["ok"]?.GetValue<bool>() == false) return BundleOffer.Fail(nativeVersion, o["error"]?.ToString() ?? "manifest reported failure");
        var latestApp = o["version"]?.ToString();
        var node = o["bundle"] ?? o["bundles"];
        if (node is null) return BundleOffer.None(nativeVersion);

        JsonObject? pick = node switch
        {
            JsonObject single => single,
            JsonArray arr => arr.OfType<JsonObject>()
                .Where(x => platform is null || string.Equals(x["platform"]?.ToString(), platform, StringComparison.OrdinalIgnoreCase) || x["platform"]?.ToString() is "any" or null)
                .OrderBy(x => x["platform"] is null ? 1 : 0)
                .FirstOrDefault(),
            _ => null
        };
        if (pick is null) return BundleOffer.None(nativeVersion);

        var version = pick["version"]?.ToString();
        var minNative = pick["minNativeVersion"]?.ToString() ?? pick["minNative"]?.ToString() ?? "0";
        var sha = pick["sha256"]?.ToString();
        var fileName = pick["fileName"]?.ToString();
        var url = pick["downloadUrl"]?.ToString() ?? pick["url"]?.ToString();
        var size = pick["size"]?.GetValue<long>() ?? 0;
        var count = pick["fileCount"]?.GetValue<int>() ?? 0;
        if (string.IsNullOrWhiteSpace(version) || string.IsNullOrWhiteSpace(fileName) || string.IsNullOrWhiteSpace(url))
            return BundleOffer.Fail(nativeVersion, "bundle entry is incomplete");
        if (sha is null || sha.Length != 64 || !sha.All(Uri.IsHexDigit)) return BundleOffer.Fail(nativeVersion, "bundle entry has no SHA-256");
        if (!url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return BundleOffer.Fail(nativeVersion, "bundle downloadUrl must be https");
        if (size > MaxBundleBytes) return BundleOffer.Fail(nativeVersion, "bundle is larger than the limit");
        var requiresNative = IsOlder(nativeVersion, minNative);
        var available = IsOlder(nativeVersion, version) && !requiresNative;
        return new BundleOffer(true, null, nativeVersion, version, minNative, available, requiresNative,
            fileName, size, sha.ToLowerInvariant(), url, count, pick["notesUrl"]?.ToString());
    }

    public static BundleManifest? ParseManifest(string json)
    {
        try
        {
            var m = JsonSerializer.Deserialize<BundleManifest>(json, Protocol.Json.Options);
            if (m is null || m.SchemaVersion != ManifestSchema || string.IsNullOrWhiteSpace(m.Version)) return null;
            return m;
        }
        catch { return null; }
    }

    /// <summary>Rejects anything that could escape the bundle directory or confuse the file system.</summary>
    public static bool IsSafeRelativePath(string? path, out string normalized)
    {
        normalized = "";
        if (string.IsNullOrWhiteSpace(path) || path.Length > 200) return false;
        var p = path.Replace('\\', '/').Trim();
        if (p.StartsWith('/') || p.Contains(':') || p.Contains('\0')) return false;
        var parts = p.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 0) return false;
        foreach (var part in parts)
        {
            if (part is "." or "..") return false;
            if (part.EndsWith(' ') || part.EndsWith('.')) return false;
            if (part.IndexOfAny(['<', '>', '"', '|', '?', '*']) >= 0) return false;
        }
        normalized = string.Join('/', parts);
        return true;
    }

    public static string Sha256File(string path)
    {
        using var s = File.OpenRead(path);
        return Convert.ToHexStringLower(SHA256.HashData(s));
    }

    public static string Sha256Bytes(ReadOnlySpan<byte> bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    // ───────────────────────── state ─────────────────────────

    public BundlePointer? ReadPointer()
    {
        try
        {
            if (!File.Exists(PointerPath)) return null;
            var p = JsonSerializer.Deserialize<BundlePointer>(File.ReadAllText(PointerPath), Protocol.Json.Options);
            return p is null || string.IsNullOrEmpty(p.Version) ? null : p;
        }
        catch { return null; }
    }

    private void WritePointer(BundlePointer p)
    {
        Directory.CreateDirectory(Root);
        var tmp = PointerPath + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(p, Protocol.Json.Options), Encoding.UTF8);
        File.Move(tmp, PointerPath, overwrite: true);
    }

    public BundleHealth? ReadHealth()
    {
        try
        {
            if (!File.Exists(HealthPath)) return null;
            return JsonSerializer.Deserialize<BundleHealth>(File.ReadAllText(HealthPath), Protocol.Json.Options);
        }
        catch { return null; }
    }

    public string? ActiveVersion => ReadPointer()?.Version;

    public string? DirFor(string version) => IsSafeRelativePath(version, out var v) && !v.Contains('/') ? Path.Combine(BundlesDir, v) : null;

    /// <summary>The root of the active bundle (contains deck/, studio/, themes/, i18n/), or null for the built-in UI.</summary>
    public string? ActiveRoot
    {
        get
        {
            var p = ReadPointer();
            if (p is null) return null;
            var dir = DirFor(p.Version);
            return dir is not null && File.Exists(Path.Combine(dir, ManifestName)) ? dir : null;
        }
    }

    public BundleManifest? ActiveManifest
    {
        get
        {
            var dir = ActiveRoot;
            if (dir is null) return null;
            try { return ParseManifest(File.ReadAllText(Path.Combine(dir, ManifestName))); } catch { return null; }
        }
    }

    /// <summary>Start-up decision: keep the active bundle, or move the pointer back before the UI is shown.</summary>
    public BundleDecision DecideStartup()
    {
        lock (_gate)
        {
            var p = ReadPointer();
            if (p is null) return new BundleDecision("keep", null, "no bundle");
            var dir = DirFor(p.Version);
            var manifest = dir is not null && File.Exists(Path.Combine(dir, ManifestName)) ? ParseManifest(File.ReadAllText(Path.Combine(dir, ManifestName))) : null;
            if (dir is null || manifest is null || !Directory.Exists(dir))
            {
                var back = SwapBack(p, "bundle missing or unreadable");
                return new BundleDecision("rollback", back, "bundle missing or unreadable");
            }
            if (IsOlder(NativeVersion, manifest.MinNativeVersion))
            {
                var back = SwapBack(p, "native build is older than the bundle requires");
                return new BundleDecision("rollback", back, "native build older than minNativeVersion");
            }
            var health = ReadHealth();
            var healthy = health is not null && health.Healthy && health.Version == p.Version;
            if (!healthy)
            {
                // First start after activation: count the attempt. Two starts without the page reporting health means
                // the bundle never painted — go back instead of looping.
                p.Attempts += 1;
                if (p.Attempts > 1)
                {
                    var back = SwapBack(p, "bundle never reported healthy");
                    return new BundleDecision("rollback", back, "bundle never reported healthy");
                }
                WritePointer(p);
                return new BundleDecision("pending", p.Version, "waiting for the page to report health");
            }
            return new BundleDecision("keep", p.Version, null);
        }
    }

    /// <summary>Called by the page once it has painted the deck; the only way a bundle becomes permanent.</summary>
    public bool MarkHealthy(string? version = null)
    {
        lock (_gate)
        {
            var p = ReadPointer();
            if (p is null) return false;
            if (version is not null && version != p.Version) return false;
            Directory.CreateDirectory(Root);
            File.WriteAllText(HealthPath, JsonSerializer.Serialize(new BundleHealth(p.Version, true, DateTime.UtcNow.ToString("O"), null), Protocol.Json.Options));
            if (p.Attempts != 0) { p.Attempts = 0; WritePointer(p); }
            return true;
        }
    }

    private string? SwapBack(BundlePointer p, string reason)
    {
        var previous = p.Previous;
        var prevDir = previous is null ? null : DirFor(previous);
        var hasPrev = prevDir is not null && File.Exists(Path.Combine(prevDir, ManifestName));
        if (hasPrev)
        {
            WritePointer(new BundlePointer { Version = previous!, Previous = null, ActivatedAt = DateTime.UtcNow.ToString("O"), Attempts = 0 });
            File.WriteAllText(HealthPath, JsonSerializer.Serialize(new BundleHealth(previous!, true, DateTime.UtcNow.ToString("O"), "rolled back: " + reason), Protocol.Json.Options));
            return previous;
        }
        try { if (File.Exists(PointerPath)) File.Delete(PointerPath); } catch { }
        try { File.WriteAllText(HealthPath, JsonSerializer.Serialize(new BundleHealth("builtin", true, DateTime.UtcNow.ToString("O"), "rolled back to built-in: " + reason), Protocol.Json.Options)); } catch { }
        return null;
    }

    /// <summary>Explicit rollback (settings → "이전 버전으로 돌아가기").</summary>
    public bool Rollback(string reason = "user")
    {
        lock (_gate)
        {
            var p = ReadPointer();
            if (p is null) return false;
            SwapBack(p, reason);
            return true;
        }
    }

    // ───────────────────────── download & extract ─────────────────────────

    /// <summary>Downloads the bundle to <c>downloads/</c>, hashing while streaming; the final name only appears on a match.</summary>
    public async Task<(string? path, string? error)> DownloadAsync(BundleOffer offer, IProgress<int>? progress = null, CancellationToken ct = default)
    {
        if (!offer.Ok || offer.DownloadUrl is null || offer.Sha256 is null || offer.FileName is null) return (null, offer.Error ?? "no bundle offered");
        var safeName = new string(offer.FileName.Where(c => char.IsLetterOrDigit(c) || c is '.' or '-' or '_').ToArray());
        if (safeName.Length == 0 || !safeName.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)) return (null, "unexpected bundle file name");
        Directory.CreateDirectory(DownloadsDir);
        var final = Path.Combine(DownloadsDir, safeName);
        var part = final + ".part";
        try
        {
            using var resp = await _http.GetAsync(offer.DownloadUrl, HttpCompletionOption.ResponseHeadersRead, ct);
            if (!resp.IsSuccessStatusCode) return (null, $"HTTP {(int)resp.StatusCode}");
            var total = resp.Content.Headers.ContentLength ?? offer.Size;
            if (total > MaxBundleBytes) return (null, "bundle is larger than the limit");
            await using var src = await resp.Content.ReadAsStreamAsync(ct);
            await using var dst = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None, 81920, useAsync: true);
            using var sha = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            var buffer = new byte[81920];
            long done = 0;
            while (true)
            {
                var n = await src.ReadAsync(buffer, ct);
                if (n <= 0) break;
                done += n;
                if (done > MaxBundleBytes) { await dst.DisposeAsync(); TryDelete(part); return (null, "bundle is larger than the limit"); }
                sha.AppendData(buffer, 0, n);
                await dst.WriteAsync(buffer.AsMemory(0, n), ct);
                if (total > 0) progress?.Report((int)Math.Clamp(done * 100 / total, 0, 100));
            }
            await dst.FlushAsync(ct);
            var hash = Convert.ToHexStringLower(sha.GetHashAndReset());
            if (!string.Equals(hash, offer.Sha256, StringComparison.OrdinalIgnoreCase))
            {
                TryDelete(part);
                return (null, $"SHA-256 mismatch (got {hash[..12]}…, expected {offer.Sha256[..12]}…)");
            }
            if (File.Exists(final)) File.Delete(final);
            File.Move(part, final);
            progress?.Report(100);
            return (final, null);
        }
        catch (OperationCanceledException) { TryDelete(part); return (null, "cancelled"); }
        catch (Exception ex) { TryDelete(part); return (null, ex.Message); }
    }

    /// <summary>Unpacks a verified ZIP into <c>bundles/{version}</c> atomically; a bad file aborts before anything is switched.</summary>
    public BundleStageResult Stage(string zipPath, string? expectVersion = null)
    {
        try
        {
            if (!File.Exists(zipPath)) return BundleStageResult.Fail("zip not found");
            if (new FileInfo(zipPath).Length > MaxBundleBytes) return BundleStageResult.Fail("zip is larger than the limit");
            var work = Path.Combine(BundlesDir, ".staging-" + Guid.NewGuid().ToString("N")[..8]);
            Directory.CreateDirectory(work);
            var files = 0;
            long bytes = 0;
            BundleManifest? manifest = null;
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var hashes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            using (var zip = ZipFile.OpenRead(zipPath))
            {
                if (zip.Entries.Count > MaxFiles) { TryDeleteDir(work); return BundleStageResult.Fail("too many files in the bundle"); }
                foreach (var entry in zip.Entries)
                {
                    if (entry.FullName.EndsWith('/')) continue;
                    if (!IsSafeRelativePath(entry.FullName, out var rel)) { TryDeleteDir(work); return BundleStageResult.Fail("unsafe path in bundle: " + entry.FullName); }
                    if (!seen.Add(rel)) { TryDeleteDir(work); return BundleStageResult.Fail("duplicate path in bundle: " + rel); }
                    if (entry.Length > MaxSingleFileBytes) { TryDeleteDir(work); return BundleStageResult.Fail("file too large: " + rel); }
                    bytes += entry.Length;
                    if (bytes > MaxBundleBytes) { TryDeleteDir(work); return BundleStageResult.Fail("bundle expands past the limit"); }
                    var target = Path.Combine(work, rel.Replace('/', Path.DirectorySeparatorChar));
                    Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                    using (var input = entry.Open())
                    using (var output = new FileStream(target, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        var buffer = new byte[81920];
                        using var fileSha = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
                        int n;
                        while ((n = input.Read(buffer, 0, buffer.Length)) > 0)
                        {
                            fileSha.AppendData(buffer, 0, n);
                            output.Write(buffer, 0, n);
                        }
                        hashes[rel] = Convert.ToHexStringLower(fileSha.GetHashAndReset());
                    }
                    files++;
                }
            }

            var manifestPath = Path.Combine(work, ManifestName);
            if (!File.Exists(manifestPath)) { TryDeleteDir(work); return BundleStageResult.Fail("bundle.json is missing"); }
            manifest = ParseManifest(File.ReadAllText(manifestPath));
            if (manifest is null) { TryDeleteDir(work); return BundleStageResult.Fail("bundle.json is invalid"); }
            if (expectVersion is not null && manifest.Version != expectVersion) { TryDeleteDir(work); return BundleStageResult.Fail($"version mismatch: zip says {manifest.Version}"); }
            if (manifest.Files.Count > 0)
            {
                foreach (var f in manifest.Files)
                {
                    if (!IsSafeRelativePath(f.Path, out var rel)) { TryDeleteDir(work); return BundleStageResult.Fail("manifest lists an unsafe path"); }
                    if (!hashes.TryGetValue(rel, out var actual)) { TryDeleteDir(work); return BundleStageResult.Fail("manifest file missing from the zip: " + rel); }
                    if (!string.Equals(actual, f.Sha256, StringComparison.OrdinalIgnoreCase)) { TryDeleteDir(work); return BundleStageResult.Fail("hash mismatch: " + rel); }
                    if (f.Bytes > 0 && new FileInfo(Path.Combine(work, rel.Replace('/', Path.DirectorySeparatorChar))).Length != f.Bytes)
                    { TryDeleteDir(work); return BundleStageResult.Fail("size mismatch: " + rel); }
                }
                var listed = manifest.Files.Select(f => f.Path.Replace('\\', '/')).ToHashSet(StringComparer.OrdinalIgnoreCase);
                foreach (var extra in hashes.Keys.Where(k => k != ManifestName && !listed.Contains(k)))
                { TryDeleteDir(work); return BundleStageResult.Fail("file not listed in bundle.json: " + extra); }
            }
            if (IsOlder(manifest.MinNativeVersion, "0")) { TryDeleteDir(work); return BundleStageResult.Fail("minNativeVersion is invalid"); }

            // Switch: move the finished staging folder to bundles/{version}. If that version already exists (re-apply),
            // the new copy replaces it only after the old one is unlinked, so a half-written folder is never visible.
            if (!IsSafeRelativePath(manifest.Version, out var ver) || ver.Contains('/')) { TryDeleteDir(work); return BundleStageResult.Fail("version is not a safe folder name"); }
            var dest = Path.Combine(BundlesDir, ver);
            var old = Path.Combine(BundlesDir, ".old-" + Guid.NewGuid().ToString("N")[..8]);
            if (Directory.Exists(dest)) Directory.Move(dest, old);
            Directory.Move(work, dest);
            if (Directory.Exists(old)) { try { Directory.Delete(old, true); } catch { } }
            return new BundleStageResult(true, manifest.Version, dest, files, bytes, Sha256File(zipPath), null);
        }
        catch (Exception ex)
        {
            return BundleStageResult.Fail(ex.Message);
        }
    }

    /// <summary>Points the app at a staged version and records the current one as the rollback target.</summary>
    public bool Activate(string version)
    {
        lock (_gate)
        {
            var dir = DirFor(version);
            if (dir is null || !File.Exists(Path.Combine(dir, ManifestName))) return false;
            var manifest = ParseManifest(File.ReadAllText(Path.Combine(dir, ManifestName)));
            if (manifest is null || IsOlder(NativeVersion, manifest.MinNativeVersion)) return false;
            var current = ReadPointer();
            var previous = current is { } c && c.Version != version ? c.Version : null;
            WritePointer(new BundlePointer { Version = version, Previous = previous, ActivatedAt = DateTime.UtcNow.ToString("O"), Attempts = 0 });
            try { if (File.Exists(HealthPath)) File.Delete(HealthPath); } catch { }
            Prune(3);
            return true;
        }
    }

    /// <summary>Keeps the active, the previous and the newest bundles; everything else is deleted.</summary>
    public int Prune(int keep)
    {
        try
        {
            if (!Directory.Exists(BundlesDir)) return 0;
            var p = ReadPointer();
            var protectedNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { ".", ".." };
            if (p?.Version is { } v) protectedNames.Add(v);
            if (p?.Previous is { } pv) protectedNames.Add(pv);
            var dirs = new DirectoryInfo(BundlesDir).GetDirectories()
                .Where(d => !d.Name.StartsWith('.'))
                .OrderByDescending(d => d.LastWriteTimeUtc)
                .ToList();
            var kept = 0;
            var removed = 0;
            foreach (var d in dirs)
            {
                if (protectedNames.Contains(d.Name) || kept < keep) { kept++; continue; }
                try { d.Delete(true); removed++; } catch { }
            }
            foreach (var junk in new DirectoryInfo(BundlesDir).GetDirectories().Where(d => d.Name.StartsWith(".staging-") || d.Name.StartsWith(".old-")))
            { try { junk.Delete(true); } catch { } }
            return removed;
        }
        catch { return 0; }
    }

    public List<(string version, string? previous, long bytes, string? activatedAt)> Installed()
    {
        var p = ReadPointer();
        var rows = new List<(string, string?, long, string?)>();
        if (!Directory.Exists(BundlesDir)) return rows;
        foreach (var d in new DirectoryInfo(BundlesDir).GetDirectories().Where(d => !d.Name.StartsWith('.')))
        {
            long bytes = 0;
            try { bytes = d.EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length); } catch { }
            rows.Add((d.Name, d.Name == p?.Version ? p?.Previous : null, bytes, d.Name == p?.Version ? p?.ActivatedAt : null));
        }
        return rows.OrderByDescending(r => ParseVersion(r.Item1) is { } v ? (IEnumerable<int>)v.Reverse() : []).ToList();
    }

    // ───────────────────────── high level ─────────────────────────

    public async Task<BundleOffer> CheckAsync(string manifestUrl, string? platform = null, CancellationToken ct = default)
    {
        try
        {
            using var r = await _http.GetAsync(manifestUrl, HttpCompletionOption.ResponseContentRead, ct);
            if (!r.IsSuccessStatusCode) return BundleOffer.Fail(NativeVersion, $"HTTP {(int)r.StatusCode}");
            var text = await r.Content.ReadAsStringAsync(ct);
            if (text.Length is 0 or > 512 * 1024) return BundleOffer.Fail(NativeVersion, "manifest size out of range");
            var offer = ParseOffer(text, NativeVersion, platform);
            // Repair case: the active bundle was rolled back (or deleted) and the server offers exactly the native version again.
            if (offer.Ok && !offer.Available && !offer.RequiresNativeUpdate && offer.BundleVersion is { } v && v == NativeVersion && ActiveRoot is null)
                offer = offer with { Available = true };
            return offer;
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return BundleOffer.Fail(NativeVersion, "timeout"); }
        catch (Exception ex) { return BundleOffer.Fail(NativeVersion, ex.Message); }
    }

    /// <summary>Check → download → verify → stage → activate.</summary>
    public async Task<(BundleOffer offer, BundleStageResult stage, bool activated)> ApplyAsync(string manifestUrl, string? platform = null, IProgress<int>? progress = null, CancellationToken ct = default)
    {
        var offer = await CheckAsync(manifestUrl, platform, ct);
        if (!offer.Ok || !offer.Available) return (offer, BundleStageResult.Fail(offer.Error ?? (offer.RequiresNativeUpdate ? "native update required" : "no bundle offered")), false);
        var (path, error) = await DownloadAsync(offer, progress, ct);
        if (path is null) return (offer, BundleStageResult.Fail(error ?? "download failed"), false);
        var stage = Stage(path, offer.BundleVersion);
        if (!stage.Ok) return (offer, stage, false);
        var ok = Activate(stage.Version!);
        return (offer, stage, ok);
    }

    /// <summary>Machine-readable state for the Studio / deck update centre.</summary>
    public JsonObject StateJson()
    {
        var p = ReadPointer();
        var health = ReadHealth();
        var manifest = ActiveManifest;
        var installed = new JsonArray();
        foreach (var (version, previous, bytes, at) in Installed())
            installed.Add(new JsonObject { ["version"] = version, ["previous"] = previous, ["bytes"] = bytes, ["activatedAt"] = at, ["active"] = version == p?.Version });
        return new JsonObject
        {
            ["nativeVersion"] = NativeVersion,
            ["activeVersion"] = p?.Version,
            ["previousVersion"] = p?.Previous,
            ["attempts"] = p?.Attempts ?? 0,
            ["activatedAt"] = p?.ActivatedAt,
            ["healthy"] = health is not null && health.Healthy && health.Version == (p?.Version ?? "builtin"),
            ["health"] = health is null ? null : new JsonObject { ["version"] = health.Version, ["ok"] = health.Healthy, ["at"] = health.At, ["reason"] = health.Reason },
            ["files"] = manifest?.Files.Count ?? 0,
            ["minNativeVersion"] = manifest?.MinNativeVersion,
            ["root"] = Root,
            ["installed"] = installed,
        };
    }

    private static void TryDelete(string path) { try { if (File.Exists(path)) File.Delete(path); } catch { } }
    private static void TryDeleteDir(string path) { try { if (Directory.Exists(path)) Directory.Delete(path, true); } catch { } }
}
