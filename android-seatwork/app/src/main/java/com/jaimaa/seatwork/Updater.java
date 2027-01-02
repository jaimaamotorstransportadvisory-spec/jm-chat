package com.jaimaa.seatwork;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Environment;
import android.provider.Settings;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * In-app update: reads seatwork-version.json from the JM Chat site. If a newer build exists,
 * asks the user, downloads the APK and opens Android's install screen (one tap on "Update").
 * Every build must be signed with the same key, or Android refuses the update.
 */
public class Updater {
    public static final String INFO = "https://jaimaamotorstransportadvisory-spec.github.io/jm-chat/download/seatwork-version.json";
    private final Activity a;
    private long downloadId = -1;

    public Updater(Activity a) { this.a = a; }

    public static int myVersion(Context c) {
        try {
            PackageInfo p = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            return (int) p.getLongVersionCode();
        } catch (Exception e) { return 0; }
    }

    /** quiet = true: say nothing when already up to date. */
    public void check(boolean quiet) {
        new Thread(() -> {
            try {
                HttpURLConnection con = (HttpURLConnection) new URL(INFO + "?t=" + System.currentTimeMillis()).openConnection();
                con.setConnectTimeout(8000);
                con.setReadTimeout(8000);
                con.setUseCaches(false);
                InputStream in = con.getInputStream();
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
                in.close();
                JSONObject j = new JSONObject(bos.toString("UTF-8"));
                int latest = j.getInt("versionCode");
                String name = j.optString("versionName", "");
                String url = j.getString("url");
                String notes = j.optString("notes", "");
                AppLog.info("update check completed", "update_available", latest > myVersion(a),
                        "latest_version_code", latest, "quiet", quiet);
                a.runOnUiThread(() -> {
                    if (latest > myVersion(a)) ask(name, url, notes);
                    else if (!quiet) Toast.makeText(a, "SEAT WORK latest hai", Toast.LENGTH_SHORT).show();
                });
            } catch (Exception e) {
                AppLog.warn("update check failed", "error_type", e.getClass().getSimpleName(), "quiet", quiet);
                if (!quiet) a.runOnUiThread(() -> Toast.makeText(a, "Update check nahi ho paya. Net check karo.", Toast.LENGTH_SHORT).show());
            }
        }).start();
    }

    private void ask(String name, String url, String notes) {
        if (a.isFinishing()) return;
        new AlertDialog.Builder(a)
            .setTitle("Naya update: SEAT WORK " + name)
            .setMessage((notes.isEmpty() ? "" : notes + "\n\n") + "Abhi update karein? Data safe rahega.")
            .setPositiveButton("Update karo", (d, w) -> {
                Analytics.capture("app_update_accepted", "latest_version", name,
                        "install_permission_granted", a.getPackageManager().canRequestPackageInstalls());
                download(name, url);
            })
            .setNegativeButton("Baad mein", (d, w) -> Analytics.capture("app_update_dismissed", "latest_version", name))
            .setOnCancelListener(d -> Analytics.capture("app_update_dismissed", "latest_version", name))
            .show();
        Analytics.capture("app_update_prompted", "latest_version", name, "current_version_code", myVersion(a));
    }

    private void download(String name, String url) {
        if (!a.getPackageManager().canRequestPackageInstalls()) {
            Toast.makeText(a, "Ek baar 'Allow from this source' ON karo, phir wapas aake Update dabao.", Toast.LENGTH_LONG).show();
            a.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + a.getPackageName())));
            return;
        }
        DownloadManager dm = (DownloadManager) a.getSystemService(Context.DOWNLOAD_SERVICE);
        DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
        r.setTitle("SEAT WORK " + name);
        r.setDescription("Update download ho raha hai");
        r.setMimeType("application/vnd.android.package-archive");
        r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        r.setDestinationInExternalFilesDir(a, Environment.DIRECTORY_DOWNLOADS, "SEAT-WORK-" + name + "-" + System.currentTimeMillis() + ".apk");
        downloadId = dm.enqueue(r);
        Toast.makeText(a, "Update download ho raha hai…", Toast.LENGTH_SHORT).show();
        BroadcastReceiver done = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) {
                if (i.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -2) != downloadId) return;
                try { a.unregisterReceiver(this); } catch (Exception ignored) { }
                Uri apk = dm.getUriForDownloadedFile(downloadId);
                if (apk == null) {
                    Analytics.capture("app_update_download_failed", "latest_version", name);
                    AppLog.error("update download failed", "latest_version", name);
                    Toast.makeText(a, "Download fail hua. Dobara try karo.", Toast.LENGTH_LONG).show();
                    return;
                }
                Analytics.capture("app_update_downloaded", "latest_version", name);
                Intent inst = new Intent(Intent.ACTION_VIEW);
                inst.setDataAndType(apk, "application/vnd.android.package-archive");
                inst.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                a.startActivity(inst);
            }
        };
        IntentFilter f = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (android.os.Build.VERSION.SDK_INT >= 33) a.registerReceiver(done, f, Context.RECEIVER_EXPORTED);
        else a.registerReceiver(done, f);
    }
}
