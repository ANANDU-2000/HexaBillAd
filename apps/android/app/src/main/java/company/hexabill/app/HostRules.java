package company.hexabill.app;

import android.net.Uri;

import java.util.Locale;
import java.util.regex.Pattern;

/** Which company addresses the app accepts. Mirrors apps/desktop/src/hosts.js. */
final class HostRules {
    private static final Pattern SLUG = Pattern.compile("^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$");

    private HostRules() {}

    /** Returns https://slug.baseDomain/ for a valid company address, otherwise null. */
    static String normalizeCompanyUrl(String raw, String baseDomain) {
        if (raw == null || baseDomain == null) return null;
        Uri uri;
        try {
            uri = Uri.parse(raw.trim());
        } catch (Exception e) {
            return null;
        }
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null) return null;
        String base = baseDomain.toLowerCase(Locale.ROOT);
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        if (host.endsWith(".")) host = host.substring(0, host.length() - 1);
        if (!host.endsWith("." + base)) return null;
        String slug = host.substring(0, host.length() - base.length() - 1);
        if (!SLUG.matcher(slug).matches() || slug.contains("--") || slug.equals("www")) return null;
        return "https://" + slug + "." + base + "/";
    }
}
