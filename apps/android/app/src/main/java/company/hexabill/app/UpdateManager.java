package company.hexabill.app;

import android.app.Activity;
import android.app.DownloadManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Self-update for copies installed outside an app store.
 * Reads android-latest.json from the newest GitHub release, downloads a newer APK
 * in the background, checks it, then offers to install it.
 */
final class UpdateManager {
    private static final long CHECK_EVERY_MS = 6L * 60 * 60 * 1000;
    private static final long STALE_DOWNLOAD_MS = 24L * 60 * 60 * 1000;
    private static final String CHANNEL = "updates";
    private static final int NOTIFICATION_ID = 4101;

    private static final String P_LAST_CHECK = "upd_last_check";
    private static final String P_PENDING_ID = "upd_pending_id";
    private static final String P_PENDING_CODE = "upd_pending_code";
    private static final String P_PENDING_NAME = "upd_pending_name";
    private static final String P_PENDING_SHA = "upd_pending_sha";
    private static final String P_PENDING_AT = "upd_pending_at";
    private static final String P_READY_CODE = "upd_ready_code";
    private static final String P_READY_NAME = "upd_ready_name";
    private static final String P_READY_PATH = "upd_ready_path";

    private static final ExecutorService IO = Executors.newSingleThreadExecutor();

    private UpdateManager() {}

    static final class Ready {
        final File apk;
        final String versionName;

        Ready(File apk, String versionName) {
            this.apk = apk;
            this.versionName = versionName;
        }
    }

    static final class Result {
        static final int UP_TO_DATE = 0;
        static final int DOWNLOADING = 1;
        static final int FAILED = 2;
        final int kind;
        final String versionName;

        Result(int kind, String versionName) {
            this.kind = kind;
            this.versionName = versionName;
        }
    }

    interface Callback {
        void onResult(Result result);
    }

    static String latestJsonUrl() {
        return "https://github.com/" + BuildConfig.GITHUB_OWNER + "/" + BuildConfig.GITHUB_REPO
                + "/releases/latest/download/android-latest.json";
    }

    private static String allowedApkPrefix() {
        return "https://github.com/" + BuildConfig.GITHUB_OWNER + "/" + BuildConfig.GITHUB_REPO + "/releases/download/";
    }

    private static int currentVersionCode() {
        return BuildConfig.VERSION_CODE;
    }

    /** A checked, downloaded update newer than this app, or null. Cleans up old files. */
    static Ready readyUpdate(Context ctx) {
        SharedPreferences p = Prefs.get(ctx);
        int code = p.getInt(P_READY_CODE, 0);
        String path = p.getString(P_READY_PATH, null);
        if (path == null) return null;
        File apk = new File(path);
        if (code > currentVersionCode() && apk.isFile()) {
            return new Ready(apk, p.getString(P_READY_NAME, String.valueOf(code)));
        }
        //noinspection ResultOfMethodCallIgnored
        apk.delete();
        p.edit().remove(P_READY_CODE).remove(P_READY_NAME).remove(P_READY_PATH).apply();
        return null;
    }

    static void checkInBackground(Context app, boolean force, Callback callback) {
        SharedPreferences p = Prefs.get(app);
        long now = System.currentTimeMillis();
        if (!force && now - p.getLong(P_LAST_CHECK, 0) < CHECK_EVERY_MS) return;
        p.edit().putLong(P_LAST_CHECK, now).apply();
        IO.execute(() -> {
            Result r;
            try {
                r = check(app);
            } catch (Exception e) {
                r = new Result(Result.FAILED, null);
            }
            if (callback != null) callback.onResult(r);
        });
    }

    private static Result check(Context app) throws Exception {
        JSONObject info = new JSONObject(fetch(latestJsonUrl()));
        int code = info.getInt("versionCode");
        String name = info.optString("versionName", String.valueOf(code));
        String apkUrl = info.getString("apkUrl");
        String sha = info.optString("sha256", "").toLowerCase(Locale.ROOT);
        if (code <= currentVersionCode()) return new Result(Result.UP_TO_DATE, name);
        if (!apkUrl.startsWith(allowedApkPrefix())) throw new IllegalStateException("unexpected download address");

        Ready ready = readyUpdate(app);
        if (ready != null && Prefs.get(app).getInt(P_READY_CODE, 0) >= code) return new Result(Result.DOWNLOADING, name);

        SharedPreferences p = Prefs.get(app);
        long pendingId = p.getLong(P_PENDING_ID, -1);
        if (pendingId != -1 && p.getInt(P_PENDING_CODE, 0) == code
                && System.currentTimeMillis() - p.getLong(P_PENDING_AT, 0) < STALE_DOWNLOAD_MS) {
            return new Result(Result.DOWNLOADING, name);
        }

        DownloadManager dm = (DownloadManager) app.getSystemService(Context.DOWNLOAD_SERVICE);
        if (pendingId != -1) dm.remove(pendingId);
        String fileName = "HexaBill-" + code + ".apk";
        File target = new File(app.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), fileName);
        //noinspection ResultOfMethodCallIgnored
        target.delete();
        DownloadManager.Request req = new DownloadManager.Request(Uri.parse(apkUrl))
                .setTitle(app.getString(R.string.update_downloading, name))
                .setMimeType("application/vnd.android.package-archive")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
                .setDestinationInExternalFilesDir(app, Environment.DIRECTORY_DOWNLOADS, fileName);
        long id = dm.enqueue(req);
        p.edit()
                .putLong(P_PENDING_ID, id)
                .putInt(P_PENDING_CODE, code)
                .putString(P_PENDING_NAME, name)
                .putString(P_PENDING_SHA, sha)
                .putLong(P_PENDING_AT, System.currentTimeMillis())
                .apply();
        return new Result(Result.DOWNLOADING, name);
    }

    /** Called when DownloadManager finishes any download for this app. */
    static void onDownloadComplete(Context ctx, long id) {
        SharedPreferences p = Prefs.get(ctx);
        if (id == -1 || id != p.getLong(P_PENDING_ID, -2)) return;
        int code = p.getInt(P_PENDING_CODE, 0);
        String name = p.getString(P_PENDING_NAME, String.valueOf(code));
        String sha = p.getString(P_PENDING_SHA, "");
        p.edit().remove(P_PENDING_ID).remove(P_PENDING_CODE).remove(P_PENDING_NAME)
                .remove(P_PENDING_SHA).remove(P_PENDING_AT).apply();

        DownloadManager dm = (DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
        boolean ok = false;
        try (Cursor c = dm.query(new DownloadManager.Query().setFilterById(id))) {
            if (c != null && c.moveToFirst()) {
                int status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                ok = status == DownloadManager.STATUS_SUCCESSFUL;
            }
        } catch (Exception ignored) {
            ok = false;
        }
        File apk = new File(ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "HexaBill-" + code + ".apk");
        if (!ok || !apk.isFile() || !looksRight(ctx, apk, code, sha)) {
            //noinspection ResultOfMethodCallIgnored
            apk.delete();
            return;
        }
        p.edit().putInt(P_READY_CODE, code).putString(P_READY_NAME, name)
                .putString(P_READY_PATH, apk.getAbsolutePath()).apply();
        notifyReady(ctx, name);
    }

    @SuppressWarnings("deprecation")
    private static boolean looksRight(Context ctx, File apk, int code, String sha) {
        try {
            PackageInfo info = ctx.getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), 0);
            if (info == null || !ctx.getPackageName().equals(info.packageName) || info.versionCode != code) return false;
            return sha == null || sha.isEmpty() || sha.equals(sha256(apk));
        } catch (Exception e) {
            return false;
        }
    }

    private static void notifyReady(Context ctx, String versionName) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel(CHANNEL,
                    ctx.getString(R.string.update_channel_name), NotificationManager.IMPORTANCE_DEFAULT));
        }
        if (Build.VERSION.SDK_INT >= 24 && !nm.areNotificationsEnabled()) return;
        Intent open = new Intent(ctx, MainActivity.class)
                .setAction(Intent.ACTION_MAIN)
                .addCategory(Intent.CATEGORY_LAUNCHER)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, open, flags);
        android.app.Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new android.app.Notification.Builder(ctx, CHANNEL)
                : new android.app.Notification.Builder(ctx);
        b.setSmallIcon(android.R.drawable.stat_sys_download_done)
                .setContentTitle(ctx.getString(R.string.update_ready_title))
                .setContentText(ctx.getString(R.string.update_ready_text, versionName))
                .setContentIntent(pi)
                .setAutoCancel(true);
        try {
            nm.notify(NOTIFICATION_ID, b.build());
        } catch (SecurityException ignored) {
            // Notifications not allowed; the update is still offered next time the app opens.
        }
    }

    /** Opens Android's installer for the downloaded update. */
    static void install(Activity activity, Ready ready) {
        if (Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(activity, R.string.update_allow_installs, Toast.LENGTH_LONG).show();
            activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.getPackageName())));
            return;
        }
        Intent i = new Intent(Intent.ACTION_VIEW);
        if (Build.VERSION.SDK_INT >= 24) {
            Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".updates", ready.apk);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } else {
            i.setDataAndType(Uri.fromFile(ready.apk), "application/vnd.android.package-archive");
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        activity.startActivity(i);
    }

    private static String fetch(String address) throws Exception {
        URL url = new URL(address);
        for (int hops = 0; hops < 6; hops++) {
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("User-Agent", "HexaBillAndroid/" + BuildConfig.VERSION_NAME);
            int status = conn.getResponseCode();
            if (status >= 300 && status < 400) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null) break;
                url = new URL(url, loc);
                if (!"https".equals(url.getProtocol())) throw new IllegalStateException("insecure redirect");
                continue;
            }
            if (status != 200) {
                conn.disconnect();
                throw new IllegalStateException("HTTP " + status);
            }
            try (InputStream in = conn.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    if (out.size() > 64 * 1024) throw new IllegalStateException("too large");
                }
                return out.toString("UTF-8");
            } finally {
                conn.disconnect();
            }
        }
        throw new IllegalStateException("too many redirects");
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : md.digest()) sb.append(String.format(Locale.ROOT, "%02x", b));
        return sb.toString();
    }
}
