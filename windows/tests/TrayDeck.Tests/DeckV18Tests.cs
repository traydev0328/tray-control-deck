using System.Text.Json.Nodes;
using TrayDeck.Core.Engine;
using TrayDeck.Core.Model;
using TrayDeck.Core.Network;
using TrayDeck.Core.Platform;
using TrayDeck.Core.Protocol;

namespace TrayDeck.Tests;

/// <summary>
/// v2.0.0 behaviour that can be proved without a PC: the goodnight plan, Wake-on-LAN packet building, clipboard
/// previews, the trackpad input budget, the new protocol surface and the action catalogue. The platform calls those
/// plans drive are covered by the engine's own tests (DevHost) and by the real-device checks in evidence/v2.0.0.
/// </summary>
public sealed class DeckV18Tests
{
    // ── one-tap goodnight ──
    [Fact]
    public void GoodnightMutesMonitorsAndLocksInOrder()
    {
        var steps = LivePlan.GoodnightSteps(mute: true, monitors: true, lockOn: true, shutdownMin: 0);
        Assert.Equal(["audio.master.set", "audio.master.mute", "display.off", "pc.lock"], steps.Select(s => s.Type).ToArray());
        Assert.Equal(0, steps[0].Args["value"]!.GetValue<int>());
        Assert.Equal("on", steps[1].Args["mode"]!.GetValue<string>());
    }

    [Fact]
    public void GoodnightAddsScheduledShutdownLast()
    {
        var steps = LivePlan.GoodnightSteps(true, false, false, 30);
        Assert.Equal(3, steps.Count);
        Assert.Equal("pc.shutdown", steps[^1].Type);
        Assert.Equal(30, steps[^1].Args["inMinutes"]!.GetValue<int>());
        Assert.Equal("shutdown", steps[^1].Args["kind"]!.GetValue<string>());
    }

    [Fact]
    public void GoodnightClampsShutdownAndKeepsEmptyPlanEmpty()
    {
        var steps = LivePlan.GoodnightSteps(false, false, false, 500);
        Assert.Single(steps);
        Assert.Equal(120, steps[0].Args["inMinutes"]!.GetValue<int>());
        Assert.Empty(LivePlan.GoodnightSteps(false, false, false, 0));
    }

    [Fact]
    public void GoodnightLabelSaysWhatItDoes()
    {
        Assert.Contains("소리 끔", LivePlan.GoodnightLabel(true, false, false, 0));
        Assert.Contains("실행할 항목이 없습니다", LivePlan.GoodnightLabel(false, false, false, 0));
        Assert.Contains("shutdown in 10 min", LivePlan.GoodnightLabel(true, true, true, 10, english: true));
    }

    // ── Wake-on-LAN ──
    [Theory]
    [InlineData("D8:BB:C1:12:34:56", "D8:BB:C1:12:34:56")]
    [InlineData("d8-bb-c1-12-34-56", "D8:BB:C1:12:34:56")]
    [InlineData("d8bbc1123456", "D8:BB:C1:12:34:56")]
    [InlineData(" d8:bb:c1:12:34:56 ", "D8:BB:C1:12:34:56")]
    public void MacAddressesAreNormalised(string input, string expected) => Assert.Equal(expected, LivePlan.NormalizeMac(input));

    [Theory]
    [InlineData("")]
    [InlineData("not-a-mac")]
    [InlineData("D8:BB:C1:12:34")]
    [InlineData("D8:BB:C1:12:34:56:78")]
    [InlineData("GG:BB:C1:12:34:56")]
    public void InvalidMacAddressesAreRejected(string input) => Assert.Null(LivePlan.NormalizeMac(input));

    [Fact]
    public void WolPacketIsSixFFThenTheMacSixteenTimes()
    {
        var p = LivePlan.WolPacket("d8-bb-c1-12-34-56");
        Assert.NotNull(p);
        Assert.Equal(102, p!.Length);
        Assert.All(p.Take(6), b => Assert.Equal(0xFF, b));
        for (var i = 0; i < 16; i++)
            Assert.Equal([0xD8, 0xBB, 0xC1, 0x12, 0x34, 0x56], p.Skip(6 + i * 6).Take(6).ToArray());
        Assert.Null(LivePlan.WolPacket("nope"));
    }

    // ── clipboard preview ──
    [Fact]
    public void ClipPreviewFlattensNewlinesAndCutsLongText()
    {
        Assert.Equal("a b c", LivePlan.ClipPreview("a\r\nb\nc"));
        var longText = new string('x', 200);
        var cut = LivePlan.ClipPreview(longText, 40);
        Assert.Equal(41, cut.Length); // 40 + the ellipsis
        Assert.EndsWith("…", cut);
    }

    [Fact]
    public void ClipPreviewNeverSplitsASurrogatePair()
    {
        var emoji = "😀"; // surrogate pair
        var text = new string('a', 9) + emoji;
        var cut = LivePlan.ClipPreview(text, 10);
        Assert.Equal(new string('a', 9) + "…", cut);
    }

    [Fact]
    public void ClipPreviewKeepsShortTextAsIs() => Assert.Equal("hello", LivePlan.ClipPreview("hello", 40));

    // ── trackpad input budget ──
    [Fact]
    public void PointerBudgetAllowsTheBurstThenStops()
    {
        var budget = new SlidingBudget(20, TimeSpan.FromSeconds(1));
        for (var i = 0; i < 20; i++) Assert.True(budget.TryTake());
        Assert.False(budget.TryTake());
        Assert.False(budget.TryTake());
    }

    [Fact]
    public void PointerBudgetRefillsAfterTheWindow()
    {
        var budget = new SlidingBudget(2, TimeSpan.FromMilliseconds(120));
        Assert.True(budget.TryTake());
        Assert.True(budget.TryTake());
        Assert.False(budget.TryTake());
        Thread.Sleep(180);
        Assert.True(budget.TryTake());
    }

    // ── protocol + catalogue surface ──
    [Fact]
    public void LiveRequestIsAClientMessageAndItsPushesAreDistinct()
    {
        Assert.Contains(MessageTypes.LiveRequest, MessageTypes.ClientToServer);
        var names = new[] { MessageTypes.LiveRequest, MessageTypes.LiveResult, MessageTypes.ForegroundState, MessageTypes.ClipboardState, MessageTypes.MixerState, MessageTypes.ScreenFrame };
        Assert.Equal(names.Length, names.Distinct().Count());
        Assert.DoesNotContain(MessageTypes.ForegroundState, MessageTypes.ClientToServer);
        Assert.DoesNotContain(MessageTypes.ScreenFrame, MessageTypes.ClientToServer);
    }

    [Fact]
    public void ActionCatalogHasGoodnightAndNoDuplicateTypes()
    {
        var types = ActionCatalog.All.Select(a => a.Type).ToList();
        Assert.Contains("system.goodnight", types);
        Assert.Contains("system.goodmorning", types);
        Assert.Equal(types.Count, types.Distinct().Count());
        var goodnight = ActionCatalog.All.First(a => a.Type == "system.goodnight");
        Assert.Equal(RiskClass.Medium, goodnight.Risk);
        Assert.Contains("shutdownMin", goodnight.ArgsHint);
    }

    [Fact]
    public void ForegroundInfoKnowsWhenItHasSomethingToMatch()
    {
        Assert.False(ForegroundWindowInfo.Unknown.Known);
        Assert.True(new ForegroundWindowInfo("Code", 42, "deck.js — Visual Studio Code").Known);
        Assert.True(new ForegroundWindowInfo(null, null, "Untitled").Known);
    }

    [Fact]
    public void GoodnightStepsAreJsonSerialisableForTheDeck()
    {
        var steps = LivePlan.GoodnightSteps(true, true, true, 5);
        var arr = new JsonArray(steps.Select(s => (JsonNode)new JsonObject { ["type"] = s.Type, ["args"] = s.Args.DeepClone() }).ToArray());
        var text = arr.ToJsonString();
        Assert.Contains("pc.shutdown", text);
        var round = JsonNode.Parse(text)!.AsArray();
        Assert.Equal(5, round.Count);
        Assert.Equal("pc.shutdown", round[^1]!["type"]!.GetValue<string>());
    }
}
