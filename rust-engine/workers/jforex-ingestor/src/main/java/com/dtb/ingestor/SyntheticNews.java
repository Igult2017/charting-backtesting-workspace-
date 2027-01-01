package com.dtb.ingestor;

import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;

/** Generate synthetic news events for pipeline testing. */
public class SyntheticNews {

    private static final String[] CURRENCIES = {"EUR", "USD", "GBP", "JPY", "AUD", "CHF", "CAD", "NZD"};
    private static final String[] IMPACTS = {"High", "Medium", "Low"};
    private static final String[] TITLES = {
        "Interest Rate Decision",
        "CPI Inflation Rate",
        "GDP Growth Rate",
        "Employment Change",
        "Unemployment Rate",
        "Retail Sales",
        "Manufacturing PMI",
        "Services PMI",
        "Trade Balance",
        "Consumer Confidence",
        "Central Bank Speech",
        "FOMC Meeting Minutes"
    };
    private static final String[] SOURCES = {"ForexFactory", "Investing.com", "DailyFX", "Reuters", "Bloomberg"};

    private static final Random RANDOM = new Random(42);

    public static List<NewsEvent> generate(int count) {
        List<NewsEvent> events = new ArrayList<>();
        long now = Instant.now().toEpochMilli();
        long oneYearMs = 365L * 24 * 60 * 60 * 1000;

        for (int i = 0; i < count; i++) {
            // Random time within the last year
            long ts = now - RANDOM.nextLong(oneYearMs);
            
            // Align to hour boundaries for realism
            ts = ts - (ts % (60 * 60 * 1000));

            String currency = CURRENCIES[RANDOM.nextInt(CURRENCIES.length)];
            String impact = IMPACTS[RANDOM.nextInt(IMPACTS.length)];
            String title = TITLES[RANDOM.nextInt(TITLES.length)];
            String source = SOURCES[RANDOM.nextInt(SOURCES.length)];

            // Generate realistic values based on event type
            String actual = generateValue();
            String forecast = generateValue();
            String previous = generateValue();
            String description = String.format("%s for %s. Actual: %s, Forecast: %s, Previous: %s", 
                    title, currency, actual, forecast, previous);

            events.add(new NewsEvent(ts, currency, impact, title, description,
                    actual, forecast, previous, source));
        }

        // Sort by timestamp
        events.sort((a, b) -> Long.compare(a.tsUtcMs, b.tsUtcMs));
        return events;
    }

    private static String generateValue() {
        double val = RANDOM.nextGaussian() * 2.0 + 50.0; // Center around 50 for PMI, etc.
        if (RANDOM.nextBoolean()) {
            return String.format("%.1f%%", val / 10.0); // Percentage
        } else {
            return String.format("%.1f", val); // Index value
        }
    }
}