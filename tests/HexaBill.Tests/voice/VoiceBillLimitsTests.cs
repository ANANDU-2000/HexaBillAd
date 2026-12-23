using HexaBill.Api.Modules.VoiceBilling;

namespace HexaBill.Tests.Voice;

public class VoiceBillLimitsTests
{
    [Fact]
    public void MonthAndDay_AreCountedInUaeTime()
    {
        // 21:30 UTC on Jan 31 is already Feb 1 in the UAE.
        var utc = new DateTime(2027, 1, 31, 21, 30, 0, DateTimeKind.Utc);
        Assert.Equal("2027-02", VoiceClock.MonthKey(utc));
        Assert.Equal(new DateOnly(2027, 2, 1), VoiceClock.Day(utc));
        Assert.Equal(new DateOnly(2027, 3, 1), VoiceClock.NextMonthStart(utc));

        var before = new DateTime(2027, 1, 31, 19, 59, 0, DateTimeKind.Utc);
        Assert.Equal("2027-01", VoiceClock.MonthKey(before));
        Assert.Equal(new DateOnly(2027, 2, 1), VoiceClock.NextMonthStart(before));
    }

    [Fact]
    public void Snapshot_BlocksAtTheCapPlusThisMonthsRaise()
    {
        var reset = new DateOnly(2027, 2, 1);
        Assert.True(new VoiceUsageSnapshot(3000, 3000, 0, reset).Blocked);
        var raised = new VoiceUsageSnapshot(3000, 3000, 1000, reset);
        Assert.False(raised.Blocked);
        Assert.Equal(1000, raised.Remaining);
        Assert.Equal(0, new VoiceUsageSnapshot(5000, 3000, 0, reset).Remaining);
    }

    [Fact]
    public void Caps_ParseIgnoresBadEntries()
    {
        var caps = VoiceBillingCaps.Parse("{\"12\":4000,\"x\":5,\"-3\":10,\"14\":-1,\"15\":0}");
        Assert.Equal(4000, caps[12]);
        Assert.Equal(0, caps[15]);
        Assert.Equal(2, caps.Count);
        Assert.Empty(VoiceBillingCaps.Parse("not json"));
        Assert.Empty(VoiceBillingCaps.Parse(null));
    }

    [Fact]
    public void ModelList_RefusesFreeModels()
    {
        var options = new VoiceBillingOptions { Models = "google/gemini-3.1-flash-lite, some/model:free ,google/gemini-3.1-flash-lite" };
        Assert.Equal(new[] { "google/gemini-3.1-flash-lite" }, options.ModelList());
    }

    [Fact]
    public void DuplicateSignature_IgnoresLineOrderAndUnitCase_ButNotQuantity()
    {
        var a = VoiceBillService.Signature(new[] { (10, 10m, (string?)"crtn"), (12, 5m, (string?)null) });
        var b = VoiceBillService.Signature(new[] { (12, 5.000m, (string?)"CRTN"), (10, 10m, (string?)"CRTN") });
        var c = VoiceBillService.Signature(new[] { (12, 5m, (string?)"CRTN"), (10, 11m, (string?)"CRTN") });
        Assert.Equal(a, b);
        Assert.NotEqual(a, c);
    }
}
