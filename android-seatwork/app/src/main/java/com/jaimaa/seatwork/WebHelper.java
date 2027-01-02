package com.jaimaa.seatwork;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.MediaStore;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;

import java.util.ArrayList;
import java.util.List;

/** Shared WebView support: file picker (photos, PDFs, any file), camera, and mic/camera for calls. */
public class WebHelper extends WebChromeClient {
    public static final int REQ_FILE = 101;
    public static final int REQ_PERM = 202;

    private final Activity a;
    private ValueCallback<Uri[]> cb;
    private Uri camUri;
    private PermissionRequest pendingReq;

    public WebHelper(Activity a) { this.a = a; }

    @Override
    public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback, FileChooserParams p) {
        if (cb != null) cb.onReceiveValue(null);
        cb = callback;
        camUri = null;
        try {
            Intent i;
            if (p.isCaptureEnabled()) {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
                cv.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/SEAT WORK");
                camUri = a.getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, cv);
                i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                i.putExtra(MediaStore.EXTRA_OUTPUT, camUri);
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            } else {
                i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                String[] types = p.getAcceptTypes();
                List<String> clean = new ArrayList<>();
                if (types != null) for (String t : types) if (t != null && t.trim().length() > 0 && t.contains("/")) clean.add(t.trim());
                if (clean.size() == 1) i.setType(clean.get(0));
                else {
                    i.setType("*/*");
                    if (clean.size() > 1) i.putExtra(Intent.EXTRA_MIME_TYPES, clean.toArray(new String[0]));
                }
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            }
            a.startActivityForResult(i, REQ_FILE);
            return true;
        } catch (Exception e) {
            if (cb != null) { cb.onReceiveValue(null); cb = null; }
            return false;
        }
    }

    /** Call from Activity.onActivityResult. */
    public void onResult(int req, int res, Intent data) {
        if (req != REQ_FILE || cb == null) return;
        Uri[] out = null;
        if (res == Activity.RESULT_OK) {
            if (camUri != null) out = new Uri[]{camUri};
            else if (data != null) {
                if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    out = new Uri[n];
                    for (int k = 0; k < n; k++) out[k] = data.getClipData().getItemAt(k).getUri();
                } else if (data.getData() != null) out = new Uri[]{data.getData()};
            }
        }
        cb.onReceiveValue(out);
        if (out != null) Analytics.capture("file_attached", "source", camUri != null ? "camera" : "picker",
                "file_count", out.length, "screen", a.getClass().getSimpleName());
        cb = null;
        camUri = null;
    }

    @Override
    public void onPermissionRequest(PermissionRequest r) {
        a.runOnUiThread(() -> {
            List<String> need = new ArrayList<>();
            for (String res : r.getResources()) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res) && a.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.RECORD_AUDIO);
                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) && a.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.CAMERA);
            }
            if (need.isEmpty()) { r.grant(r.getResources()); return; }
            pendingReq = r;
            a.requestPermissions(need.toArray(new String[0]), REQ_PERM);
        });
    }

    /** Call from Activity.onRequestPermissionsResult. */
    public void onPermResult(int req) {
        if (req != REQ_PERM || pendingReq == null) return;
        List<String> ok = new ArrayList<>();
        for (String res : pendingReq.getResources()) {
            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res) && a.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) ok.add(res);
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) && a.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) ok.add(res);
        }
        if (ok.isEmpty()) pendingReq.deny(); else pendingReq.grant(ok.toArray(new String[0]));
        Analytics.capture("media_permission_responded", "granted", !ok.isEmpty(),
                "microphone_granted", ok.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE),
                "camera_granted", ok.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE),
                "screen", a.getClass().getSimpleName());
        pendingReq = null;
    }

    public static void openExternal(Activity a, String url) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            a.startActivity(i);
            // Scheme only: the full URL can carry phone numbers or other personal data.
            Analytics.capture("external_link_opened", "url_scheme", String.valueOf(i.getData().getScheme()));
        } catch (Throwable ignored) { }
    }
}
