package company.hexabill.app;

import android.content.Context;
import android.content.SharedPreferences;

final class Prefs {
    private static final String FILE = "hexabill";
    static final String COMPANY_URL = "company_url";
    static final String NOTIFY_ASKED = "notify_asked";

    private Prefs() {}

    static SharedPreferences get(Context c) {
        return c.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    static String company(Context c) {
        return HostRules.normalizeCompanyUrl(get(c).getString(COMPANY_URL, null), BuildConfig.BASE_DOMAIN);
    }

    static void setCompany(Context c, String url) {
        get(c).edit().putString(COMPANY_URL, url).apply();
    }
}
