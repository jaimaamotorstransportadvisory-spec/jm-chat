package com.jaimaa.seatwork;

import android.app.Activity;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** Opens the e-challan site and runs the SEAT WORK challan bot (loaded from the SEAT WORK script). */
public class ChallanActivity extends Activity {
    private static final String SITE = "https://echallan.parivahan.nic.in/challan/challan-services";
    private WebView wv;
    private String js;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        WebView.enableSlowWholeDocumentDraw();
        String veh = JSONObject.quote(getIntent().getStringExtra("veh") == null ? "" : getIntent().getStringExtra("veh"));
        js = "window.__SWVEH=" + veh + ";(function(){if(window.__swBot)return;"
            + "fetch('" + MainActivity.HOME + "?bot=1&v='+Date.now()).then(function(r){if(!r.ok)throw new Error(r.status);return r.text()})"
            + ".then(function(t){if(t.indexOf('__swBot')<0)throw 0;(0,eval)(t)})"
            + ".catch(function(){var b=document.createElement('div');b.style.cssText='position:fixed;left:0;right:0;top:0;z-index:2147483647;padding:10px 12px;font:600 15px sans-serif;color:#fff;background:#c62828;text-align:center';"
            + "b.textContent='Bot load nahi hua. Net check karo, Back dabake dobara try karo.';document.body.appendChild(b)})})();";
        wv = new WebView(this);
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        wv.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v, String url) { v.evaluateJavascript(js, null); }
        });
        wv.addJavascriptInterface(new BotBridge(), "SWBot");
        setContentView(wv);
        wv.loadUrl(SITE);
    }

    public class BotBridge {
        @JavascriptInterface public void done(String json) { runOnUiThread(() -> capture(json)); }
    }

    /** Save {"data":..., "shot":"<jpeg base64>"} for SEAT WORK, then close. */
    private void capture(String json) {
        String shot = "";
        try {
            int w = wv.getWidth();
            int h = (int) (wv.getContentHeight() * wv.getScale());
            if (h > 9000) h = 9000;
            if (h < wv.getHeight()) h = wv.getHeight();
            Bitmap bm = Bitmap.createBitmap(w / 2, h / 2, Bitmap.Config.RGB_565);
            Canvas c = new Canvas(bm);
            c.scale(0.5f, 0.5f);
            wv.draw(c);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            bm.compress(Bitmap.CompressFormat.JPEG, 60, bos);
            shot = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
        } catch (Throwable ignored) { }
        boolean saved = false;
        try {
            String out = "{\"data\":" + json + ",\"shot\":\"" + shot + "\"}";
            Files.write(new File(getFilesDir(), "challan.json").toPath(), out.getBytes(StandardCharsets.UTF_8));
            saved = true;
        } catch (Throwable ignored) { }
        Analytics.capture("challan_captured", "saved", saved, "has_screenshot", !shot.isEmpty());
        finish();
    }
}
