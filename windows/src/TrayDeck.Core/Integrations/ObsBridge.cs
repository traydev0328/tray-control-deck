using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using TrayDeck.Core.Actions;
using TrayDeck.Core.Platform;

namespace TrayDeck.Core.Integrations;

/// <summary>OBS state as last confirmed by obs-websocket, not as requested.</summary>
public sealed record ObsState(bool Connected, bool Streaming, bool Recording, bool MicMuted, string? Scene, string? MicInput,
    double? StreamSeconds, double? RecordSeconds, string? Error, DateTime UpdatedUtc)
{
    public static readonly ObsState Disabled = new(false, false, false, false, null, null, null, null, "disabled", DateTime.MinValue);
    public static readonly ObsState Disconnected = new(false, false, false, false, null, null, null, null, "not connected", DateTime.MinValue);
}

/// <summary>
/// Keeps one obs-websocket v5 connection open and asks OBS for its real state (stream, record, program scene, input mute).
/// Control requests share the same socket, so a scene change and the state that follows it come from one session.
/// The connection is only opened while OBS is enabled in Studio settings; every failure is reported, never guessed.
/// </summary>
public sealed class ObsBridge : IAsyncDisposable
{
    private readonly Func<ObsConfig> _config;
    private readonly Func<string?> _micInput;
    private readonly Action<string, string>? _log;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private ClientWebSocket? _ws;
    private int _id;
    private readonly CancellationTokenSource _cts = new();
    private Task? _poll;
    private volatile ObsState _state = ObsState.Disabled;
    private DateTime _lastAttempt = DateTime.MinValue;

    public ObsBridge(Func<ObsConfig> config, Func<string?> micInput, Action<string, string>? log = null)
    {
        _config = config; _micInput = micInput; _log = log;
    }

    public ObsState State => _state;

    public void Start()
    {
        if (_poll != null) return;
        _poll = Task.Run(PollLoopAsync);
    }

    private async Task PollLoopAsync()
    {
        while (!_cts.IsCancellationRequested)
        {
            var cfg = _config();
            if (!cfg.Enabled)
            {
                if (_state.Connected || _state != ObsState.Disabled) { _state = ObsState.Disabled; await CloseAsync(); }
                await Delay(3000);
                continue;
            }
            try
            {
                var stream = await RequestAsync("GetStreamStatus", null, _cts.Token);
                var rec = await RequestAsync("GetRecordStatus", null, _cts.Token);
                var scene = await RequestAsync("GetCurrentProgramScene", null, _cts.Token);
                var mic = _micInput();
                JsonObject? mute = mic is { Length: > 0 } ? await RequestAsync("GetInputMute", new JsonObject { ["inputName"] = mic }, _cts.Token) : null;
                if (stream is null || scene is null)
                {
                    _state = _state with { Connected = false, Error = "no response", UpdatedUtc = DateTime.UtcNow };
                }
                else
                {
                    _state = new ObsState(true,
                        stream["outputActive"]?.GetValue<bool>() == true,
                        rec?["outputActive"]?.GetValue<bool>() == true,
                        mute?["inputMuted"]?.GetValue<bool>() == true,
                        scene["sceneName"]?.ToString(), mic,
                        Seconds(stream), Seconds(rec), null, DateTime.UtcNow);
                }
            }
            catch (OperationCanceledException) when (_cts.IsCancellationRequested) { break; }
            catch (Exception ex)
            {
                _state = _state with { Connected = false, Error = ex.Message, UpdatedUtc = DateTime.UtcNow };
                await CloseAsync();
                _log?.Invoke("obs", ex.Message);
            }
            await Delay(2000);
        }
        await CloseAsync();
    }

    private static double? Seconds(JsonObject? o) => o?["outputDuration"]?.GetValue<double?>() is { } ms ? Math.Round(ms / 1000.0, 1) : null;

    private async Task Delay(int ms) { try { await Task.Delay(ms, _cts.Token).ConfigureAwait(false); } catch (OperationCanceledException) { } }

    // ── control ─────────────────────────────────────────────────────────────

    private OpResult Guard()
    {
        var cfg = _config();
        if (!cfg.Enabled) return OpResult.Unsupported("OBS integration is off (Studio › Settings › OBS WebSocket)");
        return new OpResult(true);
    }

    public async Task<OpResult> SetSceneAsync(string? scene, int step = 0)
    {
        var g = Guard(); if (!g.Ok) return g;
        string? name = scene;
        if (step != 0 || string.IsNullOrWhiteSpace(name))
        {
            var list = await RequestAsync("GetSceneList", null, _cts.Token);
            var names = (list?["scenes"] as JsonArray)?.Select(s => s?["sceneName"]?.ToString()).Where(s => !string.IsNullOrEmpty(s)).ToList() ?? [];
            if (names.Count == 0) return OpResult.Fail(Protocol.ErrorCodes.TargetNotFound, "OBS reported no scenes");
            if (step == 0) return OpResult.Fail(Protocol.ErrorCodes.TargetNotFound, "Scene name is empty");
            var current = _state.Scene;
            var idx = current is null ? -1 : names.IndexOf(current);
            var next = ((idx + step) % names.Count + names.Count) % names.Count;
            name = names[next];
        }
        var r = await RequestAsync("SetCurrentProgramScene", new JsonObject { ["sceneName"] = name }, _cts.Token);
        if (r is null) return OpResult.Fail(Protocol.ErrorCodes.NetworkUnreachable, "OBS WebSocket is not reachable");
        _state = _state with { Scene = name, Connected = true, UpdatedUtc = DateTime.UtcNow };
        return new OpResult(true, null, null, new JsonObject { ["scene"] = name });
    }

    public async Task<OpResult> RecordAsync(string mode)
    {
        var g = Guard(); if (!g.Ok) return g;
        var r = await RequestAsync(mode switch { "start" => "StartRecord", "stop" => "StopRecord", _ => "ToggleRecord" }, null, _cts.Token);
        if (r is null) return OpResult.Fail(Protocol.ErrorCodes.NetworkUnreachable, "OBS WebSocket is not reachable");
        var active = (await RequestAsync("GetRecordStatus", null, _cts.Token))?["outputActive"]?.GetValue<bool>();
        return new OpResult(true, null, null, new JsonObject { ["recording"] = active });
    }

    public async Task<OpResult> StreamAsync(string mode)
    {
        var g = Guard(); if (!g.Ok) return g;
        var r = await RequestAsync(mode switch { "start" => "StartStream", "stop" => "StopStream", _ => "ToggleStream" }, null, _cts.Token);
        if (r is null) return OpResult.Fail(Protocol.ErrorCodes.NetworkUnreachable, "OBS WebSocket is not reachable");
        var active = (await RequestAsync("GetStreamStatus", null, _cts.Token))?["outputActive"]?.GetValue<bool>();
        return new OpResult(true, null, null, new JsonObject { ["streaming"] = active });
    }

    public async Task<OpResult> MicMuteAsync(bool? mute)
    {
        var g = Guard(); if (!g.Ok) return g;
        var input = _micInput();
        if (string.IsNullOrWhiteSpace(input)) return OpResult.Fail(Protocol.ErrorCodes.ActionDisabled, "No OBS microphone input is configured (Studio › Settings)");
        var target = mute ?? !_state.MicMuted;
        var r = await RequestAsync("SetInputMute", new JsonObject { ["inputName"] = input, ["inputMuted"] = target }, _cts.Token);
        if (r is null) return OpResult.Fail(Protocol.ErrorCodes.NetworkUnreachable, "OBS WebSocket is not reachable");
        var now = (await RequestAsync("GetInputMute", new JsonObject { ["inputName"] = input }, _cts.Token))?["inputMuted"]?.GetValue<bool>();
        return new OpResult(true, null, null, new JsonObject { ["muted"] = now, ["input"] = input });
    }

    public async Task<OpResult> TestAsync()
    {
        var g = Guard(); if (!g.Ok) return g;
        var v = await RequestAsync("GetVersion", null, _cts.Token);
        if (v is null) return OpResult.Fail(Protocol.ErrorCodes.NetworkUnreachable, _state.Error ?? "OBS WebSocket is not reachable");
        await PollOnceAsync();
        return new OpResult(true, null, null, StateJson(v));
    }

    public async Task PollOnceAsync()
    {
        var stream = await RequestAsync("GetStreamStatus", null, _cts.Token);
        var rec = await RequestAsync("GetRecordStatus", null, _cts.Token);
        var scene = await RequestAsync("GetCurrentProgramScene", null, _cts.Token);
        var mic = _micInput();
        var mute = mic is { Length: > 0 } ? await RequestAsync("GetInputMute", new JsonObject { ["inputName"] = mic }, _cts.Token) : null;
        if (stream is null || scene is null) { _state = _state with { Connected = false, UpdatedUtc = DateTime.UtcNow }; return; }
        _state = new ObsState(true, stream["outputActive"]?.GetValue<bool>() == true, rec?["outputActive"]?.GetValue<bool>() == true,
            mute?["inputMuted"]?.GetValue<bool>() == true, scene["sceneName"]?.ToString(), mic, Seconds(stream), Seconds(rec), null, DateTime.UtcNow);
    }

    private static JsonObject StateJson(JsonObject? version) => new()
    {
        ["obsVersion"] = version?["obsVersion"]?.ToString(), ["obsWebSocketVersion"] = version?["obsWebSocketVersion"]?.ToString(),
    };

    // ── websocket plumbing ──────────────────────────────────────────────────

    private async Task<JsonObject?> RequestAsync(string requestType, JsonObject? data, CancellationToken ct)
    {
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            if (!await EnsureConnectedAsync(ct).ConfigureAwait(false)) return null;
            var id = "req" + (++_id).ToString();
            var payload = new JsonObject { ["op"] = 6, ["d"] = new JsonObject { ["requestType"] = requestType, ["requestId"] = id, ["requestData"] = data } };
            await SendAsync(payload, ct).ConfigureAwait(false);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(5));
            while (true)
            {
                var m = await ReceiveAsync(timeout.Token).ConfigureAwait(false);
                if (m is null) { await CloseAsync().ConfigureAwait(false); return null; }
                if (m["op"]?.GetValue<int>() != 7) continue; // events (op 5) are ignored; state is polled
                if (m["d"]?["requestId"]?.ToString() != id) continue;
                if (m["d"]?["requestStatus"]?["result"]?.GetValue<bool>() != true)
                {
                    var comment = m["d"]?["requestStatus"]?["comment"]?.ToString();
                    _log?.Invoke("obs", requestType + ": " + (comment ?? "rejected"));
                    return null;
                }
                return m["d"]?["responseData"] as JsonObject;
            }
        }
        catch (Exception ex)
        {
            _log?.Invoke("obs", ex.Message);
            await CloseAsync().ConfigureAwait(false);
            return null;
        }
        finally { _gate.Release(); }
    }

    private async Task<bool> EnsureConnectedAsync(CancellationToken ct)
    {
        if (_ws is { State: WebSocketState.Open }) return true;
        await CloseAsync().ConfigureAwait(false);
        var cfg = _config();
        if (!cfg.Enabled) return false;
        if (DateTime.UtcNow - _lastAttempt < TimeSpan.FromSeconds(1)) return false;
        _lastAttempt = DateTime.UtcNow;
        var ws = new ClientWebSocket();
        using var t = CancellationTokenSource.CreateLinkedTokenSource(ct);
        t.CancelAfter(TimeSpan.FromSeconds(4));
        try
        {
            await ws.ConnectAsync(new Uri($"ws://{cfg.Host}:{cfg.Port}"), t.Token).ConfigureAwait(false);
            var hello = await ReceiveAsync(ws, t.Token).ConfigureAwait(false) ?? throw new IOException("no hello");
            var identify = new JsonObject { ["op"] = 1, ["d"] = new JsonObject { ["rpcVersion"] = 1, ["eventSubscriptions"] = 0 } };
            if (hello["d"]?["authentication"] is JsonObject auth)
            {
                if (string.IsNullOrEmpty(cfg.Password)) { ws.Dispose(); _state = _state with { Error = "password required", UpdatedUtc = DateTime.UtcNow }; return false; }
                var secret = Convert.ToBase64String(SHA256.HashData(Encoding.UTF8.GetBytes(cfg.Password + auth["salt"])));
                var sign = Convert.ToBase64String(SHA256.HashData(Encoding.UTF8.GetBytes(secret + auth["challenge"])));
                ((JsonObject)identify["d"]!)["authentication"] = sign;
            }
            await SendAsync(ws, identify, t.Token).ConfigureAwait(false);
            var ok = await ReceiveAsync(ws, t.Token).ConfigureAwait(false);
            if (ok?["op"]?.GetValue<int>() != 2) { ws.Dispose(); _state = _state with { Error = "identify rejected", UpdatedUtc = DateTime.UtcNow }; return false; }
            _ws = ws;
            return true;
        }
        catch (Exception ex)
        {
            ws.Dispose();
            _state = _state with { Connected = false, Error = ex.Message, UpdatedUtc = DateTime.UtcNow };
            return false;
        }
    }

    private Task SendAsync(JsonObject o, CancellationToken ct) => SendAsync(_ws!, o, ct);

    private static async Task SendAsync(ClientWebSocket ws, JsonObject o, CancellationToken ct)
    {
        var bytes = Encoding.UTF8.GetBytes(o.ToJsonString());
        await ws.SendAsync(bytes, WebSocketMessageType.Text, true, ct).ConfigureAwait(false);
    }

    private Task<JsonObject?> ReceiveAsync(CancellationToken ct) => ReceiveAsync(_ws!, ct);

    private static async Task<JsonObject?> ReceiveAsync(ClientWebSocket ws, CancellationToken ct)
    {
        var buf = new byte[64 * 1024];
        using var ms = new MemoryStream();
        while (true)
        {
            var r = await ws.ReceiveAsync(buf, ct).ConfigureAwait(false);
            if (r.MessageType == WebSocketMessageType.Close) return null;
            ms.Write(buf, 0, r.Count);
            if (ms.Length > 4 << 20) return null;
            if (r.EndOfMessage) break;
        }
        try { return JsonNode.Parse(ms.ToArray()) as JsonObject; } catch { return null; }
    }

    private async Task CloseAsync()
    {
        var ws = _ws; _ws = null;
        if (ws is null) return;
        try { if (ws.State == WebSocketState.Open) await ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "bye", CancellationToken.None).ConfigureAwait(false); } catch { }
        try { ws.Dispose(); } catch { }
    }

    public async ValueTask DisposeAsync()
    {
        _cts.Cancel();
        if (_poll != null) { try { await _poll.ConfigureAwait(false); } catch { } }
        await CloseAsync().ConfigureAwait(false);
        _cts.Dispose();
    }
}
