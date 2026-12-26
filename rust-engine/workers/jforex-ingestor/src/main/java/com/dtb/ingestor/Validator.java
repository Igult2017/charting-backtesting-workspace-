package com.dtb.ingestor;

import java.util.ArrayList;
import java.util.List;

/** Validates CanonicalBar lists per Phase 1 ingestion checklist (plan section 3.2). */
public class Validator {

  public static ValidationResult validate(List<CanonicalBar> bars) {
    List<String> errors = new ArrayList<>();
    Long prevTs = null;

    for (int i = 0; i < bars.size(); i++) {
      CanonicalBar b = bars.get(i);

      // Monotonic timestamps
      if (prevTs != null && b.tsUtcMs <= prevTs) {
        errors.add("bar " + i + ": non-monotonic ts " + b.tsUtcMs + " <= " + prevTs);
      }
      prevTs = b.tsUtcMs;

      // Price integrity: high >= max(open, close), low <= min(open, close)
      double maxOc = Math.max(b.bidOpen, b.bidClose);
      double minOc = Math.min(b.bidOpen, b.bidClose);
      if (b.bidHigh < maxOc) {
        errors.add("bar " + i + ": bid_high " + b.bidHigh + " < max(open,close)=" + maxOc);
      }
      if (b.bidLow > minOc) {
        errors.add("bar " + i + ": bid_low " + b.bidLow + " > min(open,close)=" + minOc);
      }
      if (b.bidHigh < b.bidLow) {
        errors.add("bar " + i + ": high < low");
      }

      // ask >= bid
      if (b.askOpen < b.bidOpen || b.askClose < b.bidClose) {
        errors.add("bar " + i + ": ask < bid");
      }
    }

    return new ValidationResult(errors.isEmpty(), errors);
  }

  public static class ValidationResult {
    public final boolean ok;
    public final List<String> errors;

    ValidationResult(boolean ok, List<String> errors) {
      this.ok = ok;
      this.errors = errors;
    }
  }
}
