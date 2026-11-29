using System.Globalization;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.Json.Nodes;
using TrayDeck.Core.Model;
using TrayDeck.Core.Protocol;
using TrayDeck.Core.Storage;

namespace TrayDeck.Core.Data;

/// <summary>
/// Client for the online theme hub (the project website). The engine — never the Studio page — does the network
/// work, so the WebView keeps its "no network at all" rule.
/// <para>
/// Endpoints used (both provided by the website, see <c>work/tray-control-deck/website/functions/api/themes</c>):
/// <c>GET {hub}/api/themes</c> → theme list, <c>GET {hub}/api/themes/{id}/download[?format=json]</c> → a
/// <c>.traytheme</c> pack or a single ThemeDef JSON.
/// </para>
/// <para>
/// Safety rules, same as every other import path in this program: https only (plain http is accepted only for a
/// loopback hub during development), bounded response sizes, bounded redirects, and every downloaded pack goes
/// through <see cref="ThemePackage.Import"/> which verifies hashes and refuses anything executable. A download
/// never changes the profile by itself — the Studio adds the returned themes to the draft (undoable) and applies.
/// </para>
/// <para>
/// Caching: the last successful list is kept in memory and on disk (<c>{dataRoot}/cache/theme-hub.json</c>) for
/// <see cref="ListTtl"/>, so switching pages in the Studio does not hit the network again. A failed refresh falls
/// back to the cached copy and reports <c>offline: true</c> instead of losing what the user was looking at.
/// </para>
/// </summary>
public sealed class ThemeHub
{
    public const string DefaultUrl = "https://tray-control-deck.pages.dev";
    public const string UrlSettingKey = "theme.hub.url";
    public const string EnvVar = "TRAYDECK_THEME_HUB_URL";
    public const int MaxListBytes = 4 << 20;          // 4 MiB of JSON is already ~7,000 themes
    public const long MaxPackBytes = 128L << 20;      // a community pack with a short video
    public const long MaxThemeJsonBytes = 1 << 20;
    public static readonly TimeSpan ListTtl = TimeSpan.FromMinutes(10);

    private static readonly HttpClient Http = CreateHttp();
    private readonly string _cachePath;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private JsonObject? _list;                        // {hubUrl, fetchedAt, payload}
    private DateTime _listAt = DateTime.MinValue;

    public ThemeHub(string cacheDir) => _cachePath = Path.Combine(cacheDir, "theme-hub.json");

    public string CachePath => _cachePath;

    private static HttpClient CreateHttp()
    {
        var handler = new HttpClientHandler
        {
            AllowAutoRedirect = false,                 // redirects are followed by hand so https cannot be downgraded
            AutomaticDecompression = DecompressionMethods.All,
            CheckCertificateRevocationList = true,
        };
        var http = new HttpClient(handler) { Timeout = System.Threading.Timeout.InfiniteTimeSpan };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("TRAY-Control-Deck/" + ProtocolInfo.AppVersion +
                                                       " (+https://github.com/traydev0328/tray-control-deck)");
        return http;
    }

    // ───────────────────────── configuration ─────────────────────────

    /// <summary>Hub base URL: the saved setting, else the environment variable, else the public site.</summary>
    public static string ResolveBaseUrl(string? fromSettings)
    {
        var raw = !string.IsNullOrWhiteSpace(fromSettings) ? fromSettings
            : Environment.GetEnvironmentVariable(EnvVar) is { Length: > 0 } e ? e
            : DefaultUrl;
        return NormalizeBaseUrl(raw);
    }

    /// <summary>Validates and normalises a hub URL (absolute, https or loopback, no query/fragment).</summary>
    public static string NormalizeBaseUrl(string? raw)
    {
        var s = (raw ?? "").Trim();
        if (s.Length == 0) return DefaultUrl;
        if (!s.Contains("://", StringComparison.Ordinal)) s = "https://" + s;
        if (!Uri.TryCreate(s, UriKind.Absolute, out var uri))
            throw new ArgumentException(L10n.T("테마 허브 주소가 올바르지 않습니다: {0}", raw));
        if (!Allowed(uri))
            throw new ArgumentException(L10n.T("테마 허브는 https 주소만 사용할 수 있습니다 (개발용 localhost 예외)"));
        var path = uri.AbsolutePath.TrimEnd('/');
        return uri.GetLeftPart(UriPartial.Authority) + path;
    }

    private static bool Allowed(Uri uri) =>
        uri.Scheme == Uri.UriSchemeHttps ||
        (uri.Scheme == Uri.UriSchemeHttp && (uri.IsLoopback || uri.Host is "localhost" or "127.0.0.1" or "::1"));

    /// <summary>Settings payload for the Studio's hub settings dialog.</summary>
    public JsonObject Config(SettingsStore settings)
    {
        string? saved = null;
        try { saved = settings.Get<string?>(UrlSettingKey, null); } catch { }
        var env = Environment.GetEnvironmentVariable(EnvVar);
        var effective = ResolveBaseUrl(saved);
        return new JsonObject
        {
            ["hubUrl"] = effective,
            ["defaultUrl"] = DefaultUrl,
            ["saved"] = string.IsNullOrWhiteSpace(saved) ? null : saved,
            ["envOverride"] = string.IsNullOrWhiteSpace(env) ? null : env,
            ["ttlSeconds"] = (int)ListTtl.TotalSeconds,
            ["cachePath"] = _cachePath,
        };
    }

    /// <summary>Stores (or clears, with an empty value) the hub URL. Returns the config after the change.</summary>
    public JsonObject SetHubUrl(SettingsStore settings, string? url)
    {
        if (string.IsNullOrWhiteSpace(url)) settings.Set<string?>(UrlSettingKey, null);
        else settings.Set(UrlSettingKey, NormalizeBaseUrl(url));
        _list = null; _listAt = DateTime.MinValue;     // a different hub has a different list
        return Config(settings);
    }

    // ───────────────────────── list ─────────────────────────

    /// <summary>
    /// The theme list, from cache when it is fresh (or when the network failed), from the hub otherwise.
    /// <paramref name="query"/> filters name/author/tags/id/description on the engine side so the Studio's search
    /// box stays instant without a second round trip per keystroke.
    /// </summary>
    public async Task<JsonObject> ListAsync(SettingsStore settings, bool refresh, string? query = null, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            string? saved = null;
            try { saved = settings.Get<string?>(UrlSettingKey, null); } catch { }
            var baseUrl = ResolveBaseUrl(saved);
            var now = DateTime.UtcNow;

            if (!refresh && _list is not null && SameHub(_list, baseUrl) && now - _listAt < ListTtl)
                return Respond(baseUrl, _list, query, fromCache: true, offline: false, error: null);

            if (!refresh && _list is null) LoadDiskCache();

            try
            {
                var url = baseUrl.TrimEnd('/') + "/api/themes";
                using var resp = await GetAsync(url, TimeSpan.FromSeconds(15), ct).ConfigureAwait(false);
                if (!resp.IsSuccessStatusCode)
                    throw new InvalidOperationException(L10n.T("테마 허브가 HTTP {0}로 응답했습니다", (int)resp.StatusCode));
                var bytes = await ReadCappedAsync(resp, MaxListBytes, ct).ConfigureAwait(false);
                var payload = ParsePayload(bytes);
                _list = new JsonObject { ["hubUrl"] = baseUrl, ["fetchedAt"] = now.ToString("O", CultureInfo.InvariantCulture), ["payload"] = payload };
                _listAt = now;
                SaveDiskCache();
                return Respond(baseUrl, _list, query, fromCache: false, offline: false, error: null);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or InvalidOperationException or FormatException or IOException or ArgumentException)
            {
                // Offline, DNS failure, timeout, a stray HTML error page … fall back to whatever we already know.
                if (_list is null) LoadDiskCache();
                var cached = _list is not null && SameHub(_list, baseUrl);
                return Respond(baseUrl, cached ? _list : null, query, fromCache: cached, offline: true,
                    error: Describe(ex));
            }
        }
        finally { _gate.Release(); }
    }

    private static bool SameHub(JsonObject list, string baseUrl) =>
        string.Equals(list["hubUrl"]?.ToString(), baseUrl, StringComparison.OrdinalIgnoreCase);

    private static JsonObject Respond(string baseUrl, JsonObject? list, string? query, bool fromCache, bool offline, string? error)
    {
        var items = new JsonArray();
        if (list?["payload"] is { } payload)
            foreach (var raw in Items(payload))
                if (Normalize(raw, baseUrl) is { } e) items.Add(e.DeepClone()); // JsonNode cannot sit in two parents

        var total = items.Count;
        var shown = new JsonArray();
        foreach (var node in items)
        {
            if (node is not JsonObject e) continue;
            if (query is { Length: > 0 } q && !Matches(e, q)) continue;
            shown.Add(e.DeepClone());   // JsonNode cannot sit in two parents
        }

        var official = 0;
        foreach (var node in shown) if (node?["source"]?.ToString() == "official") official++;

        return new JsonObject
        {
            ["ok"] = error is null,
            ["hubUrl"] = baseUrl,
            ["fetchedAt"] = list?["fetchedAt"]?.ToString(),
            ["fromCache"] = fromCache,
            ["offline"] = offline,
            ["error"] = error,
            ["total"] = total,
            ["shown"] = shown.Count,
            ["official"] = official,
            ["community"] = shown.Count - official,
            ["themes"] = shown,
        };
    }

    private static bool Matches(JsonObject e, string query)
    {
        foreach (var q in query.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            var hit = Contains(e["name"], q) || Contains(e["author"], q) || Contains(e["id"], q) || Contains(e["description"], q) ||
                      (e["tags"] is JsonArray tags && tags.Any(t => Contains(t, q)));
            if (!hit) return false;
        }
        return true;

        static bool Contains(JsonNode? n, string q) => n?.ToString().Contains(q, StringComparison.OrdinalIgnoreCase) == true;
    }

    /// <summary>Accepts <c>[…]</c>, <c>{themes:[…]}</c>, <c>{items:[…]}</c>, <c>{data:[…]}</c> or <c>{data:{themes:[…]}}</c>.</summary>
    private static JsonNode ParsePayload(byte[] bytes)
    {
        JsonNode? node;
        try
        {
            node = JsonNode.Parse(bytes, documentOptions: new System.Text.Json.JsonDocumentOptions { AllowTrailingCommas = true });
        }
        catch (System.Text.Json.JsonException) { throw new FormatException(L10n.T("테마 허브 응답이 JSON이 아닙니다")); }
        if (node is null) throw new FormatException(L10n.T("테마 허브 응답이 비어 있습니다"));
        return node;
    }

    private static IEnumerable<JsonNode?> Items(JsonNode payload) => payload switch
    {
        JsonArray a => a,
        JsonObject o when o["themes"] is JsonArray t => t,
        JsonObject o when o["items"] is JsonArray i => i,
        JsonObject o when o["data"] is JsonArray d => d,
        JsonObject o when o["data"] is JsonObject dd && dd["themes"] is JsonArray t => t,
        _ => [],
    };

    /// <summary>One hub item → the flat shape the Studio renders. Unknown/extra fields are ignored, never fatal.</summary>
    private static JsonObject? Normalize(JsonNode? item, string baseUrl)
    {
        if (item is not JsonObject o) return null;
        string S(string key) => o[key]?.ToString() ?? "";
        var id = S("id");
        if (id.Length == 0) id = S("themeId");
        if (id.Length == 0) return null;
        var name = S("name");
        if (name.Length == 0) name = id;

        var theme = o["theme"] as JsonObject ?? o["def"] as JsonObject ?? o["definition"] as JsonObject;
        if (theme is null && o["tokens"] is JsonObject)
        {
            theme = new JsonObject { ["themeId"] = id, ["name"] = name };
            foreach (var part in new[] { "tokens", "motion", "fx", "tile" })
                if (o[part] is JsonObject p) theme[part] = p.DeepClone();
            if (o["formatVersion"] is JsonValue fv) theme["formatVersion"] = fv.DeepClone();
        }

        var source = S("source").ToLowerInvariant();
        if (source is "" or "builtin") source = "official";
        if (source is not ("official" or "community")) source = "community";

        var tags = new JsonArray();
        if (o["tags"] is JsonArray ta) foreach (var t in ta) if (t?.ToString() is { Length: > 0 } s) tags.Add(s);

        var effect = S("effect");
        if (effect.Length == 0 && theme?["fx"]?["background"]?.ToString() is { Length: > 0 } bg) effect = bg;
        if (effect.Length == 0) effect = "none";

        return new JsonObject
        {
            ["id"] = id,
            ["name"] = name,
            ["author"] = S("author") is { Length: > 0 } au ? au : null,
            ["description"] = S("description") is { Length: > 0 } de ? de : null,
            ["license"] = S("license") is { Length: > 0 } li ? li : null,
            ["homepage"] = S("homepage") is { Length: > 0 } hp ? hp : null,
            ["source"] = source,
            ["tags"] = tags,
            ["effect"] = effect,
            ["downloads"] = o["downloads"]?.GetValue<int>() ?? 0,
            ["createdAt"] = S("createdAt") is { Length: > 0 } ca ? ca : null,
            ["packUrl"] = Url(o["downloadUrl"] ?? o["packUrl"] ?? o["traythemeUrl"]),
            ["jsonUrl"] = Url(o["jsonUrl"] ?? o["themeUrl"] ?? o["definitionUrl"]),
            ["previewUrl"] = Url(o["previewUrl"] ?? o["preview"] ?? o["image"]),
            ["sha256"] = S("sha256") is { Length: > 0 } sh ? sh : S("hash") is { Length: > 0 } h2 ? h2 : null,
           ["theme"] = theme?.DeepClone(), // the hub payload keeps its own copy
        };

        string? Url(JsonNode? n)
        {
            var s = n?.ToString();
            if (string.IsNullOrWhiteSpace(s)) return null;
            if (!s.Contains("://", StringComparison.Ordinal))
                s = baseUrl.TrimEnd('/') + "/" + s.TrimStart('/');
            return s;
        }
    }

    // ───────────────────────── install ─────────────────────────

    /// <summary>
    /// Downloads one hub theme and stores it: a <c>.traytheme</c> pack through <see cref="ThemePackage.Import"/>
    /// (assets verified), or a single ThemeDef JSON through the same validator the editor uses.
    /// The profile is untouched — the Studio adds what comes back to the draft and applies it.
    /// </summary>
    public async Task<JsonObject> InstallAsync(SettingsStore settings, AssetStore assets, string themeId, CancellationToken ct = default)
    {
        var list = await ListAsync(settings, refresh: false, query: null, ct).ConfigureAwait(false);
        JsonObject? entry = null;
        foreach (var n in (list["themes"] as JsonArray) ?? new JsonArray())
            if (n is JsonObject e && string.Equals(e["id"]?.ToString(), themeId, StringComparison.Ordinal)) { entry = e; break; }
        if (entry is null)
            throw new InvalidOperationException(L10n.T("테마 허브에서 '{0}' 테마를 찾을 수 없습니다", themeId));

        var hubUrl = list["hubUrl"]?.ToString() ?? DefaultUrl;
        var name = entry["name"]?.ToString() ?? themeId;
        var tmpDir = Path.Combine(Path.GetTempPath(), "traydeck-hub-" + Guid.NewGuid().ToString("N")[..12]);
        Directory.CreateDirectory(tmpDir);
        try
        {
            if (entry["packUrl"]?.ToString() is { Length: > 0 } packUrl)
            {
                var file = Path.Combine(tmpDir, "theme.traytheme");
                var sha = await DownloadAsync(packUrl, file, MaxPackBytes, ct).ConfigureAwait(false);
                if (entry["sha256"]?.ToString() is { Length: > 0 } want && !string.Equals(sha, want, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException(L10n.T("테마 파일 해시가 목록과 다릅니다 (손상되었거나 교체됨)"));
                var rep = ThemePackage.Import(file, assets);
                return Result(rep.Themes, rep.Meta, rep.Issues, rep.PreviewHash, rep.LicenseText, rep.AssetsImported, "pack", themeId, name, hubUrl);
            }

            ThemeDef? theme = null;
            var source = "inline";
            if (entry["jsonUrl"]?.ToString() is { Length: > 0 } jsonUrl)
            {
                using var resp = await GetAsync(jsonUrl, TimeSpan.FromSeconds(20), ct).ConfigureAwait(false);
                if (!resp.IsSuccessStatusCode) throw new InvalidOperationException(L10n.T("테마 파일을 받지 못했습니다 (HTTP {0})", (int)resp.StatusCode));
                var bytes = await ReadCappedAsync(resp, MaxThemeJsonBytes, ct).ConfigureAwait(false);
                theme = ParseTheme(bytes);
                source = "json";
            }
            else if (entry["theme"] is JsonObject inl)
            {
                theme = Json.Clone(inl.Deserialize<ThemeDef>(Json.Options)!);
            }

            if (theme is null) throw new InvalidOperationException(L10n.T("이 테마에는 내려받을 파일이 없습니다"));
            if (string.IsNullOrWhiteSpace(theme.ThemeId)) theme.ThemeId = themeId;

            var issues = new List<ValidationIssue>();
            ProfileValidator.ValidateTheme(theme, $"themes[{theme.ThemeId}]",
                (p, m) => issues.Add(new("error", p, m)), (p, m) => issues.Add(new("warning", p, m)));
            var errors = issues.Where(i => i.Severity == "error").ToList();
            if (errors.Count > 0)
                throw new InvalidDataException(L10n.T("테마 검증 실패:\n{0}", string.Join("\n", errors.Take(10).Select(i => "• " + i.Path + ": " + i.Message))));

            var meta = new ThemePackMeta(entry["name"]?.ToString() ?? theme.Name, entry["author"]?.ToString(),
                entry["description"]?.ToString(), entry["license"]?.ToString(), entry["homepage"]?.ToString());
            return Result([theme], meta, issues, null, null, 0, source, themeId, name, hubUrl);
        }
        finally { try { Directory.Delete(tmpDir, true); } catch { } }
    }

    private static JsonObject Result(List<ThemeDef> themes, ThemePackMeta meta, List<ValidationIssue> issues, string? previewHash,
        string? license, int assetsImported, string via, string id, string name, string hubUrl) =>
        new()
        {
            ["ok"] = true,
            ["via"] = via,
            ["themeId"] = id,
            ["name"] = name,
            ["hubUrl"] = hubUrl,
            ["themes"] = System.Text.Json.JsonSerializer.SerializeToNode(themes, Json.Options),
            ["meta"] = System.Text.Json.JsonSerializer.SerializeToNode(meta, Json.Options),
            ["issues"] = System.Text.Json.JsonSerializer.SerializeToNode(issues, Json.Options),
            ["assetsImported"] = assetsImported,
            ["previewHash"] = previewHash,
            ["license"] = license,
        };

    private static ThemeDef ParseTheme(byte[] bytes)
    {
        JsonNode? node;
        try { node = JsonNode.Parse(bytes); }
        catch (System.Text.Json.JsonException) { throw new FormatException(L10n.T("테마 JSON 형식 오류")); }
        if (node is JsonObject o && o["theme"] is JsonObject inner) node = inner;         // {theme:{…}} wrapper
        if (node is JsonObject w && w["themes"] is JsonArray arr && arr.FirstOrDefault() is JsonObject first) node = first;
        return node is JsonObject obj && obj.Deserialize<ThemeDef>(Json.Options) is { } t
            ? t
            : throw new FormatException(L10n.T("테마 JSON 형식 오류"));
    }

    // ───────────────────────── http helpers ─────────────────────────

    /// <summary>GET with a timeout and hand-rolled, https-preserving redirects (at most 4 hops).</summary>
    private static async Task<HttpResponseMessage> GetAsync(string url, TimeSpan timeout, CancellationToken ct)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var current) || !Allowed(current))
            throw new InvalidOperationException(L10n.T("테마 허브는 https 주소만 사용할 수 있습니다 (개발용 localhost 예외)"));
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(timeout);
        for (var hop = 0; hop < 4; hop++)
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, current);
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/zip", 0.9));
            var resp = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cts.Token).ConfigureAwait(false);
            if ((int)resp.StatusCode is 301 or 302 or 303 or 307 or 308 && resp.Headers.Location is { } loc)
            {
                var next = loc.IsAbsoluteUri ? loc : new Uri(current, loc);
                resp.Dispose();
                if (!Allowed(next)) throw new InvalidOperationException(L10n.T("테마 허브는 https 주소만 사용할 수 있습니다 (개발용 localhost 예외)"));
                current = next;
                continue;
            }
            return resp;
        }
        throw new InvalidOperationException(L10n.T("테마 허브가 너무 많이 리다이렉트합니다"));
    }

    private static async Task<byte[]> ReadCappedAsync(HttpResponseMessage resp, long max, CancellationToken ct)
    {
        if (resp.Content.Headers.ContentLength is { } len && len > max)
            throw new InvalidOperationException(L10n.T("테마 허브 응답이 너무 큽니다 (상한 {0})", Fmt(max)));
        await using var s = await resp.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
        using var ms = new MemoryStream();
        var buf = new byte[81920];
        long n = 0;
        int r;
        while ((r = await s.ReadAsync(buf, ct).ConfigureAwait(false)) > 0)
        {
            n += r;
            if (n > max) throw new InvalidOperationException(L10n.T("테마 허브 응답이 너무 큽니다 (상한 {0})", Fmt(max)));
            ms.Write(buf, 0, r);
        }
        return ms.ToArray();
    }

    /// <summary>Streams a file to disk (size-capped) and returns its SHA-256 hex.</summary>
    private static async Task<string> DownloadAsync(string url, string path, long max, CancellationToken ct)
    {
        using var resp = await GetAsync(url, TimeSpan.FromMinutes(2), ct).ConfigureAwait(false);
        if (!resp.IsSuccessStatusCode)
            throw new InvalidOperationException(L10n.T("테마 파일을 받지 못했습니다 (HTTP {0})", (int)resp.StatusCode));
        if (resp.Content.Headers.ContentLength is { } len && len > max)
            throw new InvalidOperationException(L10n.T("테마 파일이 너무 큽니다 (상한 {0})", Fmt(max)));
        await using var src = await resp.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
        await using (var dst = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None, 81920, true))
        {
            var buf = new byte[81920];
            long n = 0;
            int r;
            while ((r = await src.ReadAsync(buf, ct).ConfigureAwait(false)) > 0)
            {
                n += r;
                if (n > max) throw new InvalidOperationException(L10n.T("테마 파일이 너무 큽니다 (상한 {0})", Fmt(max)));
                await dst.WriteAsync(buf.AsMemory(0, r), ct).ConfigureAwait(false);
            }
        }
        return Hashing.Sha256File(path);
    }

    private static string Fmt(long bytes) =>
        bytes >= (1 << 20) ? (bytes / (double)(1 << 20)).ToString("0.#", CultureInfo.InvariantCulture) + " MiB"
        : (bytes / 1024).ToString("0", CultureInfo.InvariantCulture) + " KiB";

    private static string Describe(Exception ex) => ex switch
    {
        TaskCanceledException => L10n.T("테마 허브 응답이 없습니다 (시간 초과)"),
        HttpRequestException h => L10n.T("테마 허브에 연결하지 못했습니다: {0}", h.InnerException?.Message ?? h.Message),
        _ => ex.Message,
    };

    // ───────────────────────── disk cache ─────────────────────────

    private void LoadDiskCache()
    {
        try
        {
            if (!File.Exists(_cachePath)) return;
            if (JsonNode.Parse(File.ReadAllBytes(_cachePath)) is not JsonObject o) return;
            if (o["payload"] is null) return;
            _list = o;
            _listAt = DateTime.TryParse(o["fetchedAt"]?.ToString(), CultureInfo.InvariantCulture,
                DateTimeStyles.RoundtripKind, out var at) ? at.ToUniversalTime() : DateTime.MinValue;
        }
        catch { _list = null; }
    }

    private void SaveDiskCache()
    {
        try
        {
            if (_list is null) return;
            Directory.CreateDirectory(Path.GetDirectoryName(_cachePath)!);
            var tmp = _cachePath + ".tmp";
            File.WriteAllBytes(tmp, System.Text.Encoding.UTF8.GetBytes(_list.ToJsonString()));
            File.Move(tmp, _cachePath, true);
        }
        catch { /* a cache that cannot be written must never break the feature */ }
    }
}
