package com.jsd.aird.shared.lab;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

/** Business types of the published lab fields. No inference from a field's display unit. */
public final class LabFieldTypes {
    private LabFieldTypes() {}

    public static String standard(String code) {
        if (code.startsWith("hardness.") || code.startsWith("adhesion.")) return "grade";
        if (code.startsWith("appearance.")) return "string";
        if (code.matches("quv[.](10|30|50|100|150|200|250|300)[.](deltaE|uva|uvb|uvc|uvv|haze)")) return "number";
        return switch (code) {
            case "basic.date" -> "date";
            case "curing.time", "bake.time", "repair.time", "process.time", "process.additionTime",
                 "process.holdingTime", "process.dispersionTime", "process.emulsificationTime" -> "duration";
            case "process.extractionCount", "process.decolorizationCount", "abrasion.steel300g1cm",
                 "abrasion.steel500g1cm", "abrasion.steel1000g1cm", "abrasion.steel300g2cm",
                 "abrasion.steel500g2cm", "abrasion.steel1000g2cm", "abrasion.rca", "abrasion.eraser" -> "integer";
            case "basic.title", "basic.owner", "basic.project", "basic.projectNo", "basic.background",
                 "basic.purpose", "sample.number", "sample.experimentNo", "condition.substrate",
                 "condition.application", "curing.mode", "curing.equipment", "resin.materialCode",
                 "resin.composition", "resin.appearance", "resin.surfaceDry", "resin.coldStability",
                 "resin.heatStability", "resin.separation", "resin.compatibility", "resin.solubility",
                 "plan.detail", "plan.variable", "plan.shared", "plan.content", "coating.appearance",
                 "film.curing", "film.appearance", "boiling.appearance", "marker.blue", "marker.black",
                 "marker.double", "marker.fluorescent", "marker.dyne", "chemical.rain", "chemical.solvent",
                 "scratch.nail", "scratch.copper", "conclusion.main", "notes.text", "best.choice",
                 "design.reactionEnvironment", "design.reactionControl", "design.endpoint",
                 "process.summary", "process.purificationSummary", "process.waterAddition",
                 "product.ir", "product.nmr", "product.productionInspection",
                 "film.thickness", "optical.haze", "optical.transmittance",
                 "contact.water", "contact.hexadecane" -> "string";
            case "basic.temperature", "basic.humidity", "formula.total", "curing.temperature",
                 "bake.temperature", "curing.wavelength", "curing.intensity", "curing.energy",
                 "curing.ebEnergy", "curing.ebDose", "resin.solids", "resin.viscosity", "resin.water",
                 "resin.molecularWeight", "resin.irSimilarity", "resin.gcPurity", "resin.uvPeak",
                 "resin.refractiveIndex", "resin.density", "resin.fineness", "resin.particleSize",
                 "resin.particleSizeD10", "resin.particleSizeD50", "resin.particleSizeD90",
                 "resin.particleSizeMean", "resin.ph", "resin.surfaceTension", "resin.acidValue",
                 "resin.hydroxylValue", "resin.nco", "resin.conductivity", "resin.flashPoint",
                 "resin.fluorine", "resin.amineEquivalent", "coating.solids", "coating.viscosity",
                 "optical.gloss20", "optical.gloss60", "optical.gloss85",
                 "optical.deltaE", "optical.b", "optical.l",
                 "abrasion.taberHaze", "abrasion.taberTransmittance",
                 "contact.diiodomethane", "boiling.contactWater", "boiling.contactHexadecane",
                 "boiling.contactDiiodomethane", "mechanical.flexibility", "mechanical.curvature",
                 "chemical.mustard", "chemical.sunscreen", "aging.deltaE", "aging.quvDeltaE",
                 "mechanical.resistance", "mechanical.tensile", "mechanical.elongation", "mechanical.peel",
                 "mechanical.coatingElongation", "friction.static", "friction.dynamic",
                 "design.solidMass", "design.monomerMass", "design.theoreticalHalfSolids", "design.actualHalfSolids",
                 "design.theoreticalHydroxyl", "design.theoreticalAcid", "design.conversion", "design.theoreticalMass",
                 "design.productMass", "design.recovery", "design.catalyst", "design.initiator", "design.silicon",
                 "design.fluorine", "design.hydrophilicMonomer", "design.neutralization", "design.uvMonomer",
                 "design.oilPolymerSolids", "design.vacuumSolids", "design.emulsifiedSolids", "design.nco",
                 "design.theoreticalSolids", "design.reactionSolids", "design.solvent", "design.trimethoxy",
                 "design.dimethoxy", "design.methoxy", "design.t3T2", "design.nanoSilica", "design.waterAddition",
                 "design.uv", "design.methoxyWaterRatio", "design.yield", "process.temperature",
                 "process.vacuumTemperature", "process.additionTemperature", "process.holdingTemperature",
                 "process.solventRemovalTemperature", "process.neutralizationTemperature", "process.emulsificationTemperature",
                 "process.oilDispersionTemperature", "process.extractionTemperature", "process.decolorizationTemperature",
                 "product.viscosity", "product.holdingSolids", "product.vacuumSolids", "product.emulsifiedSolids",
                 "product.conversion", "product.ph", "product.particleSize", "product.fineness", "product.solids",
                 "product.refractiveIndex", "product.water", "product.molecularWeight", "product.conductivity",
                 "product.irSimilarity", "product.yield", "product.purity" -> "number";
            default -> throw new IllegalArgumentException("未配置实验字段类型：" + code);
        };
    }

    public static void configure(ObjectNode field) {
        var code=field.path("fieldCode").asText();
        var type=standard(code);
        field.put("valueType",type);
        field.put("resultKind",switch(type) {
            case "grade" -> code.startsWith("hardness.")?"HARDNESS":"ADHESION";
            case "number","integer","duration" -> "MIXED";
            default -> "TEXT";
        });
    }

    public static String valueType(JsonNode field) {
        return field.path("valueType").asText(switch(field.path("resultKind").asText()) {
            case "MIXED","NUMBER" -> "number";
            case "HARDNESS","ADHESION" -> "grade";
            default -> "string";
        });
    }
}
