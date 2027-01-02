package com.jaimaa.seatwork;

import com.posthog.PostHog;

import java.util.HashMap;
import java.util.Map;

/** One Java entry point for PostHog events (the Kotlin default arguments are not visible from Java). */
final class Analytics {
    private Analytics() { }

    /** keyValues = "name", value, "name", value, ... */
    static void capture(String event, Object... keyValues) {
        Map<String, Object> properties = new HashMap<>();
        for (int k = 0; k + 1 < keyValues.length; k += 2) properties.put((String) keyValues[k], keyValues[k + 1]);
        PostHog.Companion.capture(event, null, properties, null, null, null, null, null);
    }
}
