package com.dtb.ingestor;

/** CanonicalBar data model matching the Phase 1 Parquet schema. */
public class CanonicalBar {
  public final String symbol;
  public final String assetClass;
  public final long tsUtcMs;
  public final double bidOpen;
  public final double bidHigh;
  public final double bidLow;
  public final double bidClose;
  public final double askOpen;
  public final double askHigh;
  public final double askLow;
  public final double askClose;
  public final double volume;
  public final String source;
  public final int flags;

  public CanonicalBar(String symbol, String assetClass, long tsUtcMs,
                      double bidOpen, double bidHigh, double bidLow, double bidClose,
                      double askOpen, double askHigh, double askLow, double askClose,
                      double volume, String source, int flags) {
    this.symbol = symbol;
    this.assetClass = assetClass;
    this.tsUtcMs = tsUtcMs;
    this.bidOpen = bidOpen;
    this.bidHigh = bidHigh;
    this.bidLow = bidLow;
    this.bidClose = bidClose;
    this.askOpen = askOpen;
    this.askHigh = askHigh;
    this.askLow = askLow;
    this.askClose = askClose;
    this.volume = volume;
    this.source = source;
    this.flags = flags;
  }
}
