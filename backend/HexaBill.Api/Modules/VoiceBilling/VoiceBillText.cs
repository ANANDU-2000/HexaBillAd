using System.Globalization;
using System.Text;

namespace HexaBill.Api.Modules.VoiceBilling;

/// <summary>Plain text helpers for matching spoken words to the company's own customers and products. Pure, no I/O.</summary>
public static class VoiceBillText
{
    /// <summary>Generic words that say what kind of place it is, not which one. Dropped on both sides before comparing.</summary>
    private static readonly HashSet<string> GenericWords = new(StringComparer.Ordinal)
    {
        "shop", "store", "stores", "supermarket", "super", "market", "mart", "trading", "llc", "est", "co", "company", "the", "and",
        "kada", "കട", "दुकान", "دکان", "محل", "سوبرماركت",
    };

    /// <summary>Spoken unit words in the languages drivers use, mapped to the unit codes HexaBill stores.</summary>
    private static readonly Dictionary<string, string> UnitWords = new(StringComparer.Ordinal)
    {
        ["box"] = "CRTN", ["boxes"] = "CRTN", ["carton"] = "CRTN", ["cartons"] = "CRTN", ["ctn"] = "CRTN", ["ctns"] = "CRTN", ["crtn"] = "CRTN",
        ["petti"] = "CRTN", ["petty"] = "CRTN", ["പെട്ടി"] = "CRTN", ["ഡബ്ബ"] = "CRTN", ["डिब्बा"] = "CRTN", ["पेटी"] = "CRTN", ["کارٹن"] = "CRTN", ["ڈبہ"] = "CRTN",
        ["كرتون"] = "CRTN", ["كرتونة"] = "CRTN", ["صندوق"] = "CRTN",
        ["kg"] = "KG", ["kgs"] = "KG", ["kilo"] = "KG", ["kilos"] = "KG", ["kilogram"] = "KG", ["കിലോ"] = "KG", ["किलो"] = "KG", ["کلو"] = "KG", ["كيلو"] = "KG",
        ["piece"] = "PIECE", ["pieces"] = "PIECE", ["pcs"] = "PIECE", ["pc"] = "PIECE", ["nos"] = "PIECE", ["എണ്ണം"] = "PIECE", ["पीस"] = "PIECE", ["عدد"] = "PIECE", ["حبة"] = "PIECE",
        ["bag"] = "BAG", ["bags"] = "BAG", ["chakku"] = "BAG", ["ചാക്ക്"] = "BAG", ["बोरी"] = "BAG", ["کیس"] = "BAG", ["كيس"] = "BAG",
        ["packet"] = "PKT", ["packets"] = "PKT", ["pkt"] = "PKT", ["pack"] = "PKT", ["പാക്കറ്റ്"] = "PKT", ["पैकेट"] = "PKT", ["پیکٹ"] = "PKT", ["باكيت"] = "PKT",
    };

    /// <summary>Unit code for a spoken unit word, or null when the word is not a known unit.</summary>
    public static string? UnitCode(string? spoken)
    {
        if (string.IsNullOrWhiteSpace(spoken)) return null;
        foreach (var token in Tokens(spoken))
            if (UnitWords.TryGetValue(token, out var code)) return code;
        return null;
    }

    /// <summary>Same rule as the POS: an empty unit is CRTN.</summary>
    public static string NormalizeUnit(string? unit) => string.IsNullOrWhiteSpace(unit) ? "CRTN" : unit.Trim().ToUpperInvariant();

    /// <summary>Lower case, Unicode-normalised words; punctuation becomes a space.</summary>
    public static List<string> Tokens(string? text)
    {
        var result = new List<string>();
        if (string.IsNullOrWhiteSpace(text)) return result;
        var normal = text.Normalize(NormalizationForm.FormKC).ToLowerInvariant();
        var sb = new StringBuilder(normal.Length);
        foreach (var ch in normal)
        {
            var cat = CharUnicodeInfo.GetUnicodeCategory(ch);
            var keep = char.IsLetterOrDigit(ch) || cat == UnicodeCategory.NonSpacingMark || cat == UnicodeCategory.SpacingCombiningMark
                || ch == '\u200C' || ch == '\u200D';
            sb.Append(keep ? ch : ' ');
        }
        foreach (var t in sb.ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries))
            result.Add(t.Replace("\u200C", string.Empty).Replace("\u200D", string.Empty));
        return result;
    }

    /// <summary>Words that tell names apart: generic shop words removed, unless nothing else is left.</summary>
    public static List<string> KeyTokens(string? text)
    {
        var all = Tokens(text);
        var kept = all.Where(t => !GenericWords.Contains(t)).ToList();
        return kept.Count > 0 ? kept : all;
    }

    /// <summary>
    /// How alike two names are, from 0 to 1. Takes the best of: whole-name edit distance on sorted words, a word-by-word
    /// match that forgives small spelling slips, and one name fully contained in the other.
    /// </summary>
    public static double Similarity(string? spoken, string? name)
    {
        var a = KeyTokens(spoken);
        var b = KeyTokens(name);
        if (a.Count == 0 || b.Count == 0) return 0;
        var joinedA = string.Join(' ', a.OrderBy(x => x, StringComparer.Ordinal));
        var joinedB = string.Join(' ', b.OrderBy(x => x, StringComparer.Ordinal));
        if (joinedA == joinedB) return 1;

        var whole = Ratio(joinedA, joinedB);

        // Word by word: each spoken word takes its best partner in the name.
        double matched = 0;
        foreach (var wa in a)
        {
            var best = b.Max(wb => Ratio(wa, wb));
            if (best >= 0.75) matched += best;
        }
        // Spoken words that match, against the longer of the two names, so extra name words lower the score a little.
        var words = matched / Math.Max(a.Count, b.Count);
        var coverage = matched / a.Count;
        var wordScore = 0.6 * coverage + 0.4 * words;

        var plainA = string.Join(' ', a);
        var plainB = string.Join(' ', b);
        var contained = plainA.Length >= 3 && plainB.Length >= 3 && (plainB.Contains(plainA, StringComparison.Ordinal) || plainA.Contains(plainB, StringComparison.Ordinal))
            ? 0.88 : 0;

        return Math.Round(Math.Max(whole, Math.Max(wordScore, contained)), 3);
    }

    /// <summary>1 minus the edit distance over the longer length.</summary>
    public static double Ratio(string a, string b)
    {
        if (a.Length == 0 && b.Length == 0) return 1;
        var distance = Levenshtein(a, b);
        return 1.0 - (double)distance / Math.Max(a.Length, b.Length);
    }

    private static int Levenshtein(string a, string b)
    {
        var prev = new int[b.Length + 1];
        var cur = new int[b.Length + 1];
        for (var j = 0; j <= b.Length; j++) prev[j] = j;
        for (var i = 1; i <= a.Length; i++)
        {
            cur[0] = i;
            for (var j = 1; j <= b.Length; j++)
            {
                var cost = a[i - 1] == b[j - 1] ? 0 : 1;
                cur[j] = Math.Min(Math.Min(cur[j - 1] + 1, prev[j] + 1), prev[j - 1] + cost);
            }
            (prev, cur) = (cur, prev);
        }
        return prev[b.Length];
    }
}
