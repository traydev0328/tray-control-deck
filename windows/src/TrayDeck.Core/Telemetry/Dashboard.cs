using TrayDeck.Core.Model;

namespace TrayDeck.Core.Telemetry;

/// <summary>One row of the live PC dashboard tile, already resolved to a sensor this PC actually has.</summary>
public sealed record DashboardRow(
    string SensorId, string? Label, string? Unit, string Style, double? Min, double? Max,
    double? Value, string Status, string? Text, IReadOnlyList<(long Ts, double? Value)> Series);

/// <summary>
/// Builds the live dashboard tile content (v1.6.0) from the running sensor hub.
///
/// "null is not zero": a sensor the PC cannot measure comes back with its real status and a null value, so the tile
/// draws "N/A"/"권한 필요" instead of a flat line at 0. A configured sensor id that this machine does not have is
/// resolved through <see cref="DashboardSpec.Aliases"/>; when nothing matches, the row is reported as UNAVAILABLE.
/// </summary>
public static class DeckDashboard
{
    /// <summary>60 s of 1 Hz samples is the default graph window; the ring buffer already keeps 15 minutes.</summary>
    public const int DefaultWindowSec = 60;
    public const int MaxRows = 8;

    public static List<DashboardRow> Build(
        DashboardConfig? config,
        IEnumerable<SensorInfo> catalog,
        Func<string, int, IReadOnlyList<SensorSample>> history,
        Func<string, SensorSample?> latest)
    {
        var cfg = config is { Items.Count: > 0 } ? config : DashboardConfig.Default();
        var byId = catalog.ToDictionary(c => c.SensorId, c => c, StringComparer.OrdinalIgnoreCase);
        var rows = new List<DashboardRow>();
        foreach (var item in cfg.Items.Take(MaxRows))
        {
            var resolved = DashboardSpec.Resolve(item.SensorId, byId.Keys);
            var style = item.Style is "line" or "gauge" or "bar" ? item.Style : "line";
            if (resolved is null)
            {
                rows.Add(new DashboardRow(item.SensorId, item.Label ?? item.SensorId, item.Unit, style, item.Min, item.Max, null, "UNSUPPORTED", null, []));
                continue;
            }
            var info = byId[resolved];
            var current = latest(resolved);
            var window = Math.Clamp(cfg.WindowSec is < 10 or > 600 ? DefaultWindowSec : cfg.WindowSec, 10, 600);
            var samples = history(resolved, window);
            var series = samples.Select(s => (s.Ts, s.Value)).ToList();
            var status = current?.Status switch
            {
                null => "UNAVAILABLE",
                SensorStatus.OK => "OK",
                var s => s.Value.ToString()
            };
            // A sensor that is healthy but has never produced a number is still "not measured" for this row.
            if (status == "OK" && current?.Value is null) status = current?.Text is { Length: > 0 } ? "OK" : "UNAVAILABLE";
            rows.Add(new DashboardRow(
                resolved, item.Label ?? info.Name, item.Unit ?? info.Unit, style,
                item.Min, item.Max, current?.Value, status, current?.Text, series));
        }
        return rows;
    }
}
