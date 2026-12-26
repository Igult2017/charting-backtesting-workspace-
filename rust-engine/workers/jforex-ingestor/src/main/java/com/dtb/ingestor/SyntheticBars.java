package com.dtb.ingestor;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

/**
 * Deterministic synthetic bar generator for pipeline end-to-end testing
 * when no live JForex connection is available. Fully reproducible from seed.
 */
public class SyntheticBars {

  private static final Random RNG = new Random(0x9E3779B9L);

  private static double nextDouble() {
    return RNG.nextDouble();
  }

  public static List<CanonicalBar> generate(com.dukascopy.api.Instrument symbol,
                                            String assetClass, int count) {
    String sym = symbol.name();
    int digits = digitsFor(sym);
    double pip = pipFor(sym);
    double spread = spreadFor(sym);
    double base = baseFor(sym);

    long nowMs = System.currentTimeMillis();
    long intervalMs = 900_000; // 15 minutes
    long startMs = nowMs - (count * intervalMs);

    List<CanonicalBar> bars = new ArrayList<>(count);
    double price = base * (0.985 + nextDouble() * 0.03);

    long seedBase = 0;
    for (char c : sym.toCharArray()) {
      seedBase += (int) c;
    }
    seedBase *= 13;

    long seed = seedBase;
    for (int i = 0; i < count; i++) {
      long ts = startMs + i * intervalMs;
      long s1 = seed + i * 7 + 1;
      long s2 = seed + i * 7 + 2;
      long s3 = seed + i * 7 + 3;
      long s4 = seed + i * 7 + 4;

      double step = pip * 2.2;
      double delta = (seededRandom(s1) - 0.495) * step;
      double bidOpen = round(price, digits);
      double bidClose = round(bidOpen + delta, digits);
      double bidHigh = round(Math.max(bidOpen, bidClose) + seededRandom(s2) * pip, digits);
      double bidLow = round(Math.min(bidOpen, bidClose) - seededRandom(s3) * pip, digits);

      double askOpen = round(bidOpen + spread, digits);
      double askClose = round(bidClose + spread, digits);
      double askHigh = round(bidHigh + spread, digits);
      double askLow = round(bidLow + spread, digits);

      double volume = round(500 + seededRandom(s4) * 4500, 2);

      int flags = 0;
      if (i > 0 && (ts - (startMs + (i - 1) * intervalMs)) > intervalMs * 2) {
        flags |= 2; // FLAG_SESSION_GAP
      }

      bars.add(new CanonicalBar(
          sym, assetClass, ts,
          bidOpen, bidHigh, bidLow, bidClose,
          askOpen, askHigh, askLow, askClose,
          volume, "jforex-synthetic", flags));

      price = bidClose;
    }
    return bars;
  }

  private static double seededRandom(long seed) {
    double x = Math.sin(seed) * 10000.0;
    return x - Math.floor(x);
  }

  private static double round(double value, int digits) {
    double scale = Math.pow(10, digits);
    return Math.round(value * scale) / scale;
  }

  private static int digitsFor(String sym) {
    return switch (sym) {
      case "EURUSD", "GBPUSD", "AUDUSD" -> 5;
      case "GBPJPY" -> 3;
      case "XAUUSD", "BTCUSD" -> 2;
      default -> 5;
    };
  }

  private static double pipFor(String sym) {
    return switch (sym) {
      case "EURUSD", "GBPUSD", "AUDUSD" -> 0.0001;
      case "GBPJPY" -> 0.01;
      case "XAUUSD" -> 0.1;
      case "BTCUSD" -> 1.0;
      default -> 0.0001;
    };
  }

  private static double spreadFor(String sym) {
    return switch (sym) {
      case "EURUSD" -> 0.00012;
      case "GBPUSD" -> 0.00015;
      case "GBPJPY" -> 0.022;
      case "AUDUSD" -> 0.00014;
      case "XAUUSD" -> 0.32;
      case "BTCUSD" -> 18.0;
      default -> 0.00012;
    };
  }

  private static double baseFor(String sym) {
    return switch (sym) {
      case "EURUSD" -> 1.08420;
      case "GBPUSD" -> 1.26840;
      case "GBPJPY" -> 194.280;
      case "AUDUSD" -> 0.65420;
      case "XAUUSD" -> 2642.50;
      case "BTCUSD" -> 96420.00;
      default -> 1.0;
    };
  }
}
