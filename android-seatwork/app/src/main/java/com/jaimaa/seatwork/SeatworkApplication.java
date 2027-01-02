package com.jaimaa.seatwork;

import android.app.Application;
import android.util.Log;

import com.posthog.android.PostHogAndroid;
import com.posthog.android.PostHogAndroidConfig;

public class SeatworkApplication extends Application {
    @Override
    public void onCreate() {
        super.onCreate();

        String token = BuildConfig.POSTHOG_PROJECT_TOKEN.trim();
        if (token.isEmpty()) {
            if (BuildConfig.DEBUG) {
                Log.e("PostHog", "POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, "
                        + "this causes events to be silently missed. This error stops appearing once "
                        + "POSTHOG_PROJECT_TOKEN is configured");
            }
            return;
        }

        // Without a configured host the SDK uses its default.
        String host = BuildConfig.POSTHOG_HOST.trim();
        PostHogAndroidConfig config = host.isEmpty()
                ? new PostHogAndroidConfig(token)
                : new PostHogAndroidConfig(token, host);
        config.setDebug(BuildConfig.DEBUG);
        config.getErrorTrackingConfig().setAutoCapture(true);
        config.getLogs().setServiceName("seatwork-android");
        config.getLogs().setEnvironment(BuildConfig.DEBUG ? "development" : "production");

        PostHogAndroid.Companion.setup(this, config);
        AppLog.info("app started", "version_code", BuildConfig.VERSION_CODE);
    }
}
