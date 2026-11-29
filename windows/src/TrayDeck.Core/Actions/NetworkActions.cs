using System.Buffers.Binary;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json.Nodes;
using TrayDeck.Core.Model;
using TrayDeck.Core.Platform;
using TrayDeck.Core.Protocol;

namespace TrayDeck.Core.Actions;

/// <summary>
/// Universal integration actions (v1.5.0): HTTP, WebSocket, OSC/UDP and Home Assistant. They let a deck button reach
/// anything that speaks a common protocol — webhooks, REST APIs, lighting and audio consoles, a smart-home hub — without
/// a bespoke plugin. Arguments are validated (scheme, size, timeout), responses are bounded, and every failure is
/// reported with the real status instead of a guessed success.
/// </summary>
public static class NetworkActions
{
    private static readonly HttpClient Http = new(new SocketsHttpHandler { AllowAutoRedirect = false, ConnectTimeout = TimeSpan.FromSeconds(8) })
    { Timeout = TimeSpan.FromSeconds(30) };

    private const int MaxBody = 64 * 1024;

    private static bool AllowedUrl(string url, bool websocket)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var u)) return false;
        return websocket ? u.Scheme is "ws" or "wss" : u.Scheme is "http" or "https";
    }

    private static JsonObject Headers(ActionDef a)
    {
        var h = new JsonObject();
        if (a.Args["headers"] is JsonObject o)
            foreach (var (k, v) in o)
                if (k.Length is > 0 and < 128 && v?.ToString() is { Length: > 0 and < 4096 } s) h[k] = s;
        return h;
    }

    public static async Task<ActionOutcome> HttpAsync(ActionDef a, IDeckHostServices host, CancellationToken ct)
    {
        var url = a.Args["url"]?.ToString() ?? "";
        if (!AllowedUrl(url, false)) return ActionOutcome.Fail(ErrorCodes.PermissionRequired, "http/https 주소만 허용됩니다");
        var method = (a.Args["method"]?.ToString() ?? "GET").ToUpperInvariant();
        if (method is not ("GET" or "POST" or "PUT" or "PATCH" or "DELETE" or "HEAD"))
            return ActionOutcome.Fail(ErrorCodes.InvalidMessage, "지원하지 않는 메서드: " + method);
        using var req = new HttpRequestMessage(new HttpMethod(method), url);
        var body = a.Args["body"]?.ToString();
        if (a.Args["json"] is JsonNode j) body = j.ToJsonString();
        if (body is { Length: > 0 })
        {
            if (body.Length > MaxBody) return ActionOutcome.Fail(ErrorCodes.PayloadTooLarge);
            req.Content = new StringContent(body, Encoding.UTF8, a.Args["json"] is not null ? "application/json" : (a.Args["contentType"]?.ToString() ?? "text/plain"));
        }
        foreach (var (k, v) in Headers(a)) req.Headers.TryAddWithoutValidation(k, v.ToString());
        int timeout = Math.Clamp(a.Args["timeoutSec"]?.GetValue<int>() ?? 10, 1, 120);
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(TimeSpan.FromSeconds(timeout));
        try
        {
            using var resp = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cts.Token);
            var text = await ReadBounded(resp, cts.Token);
            var expected = a.Args["expectStatus"]?.GetValue<int>();
            var ok = expected is { } s ? (int)resp.StatusCode == s : resp.IsSuccessStatusCode;
            var data = new JsonObject { ["status"] = (int)resp.StatusCode, ["body"] = text.Length > 2000 ? text[..2000] : text, ["ok"] = ok };
            return ok ? ActionOutcome.Success($"{method} {(int)resp.StatusCode}", data)
                      : new ActionOutcome(OutcomeStatus.Failed, ErrorCodes.ActionFailed, $"{method} {(int)resp.StatusCode} {resp.ReasonPhrase}", data);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return ActionOutcome.Fail(ErrorCodes.ActionTimeout, "응답 시간 초과"); }
        catch (HttpRequestException ex) { return ActionOutcome.Fail(ErrorCodes.NetworkUnreachable, ex.Message); }
    }

    private static async Task<string> ReadBounded(HttpResponseMessage resp, CancellationToken ct)
    {
        await using var s = await resp.Content.ReadAsStreamAsync(ct);
        var buf = new byte[MaxBody];
        int read = 0, n;
        while (read < buf.Length && (n = await s.ReadAsync(buf.AsMemory(read, buf.Length - read), ct)) > 0) read += n;
        return Encoding.UTF8.GetString(buf, 0, read);
    }

    public static async Task<ActionOutcome> WebSocketAsync(ActionDef a, CancellationToken ct)
    {
        var url = a.Args["url"]?.ToString() ?? "";
        if (!AllowedUrl(url, true)) return ActionOutcome.Fail(ErrorCodes.PermissionRequired, "ws/wss 주소만 허용됩니다");
        var message = a.Args["message"]?.ToString() ?? "";
        if (message.Length > MaxBody) return ActionOutcome.Fail(ErrorCodes.PayloadTooLarge);
        int waitSec = Math.Clamp(a.Args["waitSec"]?.GetValue<int>() ?? 2, 0, 30);
        using var ws = new ClientWebSocket();
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(TimeSpan.FromSeconds(Math.Max(5, waitSec + 5)));
        try
        {
            await ws.ConnectAsync(new Uri(url), cts.Token);
            if (message.Length > 0) await ws.SendAsync(Encoding.UTF8.GetBytes(message), WebSocketMessageType.Text, true, cts.Token);
            string? reply = null;
            if (waitSec > 0)
            {
                var buf = new byte[MaxBody];
                using var rt = CancellationTokenSource.CreateLinkedTokenSource(cts.Token);
                rt.CancelAfter(TimeSpan.FromSeconds(waitSec));
                try
                {
                    var r = await ws.ReceiveAsync(buf, rt.Token);
                    if (r.MessageType == WebSocketMessageType.Text) reply = Encoding.UTF8.GetString(buf, 0, r.Count);
                }
                catch (OperationCanceledException) { /* no reply within waitSec is not a failure by itself */ }
            }
            try { await ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "done", CancellationToken.None); } catch { }
            return ActionOutcome.Success(reply is null ? "메시지를 보냈습니다" : "응답을 받았습니다", new JsonObject { ["reply"] = reply });
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return ActionOutcome.Fail(ErrorCodes.ActionTimeout, "WebSocket 시간 초과"); }
        catch (Exception ex) { return ActionOutcome.Fail(ErrorCodes.NetworkUnreachable, ex.Message); }
    }

    /// <summary>OSC 1.0 message over UDP: address + type tags + big-endian arguments.</summary>
    public static async Task<ActionOutcome> OscAsync(ActionDef a, CancellationToken ct)
    {
        var host = a.Args["host"]?.ToString() ?? "127.0.0.1";
        var port = a.Args["port"]?.GetValue<int>() ?? 9000;
        var address = a.Args["address"]?.ToString() ?? "/tray";
        if (!address.StartsWith('/')) return ActionOutcome.Fail(ErrorCodes.InvalidMessage, "OSC 주소는 /로 시작해야 합니다");
        if (port is < 1 or > 65535) return ActionOutcome.Fail(ErrorCodes.InvalidMessage, "포트 범위 오류");
        var values = a.Args["args"] as JsonArray ?? [];
        var tags = new StringBuilder(",");
        using var ms = new MemoryStream();
        WriteOscString(ms, address);
        var argBuf = new MemoryStream();
        foreach (var v in values)
        {
            switch (v)
            {
                case JsonValue jv when jv.TryGetValue<bool>(out var b):
                    tags.Append(b ? 'T' : 'F'); break;
                case JsonValue jv when jv.TryGetValue<long>(out var l):
                    tags.Append('i'); var ib = new byte[4]; BinaryPrimitives.WriteInt32BigEndian(ib, (int)l); argBuf.Write(ib); break;
                case JsonValue jv when jv.TryGetValue<double>(out var d):
                    tags.Append('f'); var fb = new byte[4]; BinaryPrimitives.WriteSingleBigEndian(fb, (float)d); argBuf.Write(fb); break;
                default:
                    tags.Append('s'); WriteOscString(argBuf, v?.ToString() ?? ""); break;
            }
        }
        WriteOscString(ms, tags.ToString());
        ms.Write(argBuf.ToArray());
        return await UdpSendAsync(host, port, ms.ToArray(), ct);
    }

    private static void WriteOscString(Stream s, string value)
    {
        var b = Encoding.UTF8.GetBytes(value);
        s.Write(b);
        var pad = 4 - (b.Length % 4);
        s.Write(new byte[pad]);
    }

    public static async Task<ActionOutcome> UdpAsync(ActionDef a, CancellationToken ct)
    {
        var host = a.Args["host"]?.ToString() ?? "127.0.0.1";
        var port = a.Args["port"]?.GetValue<int>() ?? 9000;
        if (port is < 1 or > 65535) return ActionOutcome.Fail(ErrorCodes.InvalidMessage, "포트 범위 오류");
        byte[] payload;
        if (a.Args["hex"]?.ToString() is { Length: > 0 } hex)
        {
            var clean = hex.Replace(" ", "").Replace("-", "");
            if (clean.Length % 2 != 0 || clean.Any(c => !Uri.IsHexDigit(c))) return ActionOutcome.Fail(ErrorCodes.InvalidMessage, "hex 형식 오류");
            payload = Convert.FromHexString(clean);
        }
        else payload = Encoding.UTF8.GetBytes(a.Args["text"]?.ToString() ?? "");
        if (payload.Length > MaxBody) return ActionOutcome.Fail(ErrorCodes.PayloadTooLarge);
        try
        {
            using var udp = new UdpClient();
            await udp.SendAsync(payload.AsMemory(), host, port, ct);
            return ActionOutcome.Success($"{payload.Length} 바이트 전송", new JsonObject { ["bytes"] = payload.Length, ["host"] = host, ["port"] = port });
        }
        catch (Exception ex) { return ActionOutcome.Fail(ErrorCodes.NetworkUnreachable, ex.Message); }
    }

    private static async Task<ActionOutcome> UdpSendAsync(string host, int port, byte[] payload, CancellationToken ct)
    {
        try
        {
            using var udp = new UdpClient();
            await udp.SendAsync(payload.AsMemory(), host, port, ct);
            return ActionOutcome.Success($"{payload.Length} 바이트 전송", new JsonObject { ["bytes"] = payload.Length, ["host"] = host, ["port"] = port });
        }
        catch (Exception ex) { return ActionOutcome.Fail(ErrorCodes.NetworkUnreachable, ex.Message); }
    }

    /// <summary>
    /// Home Assistant service call: POST /api/services/{domain}/{service} with a long-lived token.
    /// The token is read from an engine setting (never stored in the exported profile) when "tokenSetting" is used.
    /// </summary>
    public static async Task<ActionOutcome> HomeAssistantAsync(ActionDef a, IDeckHostServices host, CancellationToken ct)
    {
        var baseUrl = (a.Args["baseUrl"]?.ToString() ?? "").TrimEnd('/');
        if (!AllowedUrl(baseUrl, false)) return ActionOutcome.Fail(ErrorCodes.PermissionRequired, "http/https 주소만 허용됩니다");
        var domain = a.Args["domain"]?.ToString();
        var service = a.Args["service"]?.ToString();
        if (string.IsNullOrWhiteSpace(domain) || string.IsNullOrWhiteSpace(service)) return ActionOutcome.Fail(ErrorCodes.TargetNotFound, "domain과 service가 필요합니다");
        var token = a.Args["token"]?.ToString();
        if (string.IsNullOrEmpty(token) && a.Args["tokenSetting"]?.ToString() is { Length: > 0 } key) token = host.Setting(key);
        if (string.IsNullOrEmpty(token)) return ActionOutcome.Fail(ErrorCodes.PermissionRequired, "Home Assistant 토큰이 없습니다 (Studio › 설정)");
        var body = new JsonObject();
        if (a.Args["entityId"]?.ToString() is { Length: > 0 } ent) body["entity_id"] = ent;
        if (a.Args["data"] is JsonObject extra) foreach (var (k, v) in extra) body[k] = v?.DeepClone();
        using var req = new HttpRequestMessage(HttpMethod.Post, $"{baseUrl}/api/services/{domain}/{service}")
        { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
        req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(TimeSpan.FromSeconds(10));
        try
        {
            using var resp = await Http.SendAsync(req, cts.Token);
            var text = await ReadBounded(resp, cts.Token);
            return resp.IsSuccessStatusCode
                ? ActionOutcome.Success($"{domain}.{service}", new JsonObject { ["status"] = (int)resp.StatusCode, ["body"] = text.Length > 1200 ? text[..1200] : text })
                : new ActionOutcome(OutcomeStatus.Failed, resp.StatusCode == HttpStatusCode.Unauthorized ? ErrorCodes.PermissionRequired : ErrorCodes.ActionFailed,
                    $"Home Assistant {(int)resp.StatusCode} {resp.ReasonPhrase}", new JsonObject { ["body"] = text.Length > 600 ? text[..600] : text });
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested) { return ActionOutcome.Fail(ErrorCodes.ActionTimeout, "Home Assistant 응답 시간 초과"); }
        catch (HttpRequestException ex) { return ActionOutcome.Fail(ErrorCodes.NetworkUnreachable, ex.Message); }
    }

    /// <summary>Studio "test" for a Home Assistant URL/token without changing anything.</summary>
    public static async Task<ActionOutcome> HomeAssistantPingAsync(string baseUrl, string? token, CancellationToken ct)
    {
        if (!AllowedUrl(baseUrl, false)) return ActionOutcome.Fail(ErrorCodes.PermissionRequired, "http/https 주소만 허용됩니다");
        using var req = new HttpRequestMessage(HttpMethod.Get, baseUrl.TrimEnd('/') + "/api/");
        if (!string.IsNullOrEmpty(token)) req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + token);
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(TimeSpan.FromSeconds(8));
        try
        {
            using var resp = await Http.SendAsync(req, cts.Token);
            return resp.IsSuccessStatusCode ? ActionOutcome.Success("Home Assistant가 응답했습니다", new JsonObject { ["status"] = (int)resp.StatusCode })
                : new ActionOutcome(OutcomeStatus.Failed, ErrorCodes.ActionFailed, $"HTTP {(int)resp.StatusCode}", new JsonObject { ["status"] = (int)resp.StatusCode });
        }
        catch (Exception ex) { return ActionOutcome.Fail(ErrorCodes.NetworkUnreachable, ex.Message); }
    }
}
