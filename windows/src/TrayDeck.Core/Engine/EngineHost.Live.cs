using System.Text.Json.Nodes;
using TrayDeck.Core.Actions;
using TrayDeck.Core.Automation;
using TrayDeck.Core.Model;
using TrayDeck.Core.Network;
using TrayDeck.Core.Platform;
using TrayDeck.Core.Protocol;

namespace TrayDeck.Core.Engine;

/// <summary>
/// v2.0.0 live layer: the surfaces that make the deck feel like the PC itself — the active window, the clipboard, the
/// per-app mixer, the screen mini-view, the floating trackpad/keyboard and the one-tap quick actions.
///
/// Everything is push-first (the PC is the authority; the tablet only follows) and everything is bounded: screen frames
/// are capped at 15 fps / 12 per second per session, pointer input at 400 events/s, clipboard text at 64 KiB, images at
/// 8 MiB. Input goes through the same <see cref="IPlatform.Input"/> and lock checks as a normal deck button, so a
/// locked PC, a paused remote or an unauthenticated session cannot type or click.
/// </summary>
public sealed partial class EngineHost
{
    private string? _liveFgKey;
    private string? _liveClipToken;
    private string? _liveClipText;
    private DateTime _liveFgAt = DateTime.MinValue;
    private readonly object _screenLock = new();

    private static readonly HashSet<string> QuickActions = new(StringComparer.Ordinal)
    {
        "system.goodnight", "system.goodmorning", "pc.abort", "pc.lock", "display.off",
        "audio.master.set", "audio.master.step", "audio.master.mute", "audio.mic.mute",
        "media.toggle", "media.play", "media.pause", "media.next", "media.previous",
        "deck.page", "deck.ambient",
    };

    // ───────────────────────── loops (started from StartAsync) ─────────────────────────

    private Task ForegroundLiveTick()
    {
        var info = Platform.Shell.ForegroundWindow();
        if (!info.Known) return Task.CompletedTask;
        var key = $"{info.Pid}|{info.Process}|{info.Title}";
        if (key == _liveFgKey) return Task.CompletedTask;
        _liveFgKey = key;
        _liveFgAt = DateTime.UtcNow;
        var body = new JsonObject
        {
            ["process"] = info.Process, ["title"] = info.Title, ["pid"] = info.Pid,
            ["at"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
        };
        foreach (var s in Server.Sessions.Where(x => x.Authenticated)) s.Send(MessageTypes.ForegroundState, body, lowPriority: true);
        // the Studio keeps its own event (auto rules, scripts, automation facts)
        Rules.OnEvent(new DeckEvent(TriggerTypes.ForegroundApp, ProcessName: info.Process));
        Emit("foreground.changed", new JsonObject { ["process"] = info.Process, ["title"] = info.Title, ["pid"] = info.Pid });
        return Task.CompletedTask;
    }

    private Task ClipboardLiveTick()
    {
        if (!Platform.Clipboard.Supported) return Task.CompletedTask;
        var targets = Server.Sessions.Where(x => x.Authenticated && x.ClipboardSubscribed).ToList();
        if (targets.Count == 0) return Task.CompletedTask;
        var token = Platform.Clipboard.Token;
        if (token is null || token == _liveClipToken) return Task.CompletedTask;
        _liveClipToken = token;
        string? text = null;
        var hasImage = false;
        if (Platform.Clipboard.GetText(out var t).Ok) { text = t; _liveClipText = t; }
        else if (Platform.Clipboard.GetImagePng(out var png, out _, out _).Ok) hasImage = png is { Length: > 0 };
        if (hasImage && text is null) _liveClipText = null;
        var body = new JsonObject
        {
            ["text"] = text is { Length: > 64 * 1024 } ? text[..(64 * 1024)] : text,
            ["truncated"] = text is { Length: > 64 * 1024 },
            ["hasImage"] = hasImage,
            ["at"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
        };
        foreach (var s in targets) s.Send(MessageTypes.ClipboardState, body, lowPriority: true);
        return Task.CompletedTask;
    }

    private Task MixerLiveTick()
    {
        var targets = Server.Sessions.Where(x => x.Authenticated && x.MixerSubscribed).ToList();
        if (targets.Count == 0) return Task.CompletedTask;
        var sessions = Platform.Audio.Sessions();
        var master = Platform.Audio.GetMaster();
        var arr = new JsonArray();
        foreach (var a in sessions.Take(24))
            arr.Add(new JsonObject { ["process"] = a.Process, ["pid"] = a.Pid, ["name"] = a.DisplayName, ["volume"] = Math.Round(a.Volume, 3), ["muted"] = a.Muted });
        var body = new JsonObject
        {
            ["at"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            ["master"] = master is { } m ? new JsonObject { ["volume"] = Math.Round(m.volume, 3), ["muted"] = m.muted } : null,
            ["sessions"] = arr,
        };
        foreach (var s in targets) s.Send(MessageTypes.MixerState, body, lowPriority: true);
        return Task.CompletedTask;
    }

    // ───────────────────────── screen mini-view ─────────────────────────

    private void StartScreen(ClientSession s, JsonObject b)
    {
        if (!Platform.Capture.Supported)
        {
            Reply(s, b, new JsonObject { ["ok"] = false, ["code"] = ErrorCodes.CapabilityUnsupported, ["message"] = "이 PC에서는 화면 캡처를 켤 수 없습니다" });
            return;
        }
        var fps = Math.Clamp((int)(b.GetLong("fps") ?? 10), 1, 15);
        var quality = Math.Clamp((int)(b.GetLong("quality") ?? 60), 20, 90);
        var maxWidth = Math.Clamp((int)(b.GetLong("maxWidth") ?? 960), 240, 1920);
        var monitor = b.GetString("monitor", 64);
        lock (_screenLock)
        {
            s.ScreenCts?.Cancel();
            s.ScreenCts = new CancellationTokenSource();
            var ct = s.ScreenCts.Token;
            s.ScreenFps = fps;
            _ = Task.Run(async () =>
            {
                var period = 1000 / fps;
                while (!ct.IsCancellationRequested && s.Authenticated)
                {
                    var started = Environment.TickCount64;
                    if (!s.ScreenPaused)
                    {
                        // Locked session: no pixels at all — the lock screen is not the user's to share.
                        if (Platform.Session.IsLocked)
                        {
                            s.Send(MessageTypes.ScreenFrame, new JsonObject { ["locked"] = true, ["ts"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }, lowPriority: true);
                            await Task.Delay(1000, ct).ConfigureAwait(false);
                            continue;
                        }
                        var r = Platform.Capture.CaptureJpeg(monitor, maxWidth, quality, out var frame);
                        if (!r.Ok)
                        {
                            s.Send(MessageTypes.ScreenFrame, new JsonObject { ["error"] = r.Message ?? r.Code, ["ts"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }, lowPriority: true);
                            await Task.Delay(1500, ct).ConfigureAwait(false);
                            continue;
                        }
                        if (frame is not null)
                            s.Send(MessageTypes.ScreenFrame, new JsonObject
                            {
                                ["dataUrl"] = "data:image/jpeg;base64," + Convert.ToBase64String(frame.Jpeg),
                                ["w"] = frame.Width, ["h"] = frame.Height, ["bytes"] = frame.Jpeg.Length,
                                ["ts"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                            }, lowPriority: true);
                    }
                    var spent = Environment.TickCount64 - started;
                    var wait = Math.Max(1, period - spent);
                    try { await Task.Delay((int)wait, ct).ConfigureAwait(false); } catch { break; }
                }
            }, ct);
        }
        Reply(s, b, new JsonObject { ["ok"] = true, ["fps"] = fps, ["quality"] = quality });
        Audit.Add("deck", "SCREEN_VIEW_STARTED", "info", $"{s.DeviceName}: {fps}fps q{quality} w{maxWidth}");
    }

    private void StopScreen(ClientSession s)
    {
        lock (_screenLock) { try { s.ScreenCts?.Cancel(); } catch { } s.ScreenCts?.Dispose(); s.ScreenCts = null; }
    }

    // ───────────────────────── request handling ─────────────────────────

    private void Reply(ClientSession s, JsonObject b, JsonObject body)
    {
        var requestId = b.GetString("requestId", 64);
        if (requestId is null) return;
        body["requestId"] = requestId;
        s.Send(MessageTypes.LiveResult, body);
    }

    private void HandleLive(ClientSession s, JsonObject b)
    {
        var op = b.GetString("op", 40) ?? "";
        switch (op)
        {
            case "foreground":
                {
                    var fg = Platform.Shell.ForegroundWindow();
                    Reply(s, b, new JsonObject
                    {
                        ["ok"] = true, ["process"] = fg.Process, ["title"] = fg.Title, ["pid"] = fg.Pid,
                        ["at"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                    });
                    break;
                }

            case "clipboard.get":
                {
                    var kind = b.GetString("kind", 12) ?? "text";
                    if (kind == "image")
                    {
                        var r = Platform.Clipboard.GetImagePng(out var png, out var w, out var h);
                        if (!r.Ok) { Reply(s, b, new JsonObject { ["ok"] = false, ["code"] = r.Code, ["message"] = r.Message }); break; }
                        Reply(s, b, new JsonObject { ["ok"] = true, ["dataUrl"] = "data:image/png;base64," + Convert.ToBase64String(png!), ["w"] = w, ["h"] = h });
                        break;
                    }
                    var t = Platform.Clipboard.GetText(out var text);
                    if (!t.Ok) { Reply(s, b, new JsonObject { ["ok"] = false, ["code"] = t.Code, ["message"] = t.Message }); break; }
                    Reply(s, b, new JsonObject { ["ok"] = true, ["text"] = text, ["at"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
                    break;
                }
            case "clipboard.set":
                {
                    var text = b.GetString("text", 64 * 1024) ?? "";
                    var r = Platform.Clipboard.SetText(text);
                    Reply(s, b, r.Ok ? new JsonObject { ["ok"] = true, ["bytes"] = text.Length } : new JsonObject { ["ok"] = false, ["code"] = r.Code, ["message"] = r.Message });
                    break;
                }
            case "clipboard.setImage":
                {
                    var b64 = b.GetString("base64", 12 * 1024 * 1024);
                    if (b64 is null) { Reply(s, b, new JsonObject { ["ok"] = false, ["code"] = ErrorCodes.InvalidMessage, ["message"] = "이미지 데이터가 없습니다" }); break; }
                    var comma = b64.IndexOf(',');
                    if (comma >= 0) b64 = b64[(comma + 1)..];
                    byte[] png;
                    try { png = Convert.FromBase64String(b64); } catch { Reply(s, b, new JsonObject { ["ok"] = false, ["code"] = ErrorCodes.InvalidMessage, ["message"] = "이미지를 읽을 수 없습니다" }); break; }
                    var r = Platform.Clipboard.SetImagePng(png);
                    Reply(s, b, r.Ok ? new JsonObject { ["ok"] = true, ["bytes"] = png.Length } : new JsonObject { ["ok"] = false, ["code"] = r.Code, ["message"] = r.Message });
                    break;
                }
            case "clipboard.watch":
                s.ClipboardSubscribed = b.GetBool("on") != false;
                Reply(s, b, new JsonObject { ["ok"] = true, ["watching"] = s.ClipboardSubscribed });
                break;

            case "mixer.list":
                {
                    var master = Platform.Audio.GetMaster();
                    var arr = new JsonArray();
                    foreach (var a in Platform.Audio.Sessions().Take(24))
                        arr.Add(new JsonObject { ["process"] = a.Process, ["pid"] = a.Pid, ["name"] = a.DisplayName, ["volume"] = Math.Round(a.Volume, 3), ["muted"] = a.Muted });
                    Reply(s, b, new JsonObject
                    {
                        ["ok"] = true, ["at"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                        ["master"] = master is { } m ? new JsonObject { ["volume"] = Math.Round(m.volume, 3), ["muted"] = m.muted } : null,
                        ["sessions"] = arr,
                    });
                    break;
                }
            case "mixer.watch":
                s.MixerSubscribed = b.GetBool("on") != false;
                Reply(s, b, new JsonObject { ["ok"] = true, ["watching"] = s.MixerSubscribed });
                break;
            case "mixer.set":
                {
                    var proc = b.GetString("process", 120) ?? "";
                    if (proc.Length == 0) { Reply(s, b, new JsonObject { ["ok"] = false, ["code"] = ErrorCodes.InvalidMessage, ["message"] = "process가 필요합니다" }); break; }
                    OpResult r = OpResult.Success;
                    if (b.GetDouble("volume") is { } v) r = Platform.Audio.SetAppVolume(proc, Math.Clamp(v, 0, 1));
                    if (b.GetBool("mute") is { } mute) r = Platform.Audio.SetAppMute(proc, mute);
                    var back = Platform.Audio.Sessions().FirstOrDefault(x => string.Equals(x.Process, proc, StringComparison.OrdinalIgnoreCase));
                    Reply(s, b, r.Ok
                        ? new JsonObject { ["ok"] = true, ["process"] = proc, ["volume"] = back is null ? null : Math.Round(back.Volume, 3), ["muted"] = back?.Muted }
                        : new JsonObject { ["ok"] = false, ["code"] = r.Code, ["message"] = r.Message });
                    break;
                }

            case "screen.subscribe": StartScreen(s, b); break;
            case "screen.unsubscribe": StopScreen(s); Reply(s, b, new JsonObject { ["ok"] = true }); break;
            case "screen.pause":
                s.ScreenPaused = b.GetBool("on") == true;
                Reply(s, b, new JsonObject { ["ok"] = true, ["paused"] = s.ScreenPaused });
                break;

            case "wol.get":
                Reply(s, b, new JsonObject { ["ok"] = true, ["wol"] = WolInfo() });
                break;
            case "wol.set":
                {
                    var mac = LivePlan.NormalizeMac(b.GetString("mac", 32));
                    if (mac is null) { Reply(s, b, new JsonObject { ["ok"] = false, ["code"] = ErrorCodes.InvalidMessage, ["message"] = "MAC 주소 형식이 아닙니다 (AA:BB:CC:DD:EE:FF)" }); break; }
                    var bc = b.GetString("broadcast", 64);
                    Settings.Set("wol.mac", mac);
                    if (!string.IsNullOrWhiteSpace(bc)) Settings.Set("wol.broadcast", bc.Trim());
                    Audit.Add("network", "WOL_ADDRESS_SAVED", "info", mac);
                    Reply(s, b, new JsonObject { ["ok"] = true, ["wol"] = WolInfo() });
                    break;
                }

            case "pointer": HandlePointer(s, b); break;
            case "key.text": HandleKeyText(s, b); break;
            case "key.hotkey": HandleKeyHotkey(s, b); break;
            case "quick": HandleQuick(s, b); break;

            default:
                Reply(s, b, new JsonObject { ["ok"] = false, ["code"] = ErrorCodes.InvalidMessage, ["message"] = "알 수 없는 요청 " + op });
                break;
        }
    }

    /// <summary>Trackpad events. Same lock/pause guards as a touchpad tile, plus a hard 400 events/second budget.</summary>
    private void HandlePointer(ClientSession s, JsonObject b)
    {
        if (RemotePaused) return;
        var kind = b.GetString("kind", 16) ?? "";
        if (Platform.Session.IsLocked)
        {
            if (DateTime.UtcNow - _lastLockedNotice > TimeSpan.FromSeconds(2))
            {
                _lastLockedNotice = DateTime.UtcNow;
                TrySendError(s, ErrorCodes.SessionLocked);
            }
            return;
        }
        if (!s.PointerBudget.TryTake()) return;
        OpResult r;
        switch (kind)
        {
            case "move":
                r = Platform.Input.MouseMove((int)Math.Round(Math.Clamp(b.GetDouble("dx") ?? 0, -400, 400)), (int)Math.Round(Math.Clamp(b.GetDouble("dy") ?? 0, -400, 400)));
                break;
            case "click": r = Platform.Input.MouseClick("left", false); break;
            case "rightClick": r = Platform.Input.MouseClick("right", false); break;
            case "scroll": r = Platform.Input.Scroll((int)Math.Clamp(b.GetDouble("dy") ?? 0, -1200, 1200), false); break;
            case "dragStart": r = Platform.Input.MouseButton("left", true); break;
            case "dragEnd": r = Platform.Input.MouseButton("left", false); break;
            default: r = OpResult.Fail(ErrorCodes.InvalidMessage, kind); break;
        }
        if (!r.Ok) TrySendError(s, r.Code ?? ErrorCodes.ActionFailed, r.Message);
    }

    private void HandleKeyText(ClientSession s, JsonObject b)
    {
        if (RemotePaused) return;
        if (Platform.Session.IsLocked) { TrySendError(s, ErrorCodes.SessionLocked); return; }
        var text = b.GetString("text", 2000) ?? "";
        if (text.Length == 0) return;
        var r = Platform.Input.Text(text);
        if (!r.Ok) TrySendError(s, r.Code ?? ErrorCodes.ActionFailed, r.Message);
    }

    private void HandleKeyHotkey(ClientSession s, JsonObject b)
    {
        if (RemotePaused) return;
        if (Platform.Session.IsLocked) { TrySendError(s, ErrorCodes.SessionLocked); return; }
        var keys = (b["keys"] as JsonArray)?.Select(x => x?.ToString() ?? "").Where(x => x.Length is > 0 and < 24).Take(6).ToList() ?? [];
        if (keys.Count == 0) return;
        var r = Platform.Input.Hotkey(keys);
        if (!r.Ok) TrySendError(s, r.Code ?? ErrorCodes.ActionFailed, r.Message);
    }

    /// <summary>One-tap engine actions from the v2.0 surfaces (goodnight, mixer master, page moves). Whitelisted.</summary>
    private async void HandleQuick(ClientSession s, JsonObject b)
    {
        try
        {
            if (RemotePaused) { Reply(s, b, new JsonObject { ["ok"] = false, ["status"] = OutcomeStatus.Failed, ["code"] = ErrorCodes.RemotePaused }); return; }
            var type = b.GetString("type", 48) ?? "";
            if (!QuickActions.Contains(type))
            {
                Reply(s, b, new JsonObject { ["ok"] = false, ["status"] = OutcomeStatus.Failed, ["code"] = ErrorCodes.CapabilityUnsupported, ["message"] = "이 동작은 원탭 실행으로 허용되지 않습니다: " + type });
                return;
            }
            var args = b["args"] as JsonObject ?? new JsonObject();
            if (type == "system.goodnight" && args.GetLong("shutdownMin") is { } min && (min < 0 || min > 120))
            {
                Reply(s, b, new JsonObject { ["ok"] = false, ["status"] = OutcomeStatus.Failed, ["code"] = ErrorCodes.InvalidMessage, ["message"] = "종료 예약은 0~120분입니다" });
                return;
            }
            var action = new ActionDef { ActionId = "quick-" + Guid.NewGuid().ToString("N")[..8], Type = type, Args = (JsonObject)args.DeepClone(), RiskClass = RiskClass.Medium };
            var outcome = await Dispatcher.ExecuteAsync(action, new ActionContext { Profile = _active, DeviceId = s.DeviceId });
            var body = outcome.ToJson();
            body["requestId"] = b.GetString("requestId", 64);
            body["ok"] = outcome.Ok;
            if (b.GetString("requestId", 64) is { } rid) s.Send(MessageTypes.LiveResult, body);
            Audit.Add("deck", outcome.Ok ? "QUICK_ACTION" : "QUICK_ACTION_FAILED", outcome.Ok ? "info" : "warning", $"{s.DeviceName}: {type} {outcome.Code ?? ""}");
        }
        catch (Exception ex)
        {
            Log.Error("deck", "QUICK_ACTION_EXCEPTION", ex.Message);
            Reply(s, b, new JsonObject { ["ok"] = false, ["status"] = OutcomeStatus.Failed, ["code"] = ErrorCodes.ActionFailed, ["message"] = ex.Message });
        }
    }

    private void TrySendError(ClientSession s, string code, string? detail = null)
    {
        try { s.SendError(code, detail); } catch { }
    }

    private void StopLiveFor(ClientSession s)
    {
        StopScreen(s);
        s.ClipboardSubscribed = false;
        s.MixerSubscribed = false;
    }

    /// <summary>The JSON every v2.0 surface can ask for on connect (capabilities, so the UI can hide what is not there).</summary>
    public JsonObject LiveCapabilities() => new()
    {
        ["foreground"] = Platform.Shell.ForegroundWindow() is { } f ? f.Known : false,
        ["clipboard"] = Platform.Clipboard.Supported,
        ["mixer"] = Platform.Audio.Sessions().Count > 0 || Platform.Audio.GetMaster() is not null,
        ["capture"] = Platform.Capture.Supported,
        ["pointer"] = true,
        ["wol"] = WolInfo() is not null,
    };
}
