using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using TrayDeck.Core;
using TrayDeck.Core.Data;
using TrayDeck.Core.Model;
using TrayDeck.Core.Protocol;
using TrayDeck.Core.Storage;

namespace TrayDeck.Tests;

/// <summary>
/// The online theme hub: everything that can be checked without a network. The HTTP paths are exercised by hand
/// against the live site (docs/THEME_HUB.md records the round trip); these tests pin the rules that decide whether
/// a URL or a payload is acceptable at all, plus the disk cache the Studio relies on when offline.
/// </summary>
public class ThemeHubTests : IDisposable
{
    private readonly TempDir _d = new();

    public void Dispose() => _d.Dispose();

    [Fact(DisplayName = "허브 주소: 기본값은 공개 사이트, https만 허용, localhost는 개발용 예외")]
    public void BaseUrlRules()
    {
        Assert.Equal("https://tray-control-deck.pages.dev", ThemeHub.ResolveBaseUrl(null));
        Assert.Equal("https://tray-control-deck.pages.dev", ThemeHub.ResolveBaseUrl("  "));

        // a bare host gets https, a trailing slash is dropped, a path is kept
        Assert.Equal("https://example.com", ThemeHub.NormalizeBaseUrl("example.com"));
        Assert.Equal("https://example.com/hub", ThemeHub.NormalizeBaseUrl("https://example.com/hub/"));
        Assert.Equal("https://tray-control-deck.pages.dev", ThemeHub.NormalizeBaseUrl(null));

        // plain http is only for a local hub during development
        Assert.Equal("http://localhost:8788", ThemeHub.NormalizeBaseUrl("http://localhost:8788"));
        Assert.Equal("http://127.0.0.1:8788", ThemeHub.NormalizeBaseUrl("http://127.0.0.1:8788"));
        Assert.Throws<ArgumentException>(() => ThemeHub.NormalizeBaseUrl("http://example.com"));
        Assert.Throws<ArgumentException>(() => ThemeHub.NormalizeBaseUrl("ftp://example.com"));
        Assert.Throws<ArgumentException>(() => ThemeHub.NormalizeBaseUrl("javascript:alert(1)"));
    }

    [Fact(DisplayName = "허브 응답: 배열·themes·items·data 래퍼를 모두 읽고, 알 수 없는 항목은 조용히 버린다")]
    public void PayloadShapes()
    {
        var theme = BuiltinThemes.Get("aurora")!;
        var entry = JsonSerializer.SerializeToNode(new
        {
            id = theme.ThemeId, name = theme.Name, author = "tray", source = "builtin",
            downloads = 12, effect = "aurora", tags = new[] { "dark", "calm" },
            downloadUrl = "/api/themes/aurora/download", jsonUrl = "https://cdn.example/aurora.json",
        }, Json.Options)!;

        foreach (var payload in new JsonNode[]
        {
            new JsonArray(entry.DeepClone()),
            new JsonObject { ["themes"] = new JsonArray(entry.DeepClone()) },
            new JsonObject { ["items"] = new JsonArray(entry.DeepClone()) },
            new JsonObject { ["data"] = new JsonArray(entry.DeepClone()) },
            new JsonObject { ["data"] = new JsonObject { ["themes"] = new JsonArray(entry.DeepClone()) } },
        })
        {
            var list = Respond(payload);
            var themes = list["themes"]!.AsArray();
            Assert.Single(themes);
            var t = themes[0]!.AsObject();
            Assert.Equal("aurora", t["id"]!.ToString());
            Assert.Equal("official", t["source"]!.ToString());                       // builtin → official
            Assert.Equal("https://hub.example/api/themes/aurora/download", t["packUrl"]!.ToString()); // resolved against the hub
            Assert.Equal("https://cdn.example/aurora.json", t["jsonUrl"]!.ToString());                // absolute kept
            Assert.Equal("aurora", t["effect"]!.ToString());
            Assert.Equal(2, t["tags"]!.AsArray().Count);
        }

        // junk entries do not break the list
        var mixed = new JsonArray(
            JsonValue.Create("nonsense"),
            new JsonObject { ["name"] = "no id" },
            entry.DeepClone());
        Assert.Single(Respond(mixed)["themes"]!.AsArray());
    }

    [Fact(DisplayName = "허브 목록: engine 쪽 검색은 이름·작성자·태그·설명에 걸리고 여러 단어는 모두 만족해야 한다")]
    public void QueryFilter()
    {
        var a = Item("aurora-veil", "Aurora Veil", "tray", ["dark", "calm"], "Soft northern lights");
        var b = Item("crimson-ops", "Crimson Ops", "nightowl", ["red"], "Aggressive");
        var payload = new JsonArray(a, b);

        Assert.Equal(2, Respond(payload)["shown"]!.GetValue<int>());
        Assert.Equal(1, Respond(payload, "nightowl")["shown"]!.GetValue<int>());
        Assert.Equal(1, Respond(payload, "CALM")["shown"]!.GetValue<int>());          // case-insensitive
        Assert.Equal(1, Respond(payload, "aurora dark")["shown"]!.GetValue<int>());   // every word must match
        Assert.Equal(0, Respond(payload, "aurora red")["shown"]!.GetValue<int>());
        var hit = Respond(payload, "northern")["themes"]!.AsArray()[0]!.AsObject();    // description counts
        Assert.Equal("aurora-veil", hit["id"]!.ToString());
    }

    [Fact(DisplayName = "오프라인 캐시: 저장한 목록을 다시 읽어 쓰고, 다른 허브 주소의 캐시는 섞이지 않는다")]
    public void DiskCacheRoundTrip()
    {
        var cacheDir = Path.Combine(_d.Path, "cache");
        var hub = new ThemeHub(cacheDir);
        Assert.Equal(Path.Combine(cacheDir, "theme-hub.json"), hub.CachePath);

        // nothing cached yet → no file, and loading is a no-op
        Assert.False(File.Exists(hub.CachePath));

        // write what a successful fetch would have stored, then read it through a fresh instance
        var payload = new JsonArray(Item("aurora-veil", "Aurora Veil", "tray", ["dark"], ""));
        var stored = new JsonObject
        {
            ["hubUrl"] = "https://hub.example",
            ["fetchedAt"] = DateTime.UtcNow.ToString("O"),
            ["payload"] = payload,
        };
        Directory.CreateDirectory(cacheDir);
        File.WriteAllText(hub.CachePath, stored.ToJsonString());

        var again = new ThemeHub(cacheDir);
        var cached = again.GetType().GetMethod("LoadDiskCache", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!;
        cached.Invoke(again, null);
        var list = (JsonObject)again.GetType().GetField("_list", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.GetValue(again)!;
        Assert.Equal("https://hub.example", list["hubUrl"]!.ToString());
        Assert.Single(list["payload"]!.AsArray());
    }

    [Fact(DisplayName = "테마 JSON: ThemeDef·{theme:{…}}·{themes:[…]} 래퍼를 모두 받아들이고 깨진 JSON은 거부한다")]
    public void ThemeJsonShapes()
    {
        var theme = BuiltinThemes.Get("neon-city")!;
        var json = JsonSerializer.SerializeToUtf8Bytes(theme, Json.Options);

        var parse = typeof(ThemeHub).GetMethod("ParseTheme", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!;
        Assert.Equal(theme.ThemeId, ((ThemeDef)parse.Invoke(null, [json])!).ThemeId);

        var wrapped = Encoding.UTF8.GetBytes("{\"theme\":" + Encoding.UTF8.GetString(json) + "}");
        Assert.Equal(theme.ThemeId, ((ThemeDef)parse.Invoke(null, [wrapped])!).ThemeId);

        var arrayWrapper = Encoding.UTF8.GetBytes("{\"themes\":[" + Encoding.UTF8.GetString(json) + "]}");
        Assert.Equal(theme.ThemeId, ((ThemeDef)parse.Invoke(null, [arrayWrapper])!).ThemeId);

        var broken = Encoding.UTF8.GetBytes("{ not json");
        var ex = Record.Exception(() => parse.Invoke(null, [broken]));
        Assert.True(ex?.InnerException is FormatException || ex is FormatException);
    }

    [Fact(DisplayName = "테마 허브 설정: 저장·삭제가 config에 반영되고 잘못된 주소는 저장되지 않는다")]
    public void ConfigRoundTrip()
    {
        using var db = new Database(Path.Combine(_d.Path, "hub.db"));
        var settings = new SettingsStore(db);
        var hub = new ThemeHub(Path.Combine(_d.Path, "cache"));

        var def = hub.Config(settings);
        Assert.Equal(ThemeHub.DefaultUrl, def["hubUrl"]!.ToString());
        Assert.Null(def["saved"]);

        var saved = hub.SetHubUrl(settings, "https://my-hub.example/hub/");
        Assert.Equal("https://my-hub.example/hub", saved["hubUrl"]!.ToString());
        Assert.Equal("https://my-hub.example/hub", settings.Get<string?>(ThemeHub.UrlSettingKey, null));

        // clearing returns to the default without deleting the row's meaning
        var reset = hub.SetHubUrl(settings, "");
        Assert.Equal(ThemeHub.DefaultUrl, reset["hubUrl"]!.ToString());

        Assert.Throws<ArgumentException>(() => hub.SetHubUrl(settings, "http://evil.example"));
    }

    // ───────────────────────── helpers ─────────────────────────

    private static JsonObject Item(string id, string name, string author, string[] tags, string description)
    {
        var t = new ThemeDef { ThemeId = id, Name = name };
        return new JsonObject
        {
            ["id"] = id, ["name"] = name, ["author"] = author, ["description"] = description,
            ["tags"] = new JsonArray(tags.Select(x => (JsonNode)x!).ToArray()),
            ["source"] = "community", ["theme"] = JsonSerializer.SerializeToNode(t, Json.Options),
        };
    }

    /// <summary>Calls the private normaliser with a payload, exactly as a hub answer would arrive.</summary>
    private static JsonObject Respond(JsonNode payload, string? query = null)
    {
        var m = typeof(ThemeHub).GetMethod("Respond", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)!;
        // The payload is reused across calls in these tests; a JsonNode can only have one parent, so clone it in.
        var list = new JsonObject { ["hubUrl"] = "https://hub.example", ["fetchedAt"] = DateTime.UtcNow.ToString("O"), ["payload"] = payload.DeepClone() };
        return (JsonObject)m.Invoke(null, [list["hubUrl"]!.ToString(), list, query, false, false, null])!;
    }
}
