namespace HexaBill.Api.Modules.VoiceBilling;

public enum VoiceMatchStatus { Matched, Choose, NotFound }

/// <summary>One record that could be meant: a customer or a product of the caller's own company.</summary>
public sealed record VoiceCandidate(int Id, string Name, IReadOnlyList<string> OtherNames, string? UnitType = null);

public sealed record VoiceChoice(int Id, string Name, double Score, string? UnitType = null);

public sealed record VoiceMatch(VoiceMatchStatus Status, IReadOnlyList<VoiceChoice> Choices);

/// <summary>
/// Picks which customer or product the driver meant. It never guesses between close names: when two are near, the driver
/// chooses. The AI never sees the company's records; this runs on the server only.
/// </summary>
public static class VoiceBillMatcher
{
    public const double MatchScore = 0.82;
    public const double ChooseScore = 0.45;
    public const double ClearLead = 0.15;
    public const int MaxChoices = 3;

    public static VoiceMatch Match(string? spoken, IEnumerable<VoiceCandidate> candidates)
    {
        if (string.IsNullOrWhiteSpace(spoken)) return new VoiceMatch(VoiceMatchStatus.NotFound, Array.Empty<VoiceChoice>());
        var scored = candidates
            .Select(c => new VoiceChoice(c.Id, c.Name, BestScore(spoken, c), c.UnitType))
            .Where(c => c.Score >= ChooseScore)
            .OrderByDescending(c => c.Score)
            .ThenBy(c => c.Name, StringComparer.OrdinalIgnoreCase)
            .ThenBy(c => c.Id)
            .Take(MaxChoices)
            .ToList();
        if (scored.Count == 0) return new VoiceMatch(VoiceMatchStatus.NotFound, Array.Empty<VoiceChoice>());
        var top = scored[0];
        var second = scored.Count > 1 ? scored[1].Score : 0;
        if (top.Score >= MatchScore && top.Score - second >= ClearLead)
            return new VoiceMatch(VoiceMatchStatus.Matched, new[] { top });
        return new VoiceMatch(VoiceMatchStatus.Choose, scored);
    }

    private static double BestScore(string spoken, VoiceCandidate c)
    {
        var best = VoiceBillText.Similarity(spoken, c.Name);
        foreach (var other in c.OtherNames)
        {
            if (string.IsNullOrWhiteSpace(other)) continue;
            best = Math.Max(best, VoiceBillText.Similarity(spoken, other));
        }
        return best;
    }
}
