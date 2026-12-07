package com.jsd.aird.shared.office;

import java.util.function.Consumer;

public final class ExperimentWorkbookProgress {
    public enum Stage {
        CONVERTING_WORKBOOK(20),
        READING_STRUCTURE(25),
        PROCESSING_WORKBOOK_IMAGES(60);

        private final int percent;
        Stage(int percent) { this.percent = percent; }
        public int percent() { return percent; }
    }

    private static final ThreadLocal<Consumer<Stage>> CURRENT = new ThreadLocal<>();
    private ExperimentWorkbookProgress() {}

    public static Scope reportTo(Consumer<Stage> consumer) {
        var previous = CURRENT.get();
        CURRENT.set(consumer);
        return () -> {
            if (previous == null) CURRENT.remove();
            else CURRENT.set(previous);
        };
    }

    public static void report(Stage stage) {
        var consumer = CURRENT.get();
        if (consumer != null) consumer.accept(stage);
    }

    @FunctionalInterface
    public interface Scope extends AutoCloseable {
        @Override void close();
    }
}
