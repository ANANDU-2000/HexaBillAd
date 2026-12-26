package company.hexabill.app;

import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Hears when an update download finishes. The download id is checked against the one this app started. */
public class UpdateReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (!DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction())) return;
        final long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
        final PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                UpdateManager.onDownloadComplete(context.getApplicationContext(), id);
            } finally {
                pending.finish();
            }
        }).start();
    }
}
