using System.Text.RegularExpressions;

namespace HexaBill.Api.Core.Infrastructure;

/// <summary>
/// Takes people's details out of error text before it is stored or sent anywhere: tokens, emails,
/// phone and record numbers, amounts, quoted names and runs of capitalised words. It errs on the side
/// of removing. It cannot recognise every name, so the weekly report says to read it once.
/// </summary>
public static class ErrorTextScrubber
{
    private static readonly TimeSpan Limit = TimeSpan.FromMilliseconds(200);

    private static Regex Rule(string pattern, RegexOptions options = RegexOptions.None) =>
        new(pattern, options | RegexOptions.CultureInvariant, Limit);

    private static readonly Regex Reference = Rule(@"\s*\(Ref:[^)]*\)");
    private static readonly Regex Token = Rule(@"eyJ[\w-]+\.[\w-]+\.[\w-]+|\b(?:gsk|sk|pk|rk|whsec)[_-][\w-]{10,}|\bAIza[\w-]{20,}|(?<=\bBearer\s)[\w.~+/=-]{8,}|(?<=\b(?:password|pwd|secret|apikey|api_key|token)\s*[=:]\s*)[^\s;&,]+", RegexOptions.IgnoreCase);
    private static readonly Regex Email = Rule(@"[\w.+-]+@[\w-]+(?:\.[\w-]+)+");
    private static readonly Regex Query = Rule(@"(?<=/[\w./:-]{0,200})\?[^\s""']+");
    private static readonly Regex Quoted = Rule(@"(?<![\p{L}\p{N}])(['""“])(?<text>[^'""“”\r\n]{1,160}?)(['""”])(?![\p{L}\p{N}])");
    private static readonly Regex Identifier = Rule(@"^[a-z_$][\w$.\[\]]*$|^[A-Z][a-z]+(?:[A-Z][a-z0-9]*)+$|^\w+_\w+$");
    private static readonly Regex CapsRun = Rule(@"(?<![\p{L}\p{N}_])\p{Lu}[\p{Lu}&.'-]+(?:\s+\p{Lu}[\p{Lu}&.'-]+)+(?![\p{L}\p{N}_])");
    private static readonly Regex TitleRun = Rule(@"(?<![\p{L}\p{N}_.])\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+)+(?![\p{L}\p{N}_]|\.\p{L})");
    private static readonly Regex Money = Rule(@"(?<=(?:\bAED|\bINR|\bUSD|\bRs\.?|₹|\$)\s?)-?\d[\d,]*(?:\.\d+)?", RegexOptions.IgnoreCase);
    private static readonly Regex Number = Rule(@"(?<![\p{L}\p{N}_])\+?\d(?:[\d,\- ]*\d)?(?:\.\d+)?(?![\p{L}\p{N}_])");
    private static readonly Regex LongDigits = Rule(@"\+?\d(?:[\d\- ]{5,})\d");
    private static readonly Regex SqlState = Rule(@"^\d[0-9P]\d{3}(?=:)");
    private static readonly Regex PathId = Rule(@"/(?:\d+|[0-9a-fA-F]{8}-[0-9a-fA-F-]{27,})(?=/|$)");

    // Words that start ordinary sentences or name things in this app; they are not somebody's name.
    private static readonly HashSet<string> Common = new(StringComparer.OrdinalIgnoreCase)
    {
        "a", "an", "the", "this", "that", "your", "no", "not", "only", "please", "failed", "cannot", "could", "invalid",
        "internal", "server", "service", "temporarily", "unavailable", "bad", "gateway", "request", "new", "error", "object",
        "reference", "sequence", "value", "stock", "payment", "invoice", "customer", "product", "supplier", "total", "amount",
        "balance", "bill", "sale", "purchase", "branch", "route", "user", "company", "date", "price", "quantity", "expense",
        "is", "for", "of", "to", "in", "on", "with", "http", "get", "post", "put", "patch", "delete", "vat", "trn", "aed",
        "sql", "json", "api", "url", "pos", "pdf", "csv", "id", "utc"
    };

    public static string Message(string? text)
    {
        if (string.IsNullOrEmpty(text)) return string.Empty;
        try
        {
            var s = Reference.Replace(text, "");
            s = Token.Replace(s, "<token>");
            s = Email.Replace(s, "<email>");
            s = Query.Replace(s, "?…");
            s = Quoted.Replace(s, m => Identifier.IsMatch(m.Groups["text"].Value) ? m.Value : "'<text>'");
            s = CapsRun.Replace(s, NameOrWords);
            s = TitleRun.Replace(s, NameOrWords);
            s = Money.Replace(s, "<number>");
            var sqlState = SqlState.Match(s).Value;
            s = Number.Replace(s, m => IsDetail(m.Value) ? "<number>" : m.Value);
            if (sqlState.Length > 0 && s.StartsWith("<number>:", StringComparison.Ordinal)) s = sqlState + s["<number>".Length..];
            return s;
        }
        catch (RegexMatchTimeoutException)
        {
            return "<text removed: too long to check>";
        }
    }

    /// <summary>Stack lines keep their line numbers; the first line repeats the message, so it gets the full rules.</summary>
    public static string? Stack(string? stack)
    {
        if (string.IsNullOrEmpty(stack)) return null;
        try
        {
            var lines = stack.Replace("\r\n", "\n").Split('\n');
            if (!lines[0].TrimStart().StartsWith("at ", StringComparison.Ordinal)) lines[0] = Message(lines[0]);
            for (var i = 1; i < lines.Length; i++)
                lines[i] = LongDigits.Replace(Email.Replace(Token.Replace(Query.Replace(lines[i], ""), "<token>"), "<email>"), "<number>");
            return string.Join("\n", lines);
        }
        catch (RegexMatchTimeoutException)
        {
            return null;
        }
    }

    public static string? Path(string? path)
    {
        if (string.IsNullOrEmpty(path)) return path;
        var clean = path.Split('?', '#')[0];
        try { return PathId.Replace(clean, "/:id"); }
        catch (RegexMatchTimeoutException) { return null; }
    }

    // A record number, phone number or amount: four digits or more, or a decimal figure.
    private static bool IsDetail(string value) => value.Count(char.IsDigit) >= 4 || value.Contains('.');

    private static string NameOrWords(Match match)
    {
        var words = match.Value.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        var first = 0;
        while (first < words.Length && Common.Contains(words[first])) first++;
        var last = words.Length;
        while (last > first && Common.Contains(words[last - 1])) last--;
        if (last - first < 2) return match.Value;
        return string.Join(' ', words[..first].Append("<name>").Concat(words[last..]));
    }
}
