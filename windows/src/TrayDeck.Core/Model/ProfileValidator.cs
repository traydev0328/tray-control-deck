using System.Text.RegularExpressions;
using TrayDeck.Core.I18n;

namespace TrayDeck.Core.Model;

public sealed record ValidationIssue(string Severity, string Path, string Message);

public static partial class ProfileValidator
{
    public const int MaxPages = 500, MaxTilesPerPage = 200, MaxTilesTotal = 10_000, MaxActions = 20_000, MaxGrid = 12;

    [GeneratedRegex("^[A-Za-z0-9._-]{1,64}$")] private static partial Regex IdRx();
    [GeneratedRegex("^[0-9a-f]{64}$")] public static partial Regex HashRx();
    [GeneratedRegex("^#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$")] private static partial Regex ColorRx();
    [GeneratedRegex("^pbkdf2-sha256\\$[0-9]{4,8}\\$[A-Za-z0-9+/=]{8,64}\\$[A-Za-z0-9+/=]{16,128}$")] private static partial Regex LockRx();

    public static List<ValidationIssue> Validate(Profile p, Func<string, bool>? assetExists = null)
    {
        var issues = new List<ValidationIssue>();
        void E(string path, string msg) => issues.Add(new("error", path, msg));
        void W(string path, string msg) => issues.Add(new("warning", path, msg));

        if (p.SchemaVersion != 1) E("schemaVersion", Loc.T("지원하지 않는 스키마 버전"));
        if (!IdRx().IsMatch(p.ProfileId)) E("profileId", Loc.T("잘못된 ID"));
        if (p.Pages.Count == 0) E("pages", Loc.T("페이지가 최소 1개 필요합니다"));
        if (p.Pages.Count > MaxPages) E("pages", Loc.F("페이지 수 상한 {p0} 초과", ("p0", MaxPages)));
        if (p.Pages.Sum(x => x.Tiles.Count) > MaxTilesTotal) E("pages", Loc.F("전체 타일 상한 {p0} 초과", ("p0", MaxTilesTotal)));
        if (p.Actions.Count > MaxActions) E("actions", Loc.T("액션 수 상한 초과"));

        var actionIds = new HashSet<string>();
        foreach (var a in p.Actions)
        {
            if (!IdRx().IsMatch(a.ActionId)) E($"actions[{a.ActionId}]", Loc.T("잘못된 액션 ID"));
            if (!actionIds.Add(a.ActionId)) E($"actions[{a.ActionId}]", Loc.T("중복 액션 ID"));
            if (ActionCatalog.Get(a.Type) is null) E($"actions[{a.ActionId}].type", Loc.F("알 수 없는 액션 종류 {p0}", ("p0", a.Type)));
        }
        var macroIds = p.Macros.Select(m => m.MacroId).ToHashSet();
        var pageIds = new HashSet<string>();
        var tileIds = new HashSet<string>();
        foreach (var pg in p.Pages)
        {
            var pp = $"pages[{pg.PageId}]";
            if (!IdRx().IsMatch(pg.PageId)) E(pp, Loc.T("잘못된 페이지 ID"));
            if (!pageIds.Add(pg.PageId)) E(pp, Loc.T("중복 페이지 ID"));
            if (pg.Grid.Columns is < 1 or > MaxGrid || pg.Grid.Rows is < 1 or > MaxGrid) E(pp + ".grid", Loc.F("격자는 1~{p0}", ("p0", MaxGrid)));
            if (pg.Tiles.Count > MaxTilesPerPage) E(pp, Loc.T("페이지 타일 상한 초과"));
            if (!BuiltinThemes.Ids.Contains(pg.ThemeId) && p.Themes.All(t => t.ThemeId != pg.ThemeId)) E(pp + ".themeId", Loc.T("존재하지 않는 테마"));
            if (pg.Background?.AssetHash is { } bh) CheckAsset(pp + ".background", bh);
            var occ = new string?[Math.Max(1, pg.Grid.Rows), Math.Max(1, pg.Grid.Columns)];
            foreach (var t in pg.Tiles)
            {
                var tp = $"{pp}.tiles[{t.TileId}]";
                if (!IdRx().IsMatch(t.TileId)) E(tp, Loc.T("잘못된 타일 ID"));
                if (!tileIds.Add(t.TileId)) E(tp, Loc.T("중복 타일 ID (프로필 전체에서 고유해야 함)"));
                if (!TileKinds.All.Contains(t.Kind)) E(tp, Loc.F("알 수 없는 타일 종류 {p0}", ("p0", t.Kind)));
                if (t.Label.Length > 80) E(tp, Loc.T("라벨이 너무 깁니다"));
                if (t.RowSpan < 1 || t.ColSpan < 1 || t.Row < 0 || t.Col < 0 || t.Row + t.RowSpan > pg.Grid.Rows || t.Col + t.ColSpan > pg.Grid.Columns)
                { E(tp, Loc.T("격자 범위를 벗어났습니다")); continue; }
                for (int r = t.Row; r < t.Row + t.RowSpan; r++)
                    for (int c = t.Col; c < t.Col + t.ColSpan; c++)
                    {
                        if (occ[r, c] is { } other) E(tp, Loc.F("타일 겹침: {p0}", ("p0", other)));
                        occ[r, c] = t.TileId;
                    }
                foreach (var (g, b) in t.Bindings)
                {
                    if (!GestureKeys.All.Contains(g)) E(tp, Loc.F("지원하지 않는 제스처 {p0}", ("p0", g)));
                    if (!actionIds.Contains(b.ActionId)) E($"{tp}.bindings.{g}", Loc.F("존재하지 않는 액션 {p0}", ("p0", b.ActionId)));
                }
                if (t.Haptic is { } hp)
                {
                    if (!TileHaptic.Patterns.Contains(hp.Pattern)) E(tp + ".haptic.pattern", Loc.T("진동 패턴은 none/light/short/double/heavy/tick/success/warning"));
                    if (!double.IsFinite(hp.Intensity) || hp.Intensity is < 0 or > 1) E(tp + ".haptic.intensity", Loc.T("진동 세기는 0~1"));
                }
                if (t.Lock is { } lk)
                {
                    if (!TileLock.Modes.Contains(lk.Mode)) E(tp + ".lock.mode", Loc.T("잠금 방식은 pin/biometric/both"));
                    if (lk.PinHash.Length > 0 && !LockRx().IsMatch(lk.PinHash)) E(tp + ".lock.pinHash", Loc.T("PIN 해시 형식이 올바르지 않습니다"));
                    if (lk.LockoutSec is < 0 or > 3600) E(tp + ".lock.lockoutSec", Loc.T("잠금 대기 시간는 0~3600초"));
                    if ((lk.Hint?.Length ?? 0) > 80) E(tp + ".lock.hint", Loc.T("잠금 안내는 80자까지"));
                    if (lk.PinHash.Length == 0 && lk.Mode != "biometric") W(tp + ".lock", Loc.T("PIN을 설정하지 않아 이 기기의 생체 인증만 사용합니다"));
                }
                if (t.Kind == TileKinds.Dashboard)
                {
                    var d = t.Dashboard ?? DashboardConfig.Default();
                    if (d.Items.Count is < 1 or > 8) E(tp + ".dashboard", Loc.T("계기판 항목은 1~8개"));
                    if (d.WindowSec is < 10 or > 600) E(tp + ".dashboard.windowSec", Loc.T("그래프 범위는 10초~10분"));
                    foreach (var it in d.Items)
                    {
                        if (string.IsNullOrWhiteSpace(it.SensorId) || it.SensorId.Length > 64) E(tp + ".dashboard.items", Loc.T("센서 ID가 필요합니다"));
                        if (it.Style is not ("line" or "gauge" or "bar")) E(tp + ".dashboard.items", Loc.T("그래프 모양은 line/gauge/bar"));
                        if ((it.Label?.Length ?? 0) > 24 || (it.Unit?.Length ?? 0) > 12) E(tp + ".dashboard.items", Loc.T("계기판 라벨/단위가 너무 깁니다"));
                        if (it.Min is { } mn && it.Max is { } mx && mx <= mn) E(tp + ".dashboard.items", Loc.T("최소값은 최대값보다 작아야 합니다"));
                    }
                }
                if (TileKinds.Controls.Contains(t.Kind) && t.Control is null) E(tp, Loc.T("컨트롤 설정이 필요합니다"));
                if (t.Control is { } cc && (cc.Max <= cc.Min || cc.Step < 0 || !double.IsFinite(cc.Min) || !double.IsFinite(cc.Max))) E(tp + ".control", Loc.T("범위가 잘못되었습니다"));
                if (t.Kind == TileKinds.Sensor && (t.Sensor is null || t.Sensor.SensorIds.Count == 0)) E(tp, Loc.T("센서를 선택해 주세요"));
                if (t.Kind == TileKinds.Video && t.Media?.AssetHash is null) E(tp, Loc.T("영상 파일이 필요합니다"));
                if (t.Media?.AssetHash is { } mh) CheckAsset(tp + ".media", mh);
                if (TileKinds.Widgets.Contains(t.Kind)) ValidateWidget(t, tp, E, CheckAsset, actionIds);
                if (t.Media?.PosterHash is { } ph) CheckAsset(tp + ".media.poster", ph);
                if (t.Style.ImageHash is { } ih) CheckAsset(tp + ".style.image", ih);
                if (t.IconRef is { } ir && ir.StartsWith("asset:")) CheckAsset(tp + ".iconRef", ir[6..]);
                foreach (var col in new[] { t.Style.Accent, t.Style.Background, t.Style.Foreground, t.Style.Background2, t.Style.BorderColor })
                    if (col != null && !ColorRx().IsMatch(col)) E(tp + ".style", Loc.F("잘못된 색상 {p0}", ("p0", col)));
                var st = t.Style;
                if (st.GradientAngle is < 0 or > 360 || st.BorderWidth is < -1 or > 12 || st.Radius is < -1 or > 64 || st.IconScale is < 0.3 or > 2 || st.FontWeight is < 100 or > 900)
                    E(tp + ".style", Loc.T("각도 0~360, 테두리 -1~12, 모서리 -1~64, 아이콘 0.3~2, 굵기 100~900"));
                if (st.LabelPos is not ("center" or "top" or "bottom")) E(tp + ".style.labelPos", Loc.T("라벨 위치는 center/top/bottom"));
                if ((st.Badge?.Length ?? 0) > 8) E(tp + ".style.badge", Loc.T("배지는 8자까지"));
                if (st.Press != null && !Presses.Contains(st.Press)) W(tp + ".style.press", Loc.F("'{p0}'은(는) 기본 렌더러가 모르는 터치 효과입니다", ("p0", st.Press)));
                if (st.Idle != null && !Idles.Contains(st.Idle)) W(tp + ".style.idle", Loc.F("'{p0}'은(는) 기본 렌더러가 모르는 대기 모션입니다", ("p0", st.Idle)));
                if (st.States != null)
                    foreach (var (sk, sv) in st.States)
                    {
                        if (sk is not ("ACTIVE" or "FAILED" or "RUNNING")) E(tp + ".style.states", Loc.F("알 수 없는 상태 {p0}", ("p0", sk)));
                        foreach (var col in new[] { sv.Accent, sv.Background }) if (col != null && !ColorRx().IsMatch(col)) E(tp + ".style.states", Loc.F("잘못된 색상 {p0}", ("p0", col)));
                        if ((sv.Label?.Length ?? 0) > 80) E(tp + ".style.states", Loc.T("상태 라벨이 너무 깁니다"));
                    }
            }
        }
        if (!pageIds.Contains(p.HomePageId)) E("homePageId", Loc.T("홈 페이지가 존재하지 않습니다"));
        foreach (var a in p.Actions.Where(a => a.Type == "deck.page"))
        {
            var target = a.Args["pageId"]?.ToString();
            if (target is not (null or "home" or "next" or "prev") && !pageIds.Contains(target)) W($"actions[{a.ActionId}]", Loc.F("이동할 페이지 {p0} 없음", ("p0", target)));
        }
        foreach (var a in p.Actions.Where(a => a.Type is "macro.run" or "macro.cancel"))
            if (a.Args["macroId"]?.ToString() is { } mid && !macroIds.Contains(mid)) E($"actions[{a.ActionId}]", Loc.F("존재하지 않는 매크로 {p0}", ("p0", mid)));
        foreach (var m in p.Macros)
            if (MacroGraph.FindCycle(p, m.MacroId) is { } cyc) E($"macros[{m.MacroId}]", Loc.T("매크로 순환 참조: ") + string.Join(" → ", cyc));
        foreach (var r in p.Rules)
            foreach (var ra in r.Actions)
            {
                if (ra.Type == "deck.page.select" && (ra.PageId is null || !pageIds.Contains(ra.PageId))) E($"rules[{r.RuleId}]", Loc.T("규칙의 페이지가 없습니다"));
                if (ra.Type == "action.run" && (ra.ActionId is null || !actionIds.Contains(ra.ActionId))) E($"rules[{r.RuleId}]", Loc.T("규칙의 액션이 없습니다"));
                if (ra.Type == "macro.run" && (ra.MacroId is null || !macroIds.Contains(ra.MacroId))) E($"rules[{r.RuleId}]", Loc.T("규칙의 매크로가 없습니다"));
            }
        ValidateThemes(p, E, W, CheckAsset);
        if (!BuiltinThemes.Ids.Contains(p.Ambient.ThemeId) && p.Themes.All(t => t.ThemeId != p.Ambient.ThemeId)) W("ambient.themeId", Loc.T("대기 화면 테마가 없어 기본 테마로 표시됩니다"));
        foreach (var h in p.Ambient.PhotoHashes) CheckAsset("ambient.photos", h);
        if (p.Ambient.VideoHash is { } vh) CheckAsset("ambient.video", vh);
        return issues;

        void CheckAsset(string path, string hash)
        {
            if (!HashRx().IsMatch(hash)) E(path, Loc.T("잘못된 자산 해시"));
            else if (assetExists != null && !assetExists(hash)) E(path, Loc.T("자산 파일이 저장소에 없습니다"));
        }
    }

    private static void ValidateWidget(Tile t, string tp, Action<string, string> E, Action<string, string> checkAsset, HashSet<string> actionIds)
    {
        var w = t.Widget ?? new WidgetConfig();
        switch (t.Kind)
        {
            case TileKinds.Timer:
                if (w.TimerMode is not (null or "countdown" or "stopwatch" or "pomodoro")) E(tp + ".widget.timerMode", Loc.T("타이머 방식은 countdown/stopwatch/pomodoro"));
                if (w.DurationSec is < 1 or > 86_400) E(tp + ".widget", Loc.T("타이머 시간은 1초~24시간"));
                if (w.WorkMin is < 1 or > 240 || w.BreakMin is < 1 or > 120 || w.LongBreakMin is < 1 or > 180 || w.Rounds is < 1 or > 12) E(tp + ".widget", Loc.T("포모도로 설정 범위 오류"));
                if (w.OnFinishActionId is { } a && !actionIds.Contains(a)) E(tp + ".widget.onFinishActionId", Loc.F("존재하지 않는 액션 {p0}", ("p0", a)));
                break;
            case TileKinds.Note:
                if ((w.Text?.Length ?? 0) > 4000) E(tp + ".widget.text", Loc.T("메모는 4000자까지"));
                break;
            case TileKinds.Slideshow:
                if (w.AssetHashes.Count == 0) E(tp + ".widget", Loc.T("사진을 1장 이상 선택해 주세요"));
                if (w.AssetHashes.Count > 200) E(tp + ".widget", Loc.T("사진은 200장까지"));
                if (w.IntervalSec is < 2 or > 3600) E(tp + ".widget.intervalSec", Loc.T("간격은 2초~1시간"));
                foreach (var h in w.AssetHashes) checkAsset(tp + ".widget.assets", h);
                break;
            case TileKinds.Calendar:
                if (w.FirstDay is not (0 or 1)) E(tp + ".widget.firstDay", Loc.T("주 시작은 0(일) 또는 1(월)"));
                break;
        }
    }

    public const int MaxThemes = 300;
    /// <summary>Known effect/style names. Unknown names are allowed (forks may add renderers) but produce a warning, and
    /// renderers fall back to a safe default for names they do not implement.</summary>
    public static readonly HashSet<string> FxBackgrounds = ["none", "aurora", "stars", "warp", "particles", "web", "grid", "matrix", "rain", "snow", "sakura", "embers", "bubbles", "waves", "hex", "circuit", "nebula", "lightning", "plasma", "bokeh", "fireflies", "sunset", "glitch", "topo"],
        FxOverlays = ["none", "scanlines", "vignette", "noise", "crt", "halftone"],
        TileSurfaces = ["solid", "glass", "gradient", "outline", "neon", "holo", "metal", "paper", "comic"],
        TileShapes = ["rounded", "pill", "cut", "sharp", "blob"],
        IconStyles = ["tint", "glow", "duotone", "mono"],
        Presses = ["scale", "ripple", "burst", "shockwave", "glitch", "web", "spark", "pixel"],
        Idles = ["none", "float", "breathe", "shimmer", "scan", "pulse"],
        Transitions = ["slide", "fade", "spring", "flip", "parallax", "zoom", "cube", "glitch"],
        Fonts = ["system", "rounded", "mono", "condensed", "serif", "display"];

    private static void ValidateThemes(Profile p, Action<string, string> E, Action<string, string> W, Action<string, string> checkAsset)
    {
        if (p.Themes.Count > MaxThemes) E("themes", Loc.F("테마 수 상한 {p0} 초과", ("p0", MaxThemes)));
        var seen = new HashSet<string>();
        foreach (var t in p.Themes) ValidateTheme(t, $"themes[{t.ThemeId}]", E, W, checkAsset, seen);
    }

    /// <summary>Validates one theme (also used for .traytheme import). Never throws.</summary>
    public static void ValidateTheme(ThemeDef t, string tp, Action<string, string> E, Action<string, string> W, Action<string, string>? checkAsset = null, HashSet<string>? seen = null)
    {
        if (!IdRx().IsMatch(t.ThemeId ?? "")) E(tp, Loc.T("잘못된 테마 ID (영문·숫자·._- 1~64자)"));
        else if (seen != null && !seen.Add(t.ThemeId)) E(tp, Loc.T("중복 테마 ID"));
        if (string.IsNullOrWhiteSpace(t.Name) || t.Name.Length > 60) E(tp + ".name", Loc.T("테마 이름은 1~60자"));
        if (t.FormatVersion is < 1 or > 2) W(tp + ".formatVersion", Loc.T("이 버전이 모르는 테마 형식입니다 (알 수 없는 항목은 무시)"));
        if ((t.Description?.Length ?? 0) > 500 || (t.Author?.Length ?? 0) > 80 || t.Tags.Count > 20 || t.Tags.Any(x => x.Length > 24)) E(tp, Loc.T("설명/작성자/태그가 너무 깁니다"));
        var k = t.Tokens;
        foreach (var (name, c) in new[] { ("background", k.Background), ("surface", k.Surface), ("surfaceAlt", k.SurfaceAlt), ("text", k.Text), ("textDim", k.TextDim), ("accent", k.Accent), ("accent2", k.Accent2), ("accent3", k.Accent3), ("success", k.Success), ("warning", k.Warning), ("danger", k.Danger) })
            if (c != null && !ColorRx().IsMatch(c)) E($"{tp}.tokens.{name}", Loc.F("잘못된 색상 {p0} (#RRGGBB 또는 #RRGGBBAA)", ("p0", c)));
        if (k.Radius is < 0 or > 48 || k.Spacing is < 0 or > 32 || k.FontScale is < 0.6 or > 2 || k.Shadow is < 0 or > 5) E(tp + ".tokens", "radius 0~48, spacing 0~32, fontScale 0.6~2, shadow 0~5");
        var m = t.Motion;
        if (m.DurationMs is < 0 or > 1200 || m.PressScale is < 0.8 or > 1) E(tp + ".motion", "durationMs 0~1200, pressScale 0.8~1");
        var f = t.Fx;
        if (!double.IsFinite(f.Intensity) || f.Intensity is < 0 or > 1 || !double.IsFinite(f.Speed) || f.Speed is < 0 or > 4 || f.AssetDim is < 0 or > 0.95) E(tp + ".fx", "intensity 0~1, speed 0~4, assetDim 0~0.95");
        if (f.Colors.Count > 8) E(tp + ".fx.colors", Loc.T("효과 색상은 최대 8개"));
        foreach (var c in f.Colors) if (!ColorRx().IsMatch(c)) E(tp + ".fx.colors", Loc.F("잘못된 색상 {p0}", ("p0", c)));
        if (f.AssetHash is { } ah) checkAsset?.Invoke(tp + ".fx.asset", ah);
        if (t.Tile.Border is < 0 or > 6 || t.Tile.Blur is < 0 or > 40) E(tp + ".tile", "border 0~6, blur 0~40");
        void Known(string path, string v, HashSet<string> set) { if (!set.Contains(v)) W(path, Loc.F("'{p0}'은(는) 기본 렌더러가 모르는 값이라 기본값으로 표시됩니다", ("p0", v))); }
        Known(tp + ".fx.background", f.Background, FxBackgrounds); Known(tp + ".fx.overlay", f.Overlay, FxOverlays);
        Known(tp + ".tile.surface", t.Tile.Surface, TileSurfaces); Known(tp + ".tile.shape", t.Tile.Shape, TileShapes); Known(tp + ".tile.iconStyle", t.Tile.IconStyle, IconStyles);
        Known(tp + ".motion.press", m.Press, Presses); Known(tp + ".motion.idle", m.Idle, Idles); Known(tp + ".motion.pageTransition", m.PageTransition, Transitions);
        Known(tp + ".tokens.font", k.Font, Fonts);
        if (t.Extra is { Count: > 0 } x && System.Text.Json.JsonSerializer.Serialize(x).Length > 64 * 1024) E(tp, Loc.T("확장 필드가 너무 큽니다 (64KiB)"));
    }

    public static HashSet<string> CollectAssetHashes(Profile p)
    {
        var s = new HashSet<string>();
        void Add(string? h) { if (h != null && HashRx().IsMatch(h)) s.Add(h); }
        foreach (var pg in p.Pages)
        {
            Add(pg.Background?.AssetHash);
            foreach (var t in pg.Tiles)
            {
                Add(t.Media?.AssetHash); Add(t.Media?.PosterHash); Add(t.Style.ImageHash);
                if (t.Widget != null) foreach (var h in t.Widget.AssetHashes) Add(h);
                if (t.IconRef?.StartsWith("asset:") == true) Add(t.IconRef[6..]);
                if (t.Style.States != null) foreach (var st in t.Style.States.Values) if (st.IconRef?.StartsWith("asset:") == true) Add(st.IconRef[6..]);
            }
        }
        foreach (var h in p.Ambient.PhotoHashes) Add(h);
        Add(p.Ambient.VideoHash);
        foreach (var t in p.Themes) Add(t.Fx.AssetHash);
        return s;
    }
}

public static class MacroGraph
{
    /// <summary>Returns a cycle path if macro (transitively) calls itself via macro steps or macro.run actions.</summary>
    public static List<string>? FindCycle(Profile p, string start)
    {
        var byId = p.Macros.ToDictionary(m => m.MacroId);
        var actions = p.Actions.ToDictionary(a => a.ActionId);
        var stack = new List<string>();
        var done = new HashSet<string>();
        List<string>? Dfs(string id)
        {
            if (stack.Contains(id)) return [.. stack.SkipWhile(x => x != id), id];
            if (done.Contains(id) || !byId.TryGetValue(id, out var m)) return null;
            stack.Add(id);
            foreach (var callee in Callees(m.Steps))
                if (Dfs(callee) is { } c) return c;
            stack.RemoveAt(stack.Count - 1);
            done.Add(id);
            return null;
        }
        IEnumerable<string> Callees(IEnumerable<MacroStep>? steps)
        {
            if (steps is null) yield break;
            foreach (var s in steps)
            {
                if (s.Kind == StepKinds.Macro && s.MacroId != null) yield return s.MacroId;
                var act = s.Inline ?? (s.ActionId != null && actions.TryGetValue(s.ActionId, out var a) ? a : null);
                if (act?.Type == "macro.run" && act.Args["macroId"]?.ToString() is { } mid) yield return mid;
                foreach (var x in Callees(s.Then).Concat(Callees(s.Else)).Concat(Callees(s.Body))) yield return x;
            }
        }
        return Dfs(start);
    }
}
