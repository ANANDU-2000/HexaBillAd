package company.hexabill.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import org.json.JSONObject;

/** Lets the user type their company address. Shows the shared page from apps/launcher. */
public class CompanyActivity extends Activity {
    private static final String PAGE = "file:///android_asset/launcher/index.html";

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        FrameLayout root = new FrameLayout(this);
        WebView web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setDomStorageEnabled(true);
        web.setBackgroundColor(0xFFF2F2F7);
        // The page only ever runs from the app's own files; it cannot navigate anywhere else.
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.getUrl().toString().startsWith("file:///android_asset/launcher/");
            }
        });
        web.addJavascriptInterface(new Bridge(), "HexaBillNative");
        web.loadUrl(PAGE);

        askForNotificationsOnce();
    }

    private void askForNotificationsOnce() {
        if (Build.VERSION.SDK_INT < 33) return;
        if (Prefs.get(this).getBoolean(Prefs.NOTIFY_ASKED, false)) return;
        Prefs.get(this).edit().putBoolean(Prefs.NOTIFY_ASKED, true).apply();
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
    }

    private void openCompany(String raw) {
        String url = HostRules.normalizeCompanyUrl(raw, BuildConfig.BASE_DOMAIN);
        if (url == null) return;
        Prefs.setCompany(this, url);
        Intent i = new Intent(this, MainActivity.class)
                .setAction(Intent.ACTION_MAIN)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        startActivity(i);
        finish();
    }

    private final class Bridge {
        @JavascriptInterface
        public String getConfig() {
            try {
                JSONObject o = new JSONObject();
                o.put("baseDomain", BuildConfig.BASE_DOMAIN);
                o.put("version", BuildConfig.VERSION_NAME);
                o.put("platform", "android");
                String last = Prefs.company(CompanyActivity.this);
                o.put("lastCompany", last == null ? "" : last);
                return o.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void openCompany(String url) {
            runOnUiThread(() -> CompanyActivity.this.openCompany(url));
        }
    }
}
