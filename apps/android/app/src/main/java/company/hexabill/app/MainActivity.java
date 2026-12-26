package company.hexabill.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;

import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.customtabs.CustomTabsCallback;
import androidx.browser.trusted.TrustedWebActivityIntentBuilder;

import com.google.androidbrowserhelper.trusted.TwaLauncher;

/**
 * Starts HexaBill: picks the company if none is saved, offers a downloaded update,
 * then opens the company's live HexaBill site full screen in Chrome (Trusted Web Activity).
 */
public class MainActivity extends Activity {
    static final String ACTION_CHECK_UPDATES = "company.hexabill.app.CHECK_UPDATES";
    private static final String STATE_LAUNCHED = "browser_launched";

    private TwaLauncher twaLauncher;
    private boolean browserLaunched;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (savedInstanceState != null && savedInstanceState.getBoolean(STATE_LAUNCHED)) {
            finish();
            return;
        }

        final String company = Prefs.company(this);
        if (company == null) {
            startActivity(new Intent(this, CompanyActivity.class));
            finish();
            return;
        }

        if (ACTION_CHECK_UPDATES.equals(getIntent().getAction())) {
            manualCheck(company);
            return;
        }

        UpdateManager.Ready ready = UpdateManager.readyUpdate(this);
        if (ready != null) {
            offerInstall(ready, company);
            return;
        }

        launch(company);
        UpdateManager.checkInBackground(getApplicationContext(), false, null);
    }

    private void manualCheck(final String company) {
        UpdateManager.Ready ready = UpdateManager.readyUpdate(this);
        if (ready != null) {
            offerInstall(ready, company);
            return;
        }
        Toast.makeText(this, R.string.update_checking, Toast.LENGTH_SHORT).show();
        UpdateManager.checkInBackground(getApplicationContext(), true, result -> runOnUiThread(() -> {
            if (isFinishing()) return;
            switch (result.kind) {
                case UpdateManager.Result.DOWNLOADING:
                    Toast.makeText(this, getString(R.string.update_downloading, result.versionName), Toast.LENGTH_LONG).show();
                    break;
                case UpdateManager.Result.UP_TO_DATE:
                    Toast.makeText(this, R.string.update_none, Toast.LENGTH_LONG).show();
                    break;
                default:
                    Toast.makeText(this, R.string.update_failed, Toast.LENGTH_LONG).show();
            }
            launch(company);
        }));
    }

    private void offerInstall(final UpdateManager.Ready ready, final String company) {
        new AlertDialog.Builder(this)
                .setTitle(R.string.update_dialog_title)
                .setMessage(getString(R.string.update_dialog_text, ready.versionName))
                .setPositiveButton(R.string.update_install, (d, w) -> {
                    UpdateManager.install(this, ready);
                    finish();
                })
                .setNegativeButton(R.string.update_later, (d, w) -> launch(company))
                .setOnCancelListener(d -> launch(company))
                .show();
    }

    private void launch(String company) {
        if (twaLauncher != null) return;
        int white = 0xFFFFFFFF;
        CustomTabColorSchemeParams colors = new CustomTabColorSchemeParams.Builder()
                .setToolbarColor(white)
                .setNavigationBarColor(white)
                .build();
        TrustedWebActivityIntentBuilder builder = new TrustedWebActivityIntentBuilder(Uri.parse(company))
                .setDefaultColorSchemeParams(colors);
        twaLauncher = new TwaLauncher(this);
        twaLauncher.launch(builder, new CustomTabsCallback(), null,
                () -> browserLaunched = true, TwaLauncher.CCT_FALLBACK_STRATEGY);
    }

    @Override
    protected void onRestart() {
        super.onRestart();
        // Back from the HexaBill window: close this hand-over screen too.
        if (browserLaunched) finish();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putBoolean(STATE_LAUNCHED, browserLaunched);
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (twaLauncher != null) twaLauncher.destroy();
    }
}
