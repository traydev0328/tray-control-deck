using System.Security.Cryptography;
using System.Text;
using TrayDeck.Core.Model;

namespace TrayDeck.Core.Security;

/// <summary>
/// PIN gate for dangerous deck buttons (v1.6.0).
///
/// The PIN itself is never stored: the profile carries <c>pbkdf2-sha256$iterations$salt$hash</c>, which the tablet
/// verifies locally with the same parameters through WebCrypto before it sends the action. The engine also refuses a
/// locked tile's action unless the device says the gate was passed (<c>confirmed=true</c>), so a stray tap on a
/// shutdown button — or a script that replays an invoke without the gate — does not reach the PC.
///
/// This is a local gate against accidental or unauthorised fingers on the tablet. It is not a boundary against a
/// rooted device that edits its own app data; the engine's confirmation + countdown remains the authoritative guard.
/// </summary>
public static class PinLock
{
    public const int DefaultIterations = 120_000;
    public const int MinPinLength = 4;
    public const int MaxPinLength = 12;
    public const int SaltBytes = 16;
    public const int HashBytes = 32;

    public static bool IsAcceptablePin(string? pin) =>
        !string.IsNullOrEmpty(pin) && pin.Length is >= MinPinLength and <= MaxPinLength && pin.All(char.IsAsciiDigit);

    /// <summary>Creates the stored form <c>pbkdf2-sha256$iterations$salt$hash</c>.</summary>
    public static string Hash(string pin, int iterations = DefaultIterations, byte[]? salt = null)
    {
        if (!IsAcceptablePin(pin)) throw new ArgumentException("PIN must be 4–12 digits", nameof(pin));
        salt ??= RandomNumberGenerator.GetBytes(SaltBytes);
        var hash = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(pin), salt, iterations, HashAlgorithmName.SHA256, HashBytes);
        return $"pbkdf2-sha256${iterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}";
    }

    /// <summary>Verifies a PIN against the stored form. Never throws; a malformed record is simply "no match".</summary>
    public static bool Verify(string? pin, string? stored)
    {
        if (string.IsNullOrEmpty(pin) || string.IsNullOrEmpty(stored)) return false;
        try
        {
            var parts = stored.Split('$');
            if (parts.Length != 4 || parts[0] != "pbkdf2-sha256") return false;
            if (!int.TryParse(parts[1], out var iterations) || iterations is < 1_000 or > 1_000_000) return false;
            var salt = Convert.FromBase64String(parts[2]);
            var expected = Convert.FromBase64String(parts[3]);
            if (salt.Length is < 8 or > 64 || expected.Length is < 16 or > 128) return false;
            var actual = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(pin), salt, iterations, HashAlgorithmName.SHA256, expected.Length);
            return CryptographicOperations.FixedTimeEquals(actual, expected);
        }
        catch { return false; }
    }

    /// <summary>True when this tile must ask for its gate before any of its bindings run.</summary>
    public static bool RequiresGate(Tile tile, Profile profile)
    {
        if (tile.Lock is not { } lk) return false;
        if (lk.Mode is not ("pin" or "biometric" or "both")) return false;
        // A lock with no PIN and no usable biometric source would be an unopenable button; treat it as unlocked.
        return lk.PinHash.Length > 0 || lk.Mode is "biometric" or "both";
    }

    /// <summary>Risk rank used by the editor's "auto-lock risky buttons" helper: 0 low, 1 medium, 2 high.</summary>
    public static int RiskRank(string? risk) => risk switch { RiskClass.High => 2, RiskClass.Medium => 1, _ => 0 };
}

/// <summary>Sliding lockout shared by the engine's own checks and the tests (device-side throttling is in app.js + Kotlin).</summary>
public sealed class PinThrottle(int maxFailures = 5, TimeSpan? lockout = null)
{
    private readonly Dictionary<string, (int failures, DateTime until, uint generation)> _state = new(StringComparer.Ordinal);
    private readonly TimeSpan _lockout = lockout ?? TimeSpan.FromSeconds(60);
    private readonly object _gate = new();

    public (bool allowed, int remaining) Check(string key, DateTime nowUtc)
    {
        lock (_gate)
        {
            if (!_state.TryGetValue(key, out var s)) return (true, maxFailures);
            if (s.until > nowUtc) return (false, 0);
            return (true, Math.Max(0, maxFailures - s.failures));
        }
    }

    public (bool ok, int remainingFailures, TimeSpan lockoutLeft) Submit(string key, bool success, DateTime nowUtc)
    {
        lock (_gate)
        {
            _state.TryGetValue(key, out var s);
            if (s.until > nowUtc) return (false, 0, s.until - nowUtc);
            if (success) { _state.Remove(key); return (true, maxFailures, TimeSpan.Zero); }
            var failures = s.failures + 1;
            var until = failures >= maxFailures ? nowUtc + _lockout : DateTime.MinValue;
            _state[key] = (failures >= maxFailures ? 0 : failures, until, s.generation);
            return (false, Math.Max(0, maxFailures - (failures >= maxFailures ? 0 : failures)), until > nowUtc ? until - nowUtc : TimeSpan.Zero);
        }
    }
}
