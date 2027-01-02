package com.jaimaa.seatwork;

import android.content.Intent;
import android.webkit.JavascriptInterface;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** window.Android inside SEAT WORK. Same functions as v1.2, plus openChat(). */
public class Bridge {
    private final MainActivity a;
    public Bridge(MainActivity a) { this.a = a; }

    @JavascriptInterface public boolean isApp() { return true; }
    @JavascriptInterface public int version() { return Updater.myVersion(a); }
    /** SEAT WORK page can offer a "Check for update" button. */
    @JavascriptInterface public void checkUpdate() { a.runOnUiThread(() -> a.updater.check(false)); }

    @JavascriptInterface public void openChallan(String veh) {
        Intent i = new Intent(a, ChallanActivity.class);
        i.putExtra("veh", veh);
        a.startActivity(i);
        Analytics.capture("challan_lookup_opened", "vehicle_prefilled", veh != null && veh.length() > 0);
    }

    @JavascriptInterface public void openPdf(String b64, String name) { a.handlePdf(b64, name, false); }
    @JavascriptInterface public void sharePdf(String b64, String name) { a.handlePdf(b64, name, true); }
    @JavascriptInterface public void openUrl(String url) { WebHelper.openExternal(a, url); }

    /** Opens JM Chat inside the app. share = JSON from SEAT WORK (vehicle PDF) or "" for none. */
    @JavascriptInterface public void openChat(String share) {
        Intent i = new Intent(a, ChatActivity.class);
        if (share != null && share.length() > 0) ChatActivity.pendingShare = share;
        a.startActivity(i);
        Analytics.capture("chat_opened", "has_share", share != null && share.length() > 0);
    }

    @JavascriptInterface public String takeChallanResult() {
        try {
            File f = new File(a.getFilesDir(), "challan.json");
            if (!f.exists()) return "";
            String s = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
            f.delete();
            return s;
        } catch (Throwable t) { return ""; }
    }
}
