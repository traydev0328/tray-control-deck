using System.Text.Json.Nodes;

namespace TrayDeck.Core.Engine;

/// <summary>
/// v2.0.0 pure helpers shared by the engine and its unit tests: what a goodnight actually does, what a Wake-on-LAN
/// packet looks like, and how a clipboard preview is cut. Keeping these deterministic makes the one-tap features
/// testable without a PC, and the engine keeps using exactly these functions.
/// </summary>
public static class LivePlan
{
    public sealed record StepSpec(string Type, JsonObject Args);

    /// <summary>The ordered steps a goodnight request turns into. Empty options = nothing to do (reported, not faked).</summary>
    public static List<StepSpec> GoodnightSteps(bool mute, bool monitors, bool lockOn, int shutdownMin)
    {
        var steps = new List<StepSpec>();
        if (mute)
        {
            steps.Add(new StepSpec("audio.master.set", new JsonObject { ["value"] = 0 }));
            steps.Add(new StepSpec("audio.master.mute", new JsonObject { ["mode"] = "on" }));
        }
        if (monitors) steps.Add(new StepSpec("display.off", new JsonObject()));
        if (lockOn) steps.Add(new StepSpec("pc.lock", new JsonObject()));
        if (shutdownMin > 0) steps.Add(new StepSpec("pc.shutdown", new JsonObject { ["kind"] = "shutdown", ["inMinutes"] = Math.Clamp(shutdownMin, 1, 120) }));
        return steps;
    }

    public static string GoodnightLabel(bool mute, bool monitors, bool lockOn, int shutdownMin, bool english = false)
    {
        var parts = new List<string>();
        if (mute) parts.Add(english ? "audio off" : "소리 끔");
        if (monitors) parts.Add(english ? "monitors off" : "모니터 끔");
        if (lockOn) parts.Add(english ? "lock" : "잠금");
        if (shutdownMin > 0) parts.Add(english ? $"shutdown in {shutdownMin} min" : $"{shutdownMin}분 뒤 종료");
        return (english ? "Goodnight — " : "굿나잇 — ") + (parts.Count == 0 ? (english ? "nothing selected" : "실행할 항목이 없습니다") : string.Join(" · ", parts));
    }

    /// <summary>Accepts AA:BB:CC:DD:EE:FF, aa-bb-cc-dd-ee-ff and aabbccddeeff; returns the canonical upper-case form.</summary>
    public static string? NormalizeMac(string? mac)
    {
        if (string.IsNullOrWhiteSpace(mac)) return null;
        var hex = new string(mac.Where(Uri.IsHexDigit).ToArray()).ToUpperInvariant();
        if (hex.Length != 12) return null;
        return string.Join(':', Enumerable.Range(0, 6).Select(i => hex.Substring(i * 2, 2)));
    }

    /// <summary>The 102-byte magic packet: 6×0xFF then the MAC repeated 16 times. Null for an invalid address.</summary>
    public static byte[]? WolPacket(string? mac)
    {
        var canon = NormalizeMac(mac);
        if (canon is null) return null;
        var b = new byte[102];
        for (var i = 0; i < 6; i++) b[i] = 0xFF;
        var raw = canon.Split(':').Select(x => Convert.ToByte(x, 16)).ToArray();
        for (var i = 0; i < 16; i++) Array.Copy(raw, 0, b, 6 + i * 6, 6);
        return b;
    }

    /// <summary>Clipboard previews are cut on a word/codepoint boundary and never split a surrogate pair.</summary>
    public static string ClipPreview(string? text, int max = 120)
    {
        if (string.IsNullOrEmpty(text)) return "";
        var flat = text.Replace("\r\n", " ").Replace('\n', ' ').Replace('\r', ' ').Replace('\t', ' ');
        if (flat.Length <= max) return flat;
        var cut = max;
        if (char.IsHighSurrogate(flat[cut - 1])) cut--;
        return flat[..cut].TrimEnd() + "…";
    }
}
