using System.Text.Json;

namespace HexaBill.Api.Modules.VoiceBilling;

/// <summary>One spoken item: the product words as said, the quantity in digits, and the unit word as said.</summary>
public sealed record VoiceReadItem(string Text, decimal? Qty, string? Unit);

/// <summary>What the AI heard and how it split it. Untrusted text: it can choose nothing, price nothing and save nothing.</summary>
public sealed record VoiceBillReading(string Heard, string? Customer, IReadOnlyList<VoiceReadItem> Items)
{
    public const int MaxHeard = 500;
    public const int MaxName = 120;
    public const int MaxItems = 30;
    public const decimal MaxQty = 100_000m;

    public static readonly VoiceBillReading Empty = new(string.Empty, null, Array.Empty<VoiceReadItem>());

    /// <summary>
    /// Reads the model's answer strictly. Takes only the first JSON object, keeps only the known fields, cuts long text, and
    /// drops a quantity that is not a positive number. Throws <see cref="FormatException"/> when there is no usable object.
    /// </summary>
    public static VoiceBillReading Parse(string? modelText)
    {
        if (string.IsNullOrWhiteSpace(modelText)) throw new FormatException("Empty answer.");
        var start = modelText.IndexOf('{');
        var end = modelText.LastIndexOf('}');
        if (start < 0 || end <= start) throw new FormatException("No JSON object.");
        JsonDocument doc;
        try { doc = JsonDocument.Parse(modelText[start..(end + 1)]); }
        catch (JsonException ex) { throw new FormatException("Bad JSON.", ex); }
        using (doc)
        {
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) throw new FormatException("Not an object.");
            var heard = Cut(Str(root, "heard"), MaxHeard) ?? string.Empty;
            var customer = Cut(Str(root, "customer"), MaxName);
            var items = new List<VoiceReadItem>();
            if (root.TryGetProperty("items", out var list) && list.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in list.EnumerateArray())
                {
                    if (items.Count >= MaxItems) break;
                    if (item.ValueKind != JsonValueKind.Object) continue;
                    var text = Cut(Str(item, "text"), MaxName);
                    if (string.IsNullOrWhiteSpace(text)) continue;
                    items.Add(new VoiceReadItem(text, Qty(item), Cut(Str(item, "unit"), 30)));
                }
            }
            return new VoiceBillReading(heard, string.IsNullOrWhiteSpace(customer) ? null : customer, items);
        }
    }

    private static string? Str(JsonElement obj, string name) =>
        obj.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()?.Trim() : null;

    private static string? Cut(string? value, int max) => value == null ? null : value.Length <= max ? value : value[..max];

    private static decimal? Qty(JsonElement item)
    {
        if (!item.TryGetProperty("qty", out var q)) return null;
        decimal value;
        if (q.ValueKind == JsonValueKind.Number && q.TryGetDecimal(out var n)) value = n;
        else if (q.ValueKind == JsonValueKind.String && decimal.TryParse(q.GetString(), System.Globalization.NumberStyles.Number, System.Globalization.CultureInfo.InvariantCulture, out var s)) value = s;
        else return null;
        if (value <= 0 || value > MaxQty) return null;
        return Math.Round(value, 3);
    }
}
