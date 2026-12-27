package com.jaimaa.seatwork;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.OutputStream;

public class MainActivity extends Activity {
    public static final String HOME = "https://script.google.com/macros/s/AKfycbyl2EYqP4vd2cgv4f_q_-VP544xBSb9cBWWSSScq_2J9b3CgpmUiR1-ZmsjcB6Ku2E/exec";
    public WebView wv;
    private WebHelper helper;
    public Updater updater;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        wv = new WebView(this);
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(wv, true);
        wv.setWebViewClient(new WebViewClient());
        helper = new WebHelper(this);
        wv.setWebChromeClient(helper);
        wv.addJavascriptInterface(new Bridge(this), "Android");
        setContentView(wv);
        wv.loadUrl(HOME);
        updater = new Updater(this);
        updater.check(true);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        helper.onResult(req, res, data);
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] p, int[] g) {
        super.onRequestPermissionsResult(req, p, g);
        helper.onPermResult(req);
    }

    @Override
    public void onBackPressed() {
        if (wv.canGoBack()) wv.goBack(); else super.onBackPressed();
    }

    /** Save a PDF to Downloads/SEAT WORK, then open or share it. */
    public void handlePdf(String b64, String name, boolean share) {
        try {
            byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            cv.put(MediaStore.MediaColumns.MIME_TYPE, "application/pdf");
            cv.put(MediaStore.MediaColumns.RELATIVE_PATH, "Download/SEAT WORK");
            ContentResolver cr = getContentResolver();
            Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
            OutputStream os = cr.openOutputStream(uri);
            os.write(bytes);
            os.close();
            Intent i;
            if (!share) {
                i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/pdf");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } else {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("application/pdf");
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                i = Intent.createChooser(send, name);
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            Analytics.capture("pdf_exported", "action", share ? "share" : "open");
        } catch (Exception e) {
            Analytics.capture("pdf_export_failed", "action", share ? "share" : "open", "error_type", e.getClass().getSimpleName());
            AppLog.error("pdf export failed", "action", share ? "share" : "open", "error_type", e.getClass().getSimpleName());
        }
    }
}
