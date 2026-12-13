package com.jsd.aird.shared.business;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;

public final class SearchTerms {
    private SearchTerms() {}

    public static String contains(String text) {
        return "%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
    }

    /** Keep the complete phrase as an independent match. Short words alone are poor fallback keys. */
    public static List<String> keywords(String query) {
        if (query.codePoints().noneMatch(Character::isWhitespace)) return List.of();
        return Arrays.stream(query.toLowerCase(Locale.ROOT).split("(?U)\\s+"))
            .filter(word -> word.codePoints().filter(Character::isLetterOrDigit).count() >= 2)
            .distinct().limit(12).map(SearchTerms::contains).toList();
    }
}
