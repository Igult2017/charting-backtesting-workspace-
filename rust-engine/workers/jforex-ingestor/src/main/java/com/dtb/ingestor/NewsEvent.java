package com.dtb.ingestor;

import java.time.Instant;

/** NewsEvent data model for economic calendar events. */
public class NewsEvent {
    public final long tsUtcMs;
    public final String currency;
    public final String impact;      // "High", "Medium", "Low"
    public final String title;
    public final String description;
    public final String actual;
    public final String forecast;
    public final String previous;
    public final String source;

    public NewsEvent(long tsUtcMs, String currency, String impact,
                     String title, String description,
                     String actual, String forecast, String previous,
                     String source) {
        this.tsUtcMs = tsUtcMs;
        this.currency = currency;
        this.impact = impact;
        this.title = title;
        this.description = description;
        this.actual = actual;
        this.forecast = forecast;
        this.previous = previous;
        this.source = source;
    }

    public String getImpactColor() {
        switch (impact.toLowerCase()) {
            case "high": return "#ef4444";   // red
            case "medium": return "#f97316"; // orange
            case "low": return "#eab308";    // yellow
            default: return "#6b7280";       // gray
        }
    }

    @Override
    public String toString() {
        return String.format("NewsEvent{ts=%s, currency=%s, impact=%s, title=%s}",
                Instant.ofEpochMilli(tsUtcMs), currency, impact, title);
    }
}