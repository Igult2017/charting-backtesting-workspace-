package com.dtb.ingestor;

import org.apache.avro.Schema;
import org.apache.avro.generic.GenericData;
import org.apache.avro.generic.GenericRecord;
import org.apache.parquet.avro.AvroParquetWriter;
import org.apache.parquet.hadoop.metadata.CompressionCodecName;
import org.apache.hadoop.conf.Configuration;
import org.apache.hadoop.fs.Path;

import java.io.IOException;
import java.nio.file.Files;
import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Writes CanonicalBar and NewsEvent records to partitioned Parquet files.
 *
 * Bar partition path: data/{asset_class}/{symbol}/{year}/{month}/part-000.parquet
 * News partition path: data/news/{year}/{month}/part-000.parquet
 * All timestamps stored as UTC epoch milliseconds.
 */
public class ParquetWriter {

    private static final Schema BAR_SCHEMA = Schema.createRecord(
            "CanonicalBar", null, "com.dtb.ingestor", false);

    static {
        List<Schema.Field> fields = new ArrayList<>();
        fields.add(new Schema.Field("symbol", Schema.create(Schema.Type.STRING), null, null));
        fields.add(new Schema.Field("asset_class", Schema.create(Schema.Type.STRING), null, null));
        fields.add(new Schema.Field("ts_utc_ms", Schema.create(Schema.Type.LONG), null, null));
        fields.add(new Schema.Field("bid_open", Schema.create(Schema.Type.DOUBLE), null, null));
        fields.add(new Schema.Field("bid_high", Schema.create(Schema.Type.DOUBLE), null, null));
        fields.add(new Schema.Field("bid_low", Schema.create(Schema.Type.DOUBLE), null, null));
        fields.add(new Schema.Field("bid_close", Schema.create(Schema.Type.DOUBLE), null, null));
        fields.add(new Schema.Field("ask_open", Schema.create(Schema.Type.DOUBLE), null, null));
        fields.add(new Schema.Field("ask_high", Schema.create(Schema.Type.DOUBLE), null, null));
        fields.add(new Schema.Field("ask_low", Schema.create(Schema.Type.DOUBLE), null, null));
        fields.add(new Schema.Field("ask_close", Schema.create(Schema.Type.DOUBLE), null, null));
        fields.add(new Schema.Field("volume", Schema.create(Schema.Type.DOUBLE), null, null));
        fields.add(new Schema.Field("source", Schema.create(Schema.Type.STRING), null, null));
        fields.add(new Schema.Field("flags", Schema.create(Schema.Type.INT), null, null));
        BAR_SCHEMA.setFields(fields);
    }

    private static final Schema NEWS_SCHEMA = Schema.createRecord(
            "NewsEvent", null, "com.dtb.ingestor", false);

    static {
        List<Schema.Field> fields = new ArrayList<>();
        fields.add(new Schema.Field("ts_utc_ms", Schema.create(Schema.Type.LONG), null, null));
        fields.add(new Schema.Field("currency", Schema.create(Schema.Type.STRING), null, null));
        fields.add(new Schema.Field("impact", Schema.create(Schema.Type.STRING), null, null));
        fields.add(new Schema.Field("title", Schema.create(Schema.Type.STRING), null, null));
        fields.add(new Schema.Field("description", Schema.create(Schema.Type.STRING), null, null));
        fields.add(new Schema.Field("actual", Schema.create(Schema.Type.STRING), null, null));
        fields.add(new Schema.Field("forecast", Schema.create(Schema.Type.STRING), null, null));
        fields.add(new Schema.Field("previous", Schema.create(Schema.Type.STRING), null, null));
        fields.add(new Schema.Field("source", Schema.create(Schema.Type.STRING), null, null));
        NEWS_SCHEMA.setFields(fields);
    }

    /** Write bars grouped by partition, return number of partition files written. */
    public static int writeBars(List<CanonicalBar> bars, java.nio.file.Path outputRoot) throws IOException {
        Map<String, List<CanonicalBar>> groups = new HashMap<>();
        for (CanonicalBar b : bars) {
            String key = partitionKey(b);
            groups.computeIfAbsent(key, k -> new ArrayList<>()).add(b);
        }

        int written = 0;
        for (Map.Entry<String, List<CanonicalBar>> e : groups.entrySet()) {
            String key = e.getKey();
            List<CanonicalBar> group = e.getValue();

            group.sort((a, b) -> Long.compare(a.tsUtcMs, b.tsUtcMs));

            java.nio.file.Path partitionDir = outputRoot.resolve(key);
            Files.createDirectories(partitionDir);
            java.nio.file.Path outFile = partitionDir.resolve("part-000.parquet");

            Configuration conf = new Configuration();
            conf.set("dfs.permissions", "false");
            conf.set("mapreduce.fileoutputcommitter.algorithm.version", "2");
            Path hadoopPath = new Path(outFile.toUri());

            AvroParquetWriter.Builder<GenericRecord> builder =
                    AvroParquetWriter.<GenericRecord>builder(hadoopPath)
                            .withSchema(BAR_SCHEMA)
                            .withConf(conf);
            try (var writer = builder.build()) {
                for (CanonicalBar b : group) {
                    GenericRecord record = new GenericData.Record(BAR_SCHEMA);
                    record.put("symbol", b.symbol);
                    record.put("asset_class", b.assetClass);
                    record.put("ts_utc_ms", b.tsUtcMs);
                    record.put("bid_open", b.bidOpen);
                    record.put("bid_high", b.bidHigh);
                    record.put("bid_low", b.bidLow);
                    record.put("bid_close", b.bidClose);
                    record.put("ask_open", b.askOpen);
                    record.put("ask_high", b.askHigh);
                    record.put("ask_low", b.askLow);
                    record.put("ask_close", b.askClose);
                    record.put("volume", b.volume);
                    record.put("source", b.source);
                    record.put("flags", b.flags);
                    writer.write(record);
                }
            }
            written++;
        }
        return written;
    }

    /** Write news events grouped by month partition, return number of partition files written. */
    public static int writeNews(List<NewsEvent> events, java.nio.file.Path outputRoot) throws IOException {
        Map<String, List<NewsEvent>> groups = new HashMap<>();
        for (NewsEvent e : events) {
            String key = newsPartitionKey(e);
            groups.computeIfAbsent(key, k -> new ArrayList<>()).add(e);
        }

        int written = 0;
        for (Map.Entry<String, List<NewsEvent>> e : groups.entrySet()) {
            String key = e.getKey();
            List<NewsEvent> group = e.getValue();

            group.sort((a, b) -> Long.compare(a.tsUtcMs, b.tsUtcMs));

            java.nio.file.Path partitionDir = outputRoot.resolve(key);
            Files.createDirectories(partitionDir);
            java.nio.file.Path outFile = partitionDir.resolve("part-000.parquet");

            Configuration conf = new Configuration();
            conf.set("dfs.permissions", "false");
            conf.set("mapreduce.fileoutputcommitter.algorithm.version", "2");
            Path hadoopPath = new Path(outFile.toUri());

            AvroParquetWriter.Builder<GenericRecord> builder =
                    AvroParquetWriter.<GenericRecord>builder(hadoopPath)
                            .withSchema(NEWS_SCHEMA)
                            .withConf(conf);
            try (var writer = builder.build()) {
                for (NewsEvent n : group) {
                    GenericRecord record = new GenericData.Record(NEWS_SCHEMA);
                    record.put("ts_utc_ms", n.tsUtcMs);
                    record.put("currency", n.currency);
                    record.put("impact", n.impact);
                    record.put("title", n.title);
                    record.put("description", n.description);
                    record.put("actual", n.actual);
                    record.put("forecast", n.forecast);
                    record.put("previous", n.previous);
                    record.put("source", n.source);
                    writer.write(record);
                }
            }
            written++;
        }
        return written;
    }

    private static String partitionKey(CanonicalBar b) {
        Instant instant = Instant.ofEpochMilli(b.tsUtcMs);
        String year = DateTimeFormatter.ofPattern("yyyy").withZone(ZoneId.of("UTC")).format(instant);
        String month = DateTimeFormatter.ofPattern("MM").withZone(ZoneId.of("UTC")).format(instant);
        return b.assetClass + "/" + b.symbol + "/" + year + "/" + month;
    }

    private static String newsPartitionKey(NewsEvent e) {
        Instant instant = Instant.ofEpochMilli(e.tsUtcMs);
        String year = DateTimeFormatter.ofPattern("yyyy").withZone(ZoneId.of("UTC")).format(instant);
        String month = DateTimeFormatter.ofPattern("MM").withZone(ZoneId.of("UTC")).format(instant);
        return "news/" + year + "/" + month;
    }
}