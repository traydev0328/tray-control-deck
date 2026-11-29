using System.Text.Json.Nodes;
using TrayDeck.Core.Telemetry;

namespace TrayDeck.Core.Platform;

/// <summary>Result from a platform operation. Never report success without the OS confirming it.</summary>
public sealed record OpResult(bool Ok, string? Code = null, string? Message = null, object? Data = null)
{
    public static readonly OpResult Success = new(true);
    public static OpResult Fail(string code, string? msg = null) => new(false, code, msg);
    public static OpResult Unsupported(string msg) => new(false, Protocol.ErrorCodes.CapabilityUnsupported, msg);
}

public static class OpResultExtensions
{
    /// <summary>Wire shape used by the Studio IPC replies: ok / code / message / data.</summary>
    public static JsonObject ToJson(this OpResult r) => new()
    {
        ["ok"] = r.Ok, ["code"] = r.Code, ["message"] = r.Message,
        ["data"] = r.Data is null ? null : System.Text.Json.JsonSerializer.SerializeToNode(r.Data, Protocol.Json.Options),
    };
}

public interface IPlatform
{
    string Name { get; }
    string HostName { get; }
    string OsDescription { get; }
    IInputController Input { get; }
    IAudioController Audio { get; }
    IMediaController Media { get; }
    IPowerController Power { get; }
    IDisplayController Display { get; }
    IShellController Shell { get; }
    IProcessMonitor Processes { get; }
    IAppCatalogProvider Apps { get; }
    ISecretProtector Secrets { get; }
    ISessionState Session { get; }
    INetworkInfo Network { get; }
    IAudioSpectrumSource? Spectrum { get; }
    IReadOnlyList<ISensorProvider> SensorProviders { get; }
    /// <summary>v2.0.0: PC screen region capture for the deck's live mini-view. Unsupported platforms report it.</summary>
    IScreenCapture Capture { get; }
    /// <summary>v2.0.0: the PC clipboard (text + PNG image), used by the deck's one-tap clipboard tiles.</summary>
    IClipboard Clipboard { get; }
}

public interface ISecretProtector
{
    byte[] Protect(byte[] data);
    byte[] Unprotect(byte[] data);
}

/// <summary>v2.0.0: one captured frame. JPEG is already encoded at the requested quality.</summary>
public sealed record CaptureFrame(byte[] Jpeg, int Width, int Height, long CapturedAtMs);

public interface IScreenCapture
{
    bool Supported { get; }
    /// <summary>Captures the primary monitor (or the named one), downscaled so its width ≤ maxWidth, then JPEG-encoded.</summary>
    OpResult CaptureJpeg(string? monitor, int maxWidth, int quality, out CaptureFrame? frame);
}

public interface IClipboard
{
    bool Supported { get; }
    OpResult GetText(out string? text);
    OpResult SetText(string text);
    OpResult GetImagePng(out byte[]? png, out int width, out int height);
    OpResult SetImagePng(byte[] png);
    /// <summary>Cheap change detector (sequence number / hash). Differs whenever the clipboard content changed.</summary>
    string? Token { get; }
}

public interface IInputController
{
    OpResult Hotkey(IReadOnlyList<string> keys);
    OpResult KeyDown(string key);
    OpResult KeyUp(string key);
    OpResult Text(string text);
    OpResult MouseMove(int dx, int dy);
    OpResult MouseButton(string button, bool down);
    OpResult MouseClick(string button, bool doubleClick);
    OpResult Scroll(int delta, bool horizontal);
    /// <summary>Releases every key/button this controller pressed and has not released.</summary>
    void ReleaseAll();
}

public sealed record AudioSessionInfo(string Process, int Pid, string DisplayName, double Volume, bool Muted);
public sealed record AudioDeviceInfo(string Id, string Name, bool IsDefault, string Flow);

public interface IAudioController
{
    (double volume, bool muted)? GetMaster();
    OpResult SetMaster(double volume01);
    OpResult SetMasterMute(bool? mute);
    (double volume, bool muted)? GetMic();
    OpResult SetMicMute(bool? mute);
    IReadOnlyList<AudioSessionInfo> Sessions();
    OpResult SetAppVolume(string process, double volume01);
    OpResult SetAppMute(string process, bool? mute);
    IReadOnlyList<AudioDeviceInfo> Devices();
    OpResult OpenDeviceSettings();
}

public sealed record MediaSessionState(
    string SessionKey, string AppId, string? Title, string? Artist, string? Album, string Status,
    double? PositionSec, double? DurationSec, DateTime? PositionUpdatedUtc, double? Rate,
    bool CanPlay, bool CanPause, bool CanNext, bool CanPrevious, bool CanSeek, byte[]? Thumbnail);

public interface IMediaController
{
    Task<MediaSessionState?> GetCurrentAsync();
    Task<IReadOnlyList<MediaSessionState>> GetSessionsAsync();
    Task<OpResult> CommandAsync(string command, double? arg = null); // play|pause|toggle|stop|next|previous|seekBy|seekTo|rate
}

public interface IPowerController
{
    OpResult Lock();
    OpResult Sleep(bool hibernate);
    OpResult Shutdown(bool restart, int countdownSec);
    OpResult Abort();
    bool CanHibernate { get; }
    bool CanSleep { get; }
}

public sealed record MonitorInfo(string Id, string Name, bool Primary, int X, int Y, int Width, int Height, bool BrightnessSupported, int? Brightness);

public interface IDisplayController
{
    IReadOnlyList<MonitorInfo> Monitors();
    OpResult SetBrightness(string monitor, int? value, int? delta);
    OpResult MonitorsOff();
    OpResult Screenshot(string folder, out string? path);
}

public sealed record LaunchSpec(string Path, IReadOnlyList<string> Args, string? WorkingDir, bool UseShell);

public interface IShellController
{
    OpResult Launch(LaunchSpec spec, out int? pid);
    OpResult OpenUri(string uri);
    OpResult OpenPath(string path);
    OpResult Focus(string? processName, string? windowTitle);
    OpResult CloseGracefully(string processName);
    OpResult Terminate(string processName);
    string? ForegroundProcessName();
    /// <summary>v2.0.0: process + window title of the active window (null fields when unknown).</summary>
    ForegroundWindowInfo ForegroundWindow();
}

/// <summary>v2.0.0: what the deck shows in its app chip and matches against auto-switch rules.</summary>
public sealed record ForegroundWindowInfo(string? Process, uint? Pid, string? Title)
{
    public static readonly ForegroundWindowInfo Unknown = new(null, null, null);
    public bool Known => !string.IsNullOrEmpty(Process) || !string.IsNullOrEmpty(Title);
}

public sealed record ProcInfo(int Pid, string Name, double CpuPercent, long WorkingSet, long PrivateBytes, int Threads, int Handles, DateTime? StartUtc);

public interface IProcessMonitor
{
    IReadOnlyCollection<string> RunningProcessNames();
    bool IsRunning(string processName);
    IReadOnlyList<ProcInfo> Top(int n);
}

public sealed record AppEntry(string AppId, string Name, string LaunchType, string LaunchTarget, string Source, bool Installed, byte[]? IconPng);

public interface IAppCatalogProvider
{
    IReadOnlyList<AppEntry> Scan();
}

public interface ISessionState
{
    bool IsLocked { get; }
    event Action<bool>? LockChanged;
}

public sealed record NicInfo(string Id, string Name, string Mac, string Type, string? IPv4, string? Mask, string? Broadcast, bool Up, bool IsPrivate);

public interface INetworkInfo
{
    IReadOnlyList<NicInfo> Adapters();
}

public interface IAudioSpectrumSource
{
    /// <summary>Starts WASAPI loopback analysis (user opt-in). Callback receives band levels 0..1, or null when silent.</summary>
    bool Start(int bands, Action<float[]?> onFrame);
    void Stop();
    bool Running { get; }
}
