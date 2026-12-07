package com.jsd.aird.kb.infrastructure;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.IntConsumer;

import com.jsd.aird.kb.application.KnowledgePdfTranslationService.Languages;

final class TranslationSegments {
    private static final int BATCH_CHARS = 6_000;
    private static final int BATCH_ITEMS = 48;
    private final List<Segment> segments = new ArrayList<>();

    void add(String text, Consumer<String> write) {
        if (text == null || text.codePoints().noneMatch(Character::isLetter)) return;
        segments.add(new Segment(text, write));
    }

    int size() {
        return segments.size();
    }

    void apply(KnowledgeTranslationModel model, Languages languages, IntConsumer progress) {
        var unique = new LinkedHashMap<String, List<Consumer<String>>>();
        for (var segment : segments) unique.computeIfAbsent(segment.text(), key -> new ArrayList<>()).add(segment.write());
        var entries = new ArrayList<>(unique.entrySet());
        for (int offset = 0; offset < entries.size();) {
            int size = 0;
            int end = offset;
            while (end < entries.size() && end - offset < BATCH_ITEMS) {
                int next = entries.get(end).getKey().length();
                if (end > offset && size + next > BATCH_CHARS) break;
                size += next;
                end++;
            }
            var batch = entries.subList(offset, end);
            var result = model.translate(batch.stream().map(java.util.Map.Entry::getKey).toList(), languages);
            for (int i = 0; i < batch.size(); i++) {
                String translated = result.get(i);
                for (var write : batch.get(i).getValue()) write.accept(translated);
            }
            offset = end;
            progress.accept(10 + (int) (80L * offset / entries.size()));
        }
    }

    private record Segment(String text, Consumer<String> write) {}
}
