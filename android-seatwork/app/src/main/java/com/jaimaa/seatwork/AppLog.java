package com.jaimaa.seatwork;

import com.posthog.PostHog;

import java.util.HashMap;
import java.util.Map;

/**
 * Dedicated logger for PostHog Logs. Only lines written through this class are exported;
 * android.util.Log output stays on the device. Never pass user data, URLs or file names.
 */
final class AppLog {
    private AppLog() { }

    /** keyValues = "name", value, "name", value, ... */
    static void info(String message, Object... keyValues) {
        PostHog.Companion.getLogger().info(message, attributes(keyValues));
    }

    static void warn(String message, Object... keyValues) {
        PostHog.Companion.getLogger().warn(message, attributes(keyValues));
    }

    static void error(String message, Object... keyValues) {
        PostHog.Companion.getLogger().error(message, attributes(keyValues));
    }

    private static Map<String, Object> attributes(Object[] keyValues) {
        Map<String, Object> attributes = new HashMap<>();
        for (int k = 0; k + 1 < keyValues.length; k += 2) attributes.put((String) keyValues[k], keyValues[k + 1]);
        return attributes;
    }
}
