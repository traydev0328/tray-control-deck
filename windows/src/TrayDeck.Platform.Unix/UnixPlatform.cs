using System.Diagnostics;
using System.Globalization;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using TrayDeck.Core.Platform;
using TrayDeck.Core.Security;
using TrayDeck.Core.Telemetry;

namespace TrayDeck.Platform.Unix;

/// <summary>
/// Linux and macOS host platform (v1.5.0). It is deliberately honest: capabilities are implemented only through a tool
/// that is actually present (pactl/wpctl, playerctl, brightnessctl, systemctl, xdg-open) and everything else reports
/// CAPABILITY_UNSUPPORTED instead of pretending. Input injection, DDC/CI and the WASAPI loopback analyser are Windows
/// features and stay unsupported here.
/// </summary>
public sealed class UnixPlatform : UnsupportedPlatform
{
    private readonly bool _mac = OperatingSystem.IsMacOS();
    private readonly ProcSensors _proc = new();

    public UnixPlatform(string dataRoot)
    {
        DataRoot = dataRoot;
        Secrets = new FileKeyProtector(Path.Combine(dataRoot, "security", "unix.key"));
        SensorProviders = _mac ? [] : [_proc];
    }

    public string DataRoot { get; }
    public override string Name => _mac ? "macos" : "linux";
    public override string HostName => Environment.MachineName;

    // ── shell: really opens things, through the desktop's own handler ──────
    public override OpResult OpenUri(string uri)
    {
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var u)) return OpResult.Fail(Core.Protocol.ErrorCodes.InvalidMessage, "invalid URI");
        return Spawn(_mac ? "open" : "xdg-open", [uri], "opened " + u.Scheme);
    }

    public override OpResult OpenPath(string path)
    {
        if (!File.Exists(path) && !Directory.Exists(path)) return OpResult.Fail(Core.Protocol.ErrorCodes.TargetNotFound, "path not found");
        return Spawn(_mac ? "open" : "xdg-open", [path], "opened");
    }

    public override OpResult Launch(LaunchSpec spec, out int? pid)
    {
        pid = null;
        try
        {
            var psi = new ProcessStartInfo(spec.Path) { UseShellExecute = false, WorkingDirectory = spec.WorkingDir ?? Environment.CurrentDirectory };
            foreach (var a in spec.Args) psi.ArgumentList.Add(a);
            var p = Process.Start(psi);
            pid = p?.Id;
            return OpResult.Success;
        }
        catch (Exception ex) { return OpResult.Fail(Core.Protocol.ErrorCodes.TargetNotFound, ex.Message); }
    }

    public override OpResult Terminate(string processName) =>
        _mac ? Spawn("pkill", ["-x", processName], "terminated") : Spawn("pkill", ["-x", processName], "terminated");

    public override OpResult CloseGracefully(string processName) =>
        Spawn("pkill", ["-TERM", "-x", processName], "TERM sent");

    // ── processes ─────────────────────────────────────────────────────────
    public override IReadOnlyList<ProcInfo> Top(int n)
    {
        var list = new List<ProcInfo>();
        foreach (var p in Process.GetProcesses())
        {
            try
            {
                list.Add(new ProcInfo(p.Id, p.ProcessName, 0, p.WorkingSet64, p.PrivateMemorySize64, p.Threads.Count, p.HandleCount, null));
            }
            catch { }
        }
        return list.OrderByDescending(p => p.WorkingSet).Take(Math.Clamp(n, 1, 200)).ToList();
    }

    // ── applications ──────────────────────────────────────────────────────
    public override IReadOnlyList<AppEntry> Scan()
    {
        var list = new List<AppEntry>();
        if (_mac)
        {
            foreach (var dir in new[] { "/Applications", "/System/Applications", Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Applications") })
            {
                if (!Directory.Exists(dir)) continue;
                foreach (var app in Directory.EnumerateDirectories(dir, "*.app").Take(500))
                    list.Add(new AppEntry("macapp:" + app, Path.GetFileNameWithoutExtension(app), "path", app, "Applications", true, null));
            }
            return list;
        }
        foreach (var dir in new[] { "/usr/share/applications", "/usr/local/share/applications", Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local/share/applications") })
        {
            if (!Directory.Exists(dir)) continue;
            foreach (var f in Directory.EnumerateFiles(dir, "*.desktop").Take(500))
            {
                try
                {
                    var name = f.EndsWith(".desktop") ? Path.GetFileNameWithoutExtension(f) : f;
                    var exec = "";
                    var noDisplay = false;
                    foreach (var line in File.ReadLines(f))
                    {
                        if (line.StartsWith("Name=", StringComparison.Ordinal) && name == Path.GetFileNameWithoutExtension(f)) name = line[5..].Trim();
                        else if (line.StartsWith("Exec=", StringComparison.Ordinal)) exec = line[5..].Split('%')[0].Trim();
                        else if (line.StartsWith("NoDisplay=true", StringComparison.OrdinalIgnoreCase)) noDisplay = true;
                    }
                    if (noDisplay || exec.Length == 0) continue;
                    list.Add(new AppEntry("desktop:" + Path.GetFileName(f), name, "path", exec, "Desktop entries", true, null));
                }
                catch { }
            }
        }
        return list;
    }

    // ── power ─────────────────────────────────────────────────────────────
    public override bool CanSleep => true;
    public override OpResult Lock() => _mac ? Spawn("osascript", ["-e", "tell application \"System Events\" to keystroke \"q\" using {control down, command down}"], "locked") : Spawn("loginctl", ["lock-session"], "locked");
    public override OpResult Sleep(bool hibernate) => _mac ? Spawn("pmset", ["sleepnow"], "sleeping") : Spawn("systemctl", [hibernate ? "hibernate" : "suspend"], "sleeping");
    public override OpResult Shutdown(bool restart, int countdownSec) =>
        _mac ? Spawn("osascript", ["-e", $"tell application \"System Events\" to {(restart ? "restart" : "shut down")}"], "requested")
             : Spawn("systemctl", [restart ? "reboot" : "poweroff"], "requested");
    public override OpResult Abort() => _mac ? OpResult.Unsupported("macOS has no scheduled shutdown to cancel") : Spawn("shutdown", ["-c"], "cancelled");

    // ── display ───────────────────────────────────────────────────────────
    public override OpResult SetBrightness(string monitor, int? value, int? delta)
    {
        if (!Has("brightnessctl")) return OpResult.Unsupported("brightnessctl is not installed");
        var arg = value is { } v ? $"{Math.Clamp(v, 0, 100)}%" : $"{((delta ?? 0) > 0 ? "+" : "-")}{Math.Abs(delta ?? 0)}%";
        return Spawn("brightnessctl", ["set", arg], "brightness " + arg);
    }

    // ── audio (only while a mixer CLI exists) ─────────────────────────────
    public override (double volume, bool muted)? GetMaster()
    {
        if (Has("wpctl"))
        {
            var (ok, text) = Run("wpctl", ["get-volume", "@DEFAULT_AUDIO_SINK@"]);
            if (ok)
            {
                var m = System.Text.RegularExpressions.Regex.Match(text, @"([0-9.]+)");
                if (m.Success && double.TryParse(m.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out var vol))
                    return (Math.Clamp(vol, 0, 1.5), text.Contains("[MUTED]", StringComparison.OrdinalIgnoreCase));
            }
        }
        if (Has("pactl"))
        {
            var (ok, text) = Run("pactl", ["get-sink-volume", "@DEFAULT_SINK@"]);
            var mute = Run("pactl", ["get-sink-mute", "@DEFAULT_SINK@"]);
            var m = System.Text.RegularExpressions.Regex.Match(text, @"(\d+)%");
            if (ok && m.Success) return (int.Parse(m.Groups[1].Value) / 100.0, mute.text.Contains("yes", StringComparison.OrdinalIgnoreCase));
        }
        return null;
    }

    public override OpResult SetMaster(double volume01)
    {
        var pct = (int)Math.Round(Math.Clamp(volume01, 0, 1) * 100);
        if (Has("wpctl")) return Spawn("wpctl", ["set-volume", "@DEFAULT_AUDIO_SINK@", $"{pct}%"], $"volume {pct}%");
        if (Has("pactl")) return Spawn("pactl", ["set-sink-volume", "@DEFAULT_SINK@", $"{pct}%"], $"volume {pct}%");
        return OpResult.Unsupported("no mixer CLI (wpctl/pactl)");
    }

    public override OpResult SetMasterMute(bool? mute)
    {
        var v = mute is null ? "toggle" : mute.Value ? "1" : "0";
        if (Has("wpctl")) return Spawn("wpctl", ["set-mute", "@DEFAULT_AUDIO_SINK@", v], "mute " + v);
        if (Has("pactl")) return Spawn("pactl", ["set-sink-mute", "@DEFAULT_SINK@", v == "toggle" ? "toggle" : v], "mute " + v);
        return OpResult.Unsupported("no mixer CLI (wpctl/pactl)");
    }

    // ── media through playerctl ───────────────────────────────────────────
    public override Task<MediaSessionState?> GetCurrentAsync()
    {
        if (!Has("playerctl")) return Task.FromResult<MediaSessionState?>(null);
        var (ok, status) = Run("playerctl", ["status"]);
        if (!ok || status.Trim().Length == 0) return Task.FromResult<MediaSessionState?>(null);
        var (_, title) = Run("playerctl", ["metadata", "title"]);
        var (_, artist) = Run("playerctl", ["metadata", "artist"]);
        var (_, app) = Run("playerctl", ["metadata", "mpris:trackid"]);
        var (_, len) = Run("playerctl", ["metadata", "mpris:length"]);
        var (_, pos) = Run("playerctl", ["position"]);
        double? dur = double.TryParse(len.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var us) ? us / 1e6 : null;
        double? p = double.TryParse(pos.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var ps2) ? ps2 : null;
        var st = status.Trim();
        return Task.FromResult<MediaSessionState?>(new MediaSessionState(
            app.Trim(), app.Trim(), title.Trim(), artist.Trim(), null, st == "Playing" ? "Playing" : st == "Paused" ? "Paused" : st,
            p, dur, DateTime.UtcNow, 1, true, true, true, true, true, null));
    }

    public override Task<OpResult> CommandAsync(string command, double? arg = null)
    {
        if (!Has("playerctl")) return Task.FromResult(OpResult.Unsupported("playerctl is not installed"));
        var cmd = command switch
        {
            "toggle" => "play-pause", "play" => "play", "pause" => "pause", "stop" => "stop",
            "next" => "next", "previous" => "previous", "seekBy" => "position", _ => null,
        };
        if (cmd is null) return Task.FromResult(OpResult.Unsupported("playerctl cannot " + command));
        var args = cmd == "position" ? new[] { "position", $"{Math.Max(0, arg ?? 0):0.###}+" } : new[] { cmd };
        return Task.FromResult(Spawn("playerctl", args, cmd));
    }

    // ── network interfaces (managed API, works on both) ───────────────────
    public override IReadOnlyList<NicInfo> Adapters()
    {
        var list = new List<NicInfo>();
        foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
            var ip = ni.GetIPProperties().UnicastAddresses.FirstOrDefault(a => a.Address.AddressFamily == AddressFamily.InterNetwork);
            var mac = ni.GetPhysicalAddress().ToString();
            list.Add(new NicInfo(ni.Id, ni.Name, string.IsNullOrEmpty(mac) ? "" : string.Join(":", Enumerable.Range(0, mac.Length / 2).Select(i => mac.Substring(i * 2, 2))),
                ni.NetworkInterfaceType == NetworkInterfaceType.Wireless80211 ? "WiFi" : "Ethernet",
                ip?.Address.ToString(), ip?.IPv4Mask.ToString(), null, ni.OperationalStatus == OperationalStatus.Up, ip is not null));
        }
        return list;
    }

    // ── helpers ───────────────────────────────────────────────────────────
    private static readonly Dictionary<string, bool> ToolCache = new();
    private static bool Has(string tool)
    {
        lock (ToolCache) { if (ToolCache.TryGetValue(tool, out var v)) return v; }
        var found = false;
        var path = Environment.GetEnvironmentVariable("PATH") ?? "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";
        foreach (var dir in path.Split(':', StringSplitOptions.RemoveEmptyEntries))
            if (File.Exists(Path.Combine(dir, tool))) { found = true; break; }
        lock (ToolCache) ToolCache[tool] = found;
        return found;
    }

    private static (bool ok, string text) Run(string tool, string[] args)
    {
        try
        {
            var psi = new ProcessStartInfo(tool) { UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true, CreateNoWindow = true };
            foreach (var a in args) psi.ArgumentList.Add(a);
            using var p = Process.Start(psi);
            if (p is null) return (false, "");
            var text = p.StandardOutput.ReadToEnd();
            if (!p.WaitForExit(6000)) { try { p.Kill(true); } catch { } return (false, ""); }
            return (p.ExitCode == 0, text);
        }
        catch (Exception ex) { return (false, ex.Message); }
    }

    private static OpResult Spawn(string tool, string[] args, string okMessage)
    {
        var (ok, text) = Run(tool, args);
        return ok ? new OpResult(true, null, okMessage)
                  : OpResult.Fail(Core.Protocol.ErrorCodes.ActionFailed, $"{tool}: {text.Trim()}".TrimEnd(':', ' '));
    }
}
