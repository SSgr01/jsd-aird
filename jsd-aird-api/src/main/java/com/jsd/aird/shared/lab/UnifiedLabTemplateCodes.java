package com.jsd.aird.shared.lab;

/** Stable identities for the standard experiment templates. */
public final class UnifiedLabTemplateCodes {
    public static final String TEST="EXP_TEST_UNIFIED";
    public static final String SYNTHESIS="EXP_SYNTHESIS_UNIFIED";
    public static final String SMALL_MOLECULE="EXP_SMALL_MOLECULE";
    public static final java.util.Map<String,String> SPECIALIZED = java.util.Map.of(
        SMALL_MOLECULE,"小分子原料合成",
        "EXP_ACRYLIC_WATER","丙烯酸聚合（水性）", "EXP_ACRYLIC_OIL","丙烯酸聚合（油性）",
        "EXP_PU_WATER","聚氨酯树脂（水性）", "EXP_PU_OIL","聚氨酯树脂（油性）",
        "EXP_SILANE_HYDROLYSIS","硅烷水解");
    // Later additions must not reactivate the legacy template during upgrades.
    public static final java.util.Set<String> INITIAL_CODES = SPECIALIZED.keySet().stream()
            .filter(code -> !SMALL_MOLECULE.equals(code)).collect(java.util.stream.Collectors.toUnmodifiableSet());
    public static final java.util.List<String> HISTORY = java.util.stream.Stream.concat(
        java.util.stream.Stream.of(TEST,SYNTHESIS), SPECIALIZED.keySet().stream().sorted()).toList();
    public static boolean isSynthesis(String code) {
        return SYNTHESIS.equals(code) || specialized(code);
    }
    public static boolean specialized(String code) { return code!=null && SPECIALIZED.containsKey(code); }
    public static boolean creatable(String code, boolean switched) {
        return TEST.equals(code) || SYNTHESIS.equals(code) || (switched && specialized(code));
    }
    public static String name(String code) {
        return TEST.equals(code) ? "测试实验" : SPECIALIZED.getOrDefault(code,"合成实验");
    }
    private UnifiedLabTemplateCodes() {}
    public static boolean contains(String code) { return TEST.equals(code)||isSynthesis(code); }
}
