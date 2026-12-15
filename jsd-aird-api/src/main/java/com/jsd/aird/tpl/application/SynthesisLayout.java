package com.jsd.aird.tpl.application;

import java.util.Map;

/** One-based Excel anchors in the reviewed blanks. Runtime bindings follow the labels. */
record SynthesisLayout(int process, int appearance, int results, int best,
                       String designFields, String processFields, String appearanceFields, String resultFields) {
    static final Map<String,SynthesisLayout> ALL = Map.of(
        com.jsd.aird.shared.lab.UnifiedLabTemplateCodes.SMALL_MOLECULE, new SynthesisLayout(38, 45, 49, 57,
            "solidMass theoreticalHalfSolids actualHalfSolids theoreticalHydroxyl conversion theoreticalMass productMass recovery catalyst reactionEnvironment reactionControl endpoint",
            "summary purificationSummary temperature vacuumTemperature additionTemperature time",
            "beforePurification afterPurification afterCooling",
            "viscosity solids refractiveIndex purity yield ir nmr productionInspection"),
        "EXP_ACRYLIC_WATER", new SynthesisLayout(37, 45, 50, 58,
            "monomerMass initiator theoreticalHydroxyl theoreticalAcid silicon fluorine hydrophilicMonomer neutralization uvMonomer oilPolymerSolids vacuumSolids emulsifiedSolids",
            "summary additionTemperature additionTime holdingTemperature holdingTime solventRemovalTemperature neutralizationTemperature emulsificationTemperature",
            "addition holding vacuum neutralized emulsified",
            "viscosity holdingSolids vacuumSolids emulsifiedSolids conversion ph particleSize fineness"),
        "EXP_ACRYLIC_OIL", new SynthesisLayout(34, 39, 42, 45,
            "monomerMass initiator theoreticalHydroxyl theoreticalAcid silicon fluorine nco uvMonomer theoreticalSolids",
            "summary additionTemperature additionTime holdingTemperature holdingTime",
            "addition holding dischargeCooled",
            "viscosity solids conversion"),
        "EXP_PU_WATER", new SynthesisLayout(32, 38, 42, 47,
            "solidMass silicon fluorine hydrophilicMonomer neutralization uvMonomer theoreticalSolids",
            "summary oilDispersionTemperature dispersionTime emulsificationTemperature emulsificationTime waterAddition",
            "dispersed emulsified cooled30",
            "viscosity solids ph particleSize fineness"),
        "EXP_PU_OIL", new SynthesisLayout(35, 41, 45, 49,
            "solidMass theoreticalMass productMass recovery silicon fluorine nco uvMonomer theoreticalSolids vacuumSolids",
            "summary temperature vacuumTemperature additionTemperature additionTime time",
            "beforePurification afterPurification afterCooling",
            "viscosity solids refractiveIndex water"),
        "EXP_SILANE_HYDROLYSIS", new SynthesisLayout(41, 51, 55, 65,
            "solidMass reactionSolids solvent trimethoxy dimethoxy methoxy t3T2 nanoSilica waterAddition uv catalyst methoxyWaterRatio yield",
            "summary temperature vacuumTemperature additionTemperature additionTime time extractionCount extractionTemperature decolorizationTemperature decolorizationCount",
            "beforePurification afterPurification afterCooling",
            "viscosity solids refractiveIndex molecularWeight water conductivity ph irSimilarity yield particleSize"));

    static String[] codes(String prefix, String names) {
        return java.util.Arrays.stream(names.split(" ")).map(name -> prefix + "." + name).toArray(String[]::new);
    }
}
