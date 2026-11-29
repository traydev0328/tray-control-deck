namespace TrayDeck.Core.Model;

/// <summary>
/// v1.6.0 per-button behaviour that lives on the tile: multi-gesture bindings, custom haptics, a PIN/biometric lock
/// gate and the live PC dashboard tile. Kept in its own file so the shared schema (protocol/deck.schema.json) and the
/// Android mirror (protocol/Models.kt) have a single, small counterpart to match.
/// </summary>
public static class GestureKeys
{
    public const string Tap = "tap";
    public const string LongPress = "longPress";
    public const string DoubleTap = "doubleTap";
    public const string SwipeUp = "swipeUp";
    public const string SwipeDown = "swipeDown";
    public const string SwipeLeft = "swipeLeft";
    public const string SwipeRight = "swipeRight";

    public static readonly string[] All = [Tap, LongPress, DoubleTap, SwipeUp, SwipeDown, SwipeLeft, SwipeRight];

    /// <summary>Drag distance (px, CSS) and time (ms) that turn a press into a swipe rather than a tap.</summary>
    public const int SwipeMinPx = 28;
    public const int SwipeMaxMs = 700;

    public static bool IsSwipe(string? key) => key is SwipeUp or SwipeDown or SwipeLeft or SwipeRight;

    /// <summary>
    /// Turns a pointer path into the binding key. Pure function so the same rule can be tested on the desktop and
    /// mirrored exactly by the WebView (<c>gestures()</c> in app.js).
    /// </summary>
    public static string FromDrag(double dx, double dy, long durationMs, bool longPressFired = false, bool doubleTap = false)
    {
        if (longPressFired) return LongPress;
        if (doubleTap) return DoubleTap;
        var ax = Math.Abs(dx);
        var ay = Math.Abs(dy);
        if (Math.Max(ax, ay) >= SwipeMinPx && durationMs <= SwipeMaxMs)
            return ax >= ay ? (dx > 0 ? SwipeRight : SwipeLeft) : (dy > 0 ? SwipeDown : SwipeUp);
        return Tap;
    }

    /// <summary>The fallback chain used when a tile has no binding for the detected gesture (never silently nothing).</summary>
    public static IEnumerable<string> Fallback(string gesture)
    {
        yield return gesture;
        if (IsSwipe(gesture)) yield return Tap;
        if (gesture == DoubleTap) yield return Tap;
    }
}

/// <summary>Custom haptics per button (Android native bridge; the desktop host ignores it).</summary>
public sealed class TileHaptic
{
    /// <summary>none | light | short | double | heavy | tick | success | warning</summary>
    public string Pattern { get; set; } = "light";
    /// <summary>0–1 multiplier on top of the device-wide strength setting.</summary>
    public double Intensity { get; set; } = 0.8;

    public static readonly string[] Patterns = ["none", "light", "short", "double", "heavy", "tick", "success", "warning"];
}

/// <summary>PIN / biometric gate in front of a dangerous button (PC shutdown, reboot, sensitive macros).</summary>
public sealed class TileLock
{
    /// <summary>pin | biometric | both</summary>
    public string Mode { get; set; } = "both";
    /// <summary><c>pbkdf2-sha256$iterations$saltBase64$hashBase64</c>; empty means "no PIN set yet".</summary>
    public string PinHash { get; set; } = "";
    public int Failures { get; set; }
    public int LockoutSec { get; set; } = 60;
    /// <summary>Optional reminder shown in the gate ("stream ends in 10 minutes").</summary>
    public string? Hint { get; set; }

    public static readonly string[] Modes = ["pin", "biometric", "both"];
}

/// <summary>One gauge on the live PC dashboard tile.</summary>
public sealed class DashboardItem
{
    /// <summary>Preferred sensor id; the engine falls back through <see cref="DashboardSpec.Aliases"/> when it is missing.</summary>
    public string SensorId { get; set; } = "";
    public string? Label { get; set; }
    public string? Unit { get; set; }
    /// <summary>line | gauge | bar (visual only)</summary>
    public string Style { get; set; } = "line";
    public double? Min { get; set; }
    public double? Max { get; set; }
}

/// <summary>Layout of a dashboard tile: which live values it shows and how.</summary>
public sealed class DashboardConfig
{
    public List<DashboardItem> Items { get; set; } = [];
    public int WindowSec { get; set; } = 60;
    public bool CountUp { get; set; } = true;

    /// <summary>The default six-row dashboard (CPU · GPU · RAM · network · FPS) used by the editor and presets.</summary>
    public static DashboardConfig Default() => new()
    {
        Items =
        [
            new DashboardItem { SensorId = "cpu.usage.total", Label = "CPU", Unit = "%", Style = "line", Min = 0, Max = 100 },
            new DashboardItem { SensorId = "gpu.nv.0.load", Label = "GPU", Unit = "%", Style = "line", Min = 0, Max = 100 },
            new DashboardItem { SensorId = "gpu.nv.0.temp", Label = "GPU °C", Unit = "°C", Style = "gauge" },
            new DashboardItem { SensorId = "mem.load", Label = "RAM", Unit = "%", Style = "bar", Min = 0, Max = 100 },
            new DashboardItem { SensorId = "net.total.rx", Label = "NET", Unit = "B/s", Style = "line" },
            new DashboardItem { SensorId = "game.fps", Label = "FPS", Unit = "", Style = "line" },
        ],
    };
}

/// <summary>
/// Sensor-id resolution for the dashboard: hardware names differ per PC (NVIDIA vs AMD, LHM on/off), so the tile asks
/// by intent and the engine answers with the first id that actually exists in the running sensor catalogue.
/// </summary>
public static class DashboardSpec
{
    public static readonly Dictionary<string, string[]> Aliases = new(StringComparer.OrdinalIgnoreCase)
    {
        ["cpu"] = ["cpu.usage.total", "cpu.usage", "cpu.load"],
        ["cpuTemp"] = ["cpu.temp.package", "cpu.temp", "cpu.temp.max"],
        ["gpu"] = ["gpu.nv.0.load", "gpu.load", "gpu.amd.0.load"],
        ["gpuTemp"] = ["gpu.nv.0.temp", "gpu.temp", "gpu.amd.0.temp"],
        ["ram"] = ["mem.load", "mem.percent"],
        ["ramUsed"] = ["mem.used"],
        ["netRx"] = ["net.total.rx", "net.rx"],
        ["netTx"] = ["net.total.tx", "net.tx"],
        ["fps"] = ["game.fps", "presentmon.fps"],
        ["fpsLow"] = ["game.low1", "presentmon.low1"],
    };

    /// <summary>First alias that the catalogue contains; null when the PC cannot measure it (shown as N/A, never 0).</summary>
    public static string? Resolve(string intentOrId, IEnumerable<string> catalogueIds)
    {
        var set = catalogueIds as ISet<string> ?? catalogueIds.ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (Aliases.TryGetValue(intentOrId, out var list))
            foreach (var id in list) if (set.Contains(id)) return id;
        return set.Contains(intentOrId) ? intentOrId : null;
    }
}
