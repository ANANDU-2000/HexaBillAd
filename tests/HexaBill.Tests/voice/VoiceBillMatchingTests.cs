using HexaBill.Api.Modules.VoiceBilling;

namespace HexaBill.Tests.Voice;

public class VoiceBillMatchingTests
{
    private static readonly VoiceCandidate[] Customers =
    {
        new(1, "Al Noor Supermarket", Array.Empty<string>()),
        new(2, "Al Noor 2 Supermarket", Array.Empty<string>()),
        new(3, "Bravo Mart", Array.Empty<string>()),
        new(4, "Zam Zam Trading LLC", Array.Empty<string>()),
    };

    private static readonly VoiceCandidate[] Products =
    {
        new(10, "Chicken Whole 1000g", new[] { "دجاج كامل", "CHK-1000" }, "CRTN"),
        new(11, "Chicken Breast 2kg", new[] { string.Empty, "CHK-B2" }, "CRTN"),
        new(12, "Frozen Peas 1kg", Array.Empty<string>(), "CRTN"),
        new(13, "Sunflower Oil 1.8L", Array.Empty<string>(), "PIECE"),
    };

    [Fact]
    public void ShopWordsAreIgnored_ButTwoSimilarShopsAreNeverGuessed()
    {
        var match = VoiceBillMatcher.Match("Al Noor shop", Customers);
        Assert.Equal(VoiceMatchStatus.Choose, match.Status);
        Assert.Contains(match.Choices, c => c.Id == 1);
        Assert.Contains(match.Choices, c => c.Id == 2);
        Assert.Equal(1, match.Choices[0].Id);
    }

    [Fact]
    public void UniqueName_IsMatched_ButASlipOnAShortNameAsksFirst()
    {
        var match = VoiceBillMatcher.Match("zamzam trading", Customers);
        Assert.Equal(VoiceMatchStatus.Matched, match.Status);
        Assert.Equal(4, Assert.Single(match.Choices).Id);

        // A slip on a short name is offered for one tap, not taken silently.
        var slip = VoiceBillMatcher.Match("brovo mart", Customers);
        Assert.Equal(VoiceMatchStatus.Choose, slip.Status);
        Assert.Equal(3, slip.Choices[0].Id);
    }

    [Fact]
    public void UnknownName_IsNotFound()
    {
        Assert.Equal(VoiceMatchStatus.NotFound, VoiceBillMatcher.Match("Lulu Hypermarket", Customers).Status);
        Assert.Equal(VoiceMatchStatus.NotFound, VoiceBillMatcher.Match("petti oil", new[] { Products[0], Products[2] }).Status);
        Assert.Equal(VoiceMatchStatus.NotFound, VoiceBillMatcher.Match("", Customers).Status);
    }

    [Fact]
    public void ShortProductWord_OffersChoices_NotAGuess()
    {
        var match = VoiceBillMatcher.Match("chicken", Products);
        Assert.Equal(VoiceMatchStatus.Choose, match.Status);
        Assert.Equal(new[] { 10, 11 }.OrderBy(x => x), match.Choices.Select(c => c.Id).OrderBy(x => x));
    }

    [Fact]
    public void ArabicName_AndSku_CanMatch()
    {
        Assert.Equal(10, VoiceBillMatcher.Match("دجاج كامل", Products).Choices[0].Id);
        Assert.Equal(VoiceMatchStatus.Matched, VoiceBillMatcher.Match("frozen peas", Products).Status);
    }

    [Fact]
    public void ChoicesAreCappedAtThree()
    {
        var many = Enumerable.Range(1, 8).Select(i => new VoiceCandidate(i, $"Rice Bag {i}", Array.Empty<string>())).ToArray();
        Assert.True(VoiceBillMatcher.Match("rice bag", many).Choices.Count <= VoiceBillMatcher.MaxChoices);
    }

    [Theory]
    [InlineData("box", "CRTN")]
    [InlineData("10 petti", "CRTN")]
    [InlineData("പെട്ടി", "CRTN")]
    [InlineData("किलो", "KG")]
    [InlineData("كيلو", "KG")]
    [InlineData("pcs", "PIECE")]
    [InlineData("ചാക്ക്", "BAG")]
    [InlineData("bottle", null)]
    [InlineData(null, null)]
    public void SpokenUnits_MapToStoredUnitCodes(string? spoken, string? expected) =>
        Assert.Equal(expected, VoiceBillText.UnitCode(spoken));
}
