package com.jaimaa.seatwork;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** JM Chat inside the SEAT WORK app: chat, photos/PDFs/files, and calls (mic + camera). */
public class ChatActivity extends Activity {
    public static final String CHAT = "https://jaimaamotorstransportadvisory-spec.github.io/jm-chat/";
    /** Vehicle PDF waiting to be shared (JSON {type:'jmShare',...}). Static because it can be large for an Intent. */
    public static volatile String pendingShare = null;
    private WebView wv;
    private WebHelper helper;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        wv = new WebView(this);
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        helper = new WebHelper(this);
        wv.setWebChromeClient(helper);
        wv.addJavascriptInterface(new AppBridge(), "JMApp");
        wv.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (CHAT.startsWith(u.getScheme() + "://" + u.getHost())) return false;
                WebHelper.openExternal(ChatActivity.this, u.toString());
                return true;
            }
        });
        setContentView(wv);
        wv.loadUrl(CHAT + "?app=1");
    }

    /** window.JMApp inside JM Chat. */
    public class AppBridge {
        @JavascriptInterface public void openUrl(String url) { WebHelper.openExternal(ChatActivity.this, url); }
        @JavascriptInterface public void close() { runOnUiThread(ChatActivity.this::finish); }
        /** Chat calls this when it is logged in and ready; returns the waiting share once. */
        @JavascriptInterface public String takeShare() {
            String s = pendingShare;
            pendingShare = null;
            if (s != null) Analytics.capture("vehicle_share_delivered");
            return s == null ? "" : s;
        }
        @JavascriptInterface public int version() { return 1; }
    }

    @Override
    protected void onResume() {
        super.onResume();
        // A new share may arrive while chat is already open.
        if (wv != null && pendingShare != null) wv.evaluateJavascript("window.jmCheckShare&&window.jmCheckShare()", null);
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
        wv.evaluateJavascript("window.jmBack?window.jmBack():false", v -> {
            if (!"true".equals(v)) finish();
        });
    }
}
