from rdkit import Chem, DataStructs, rdBase
from rdkit.Chem import Descriptors, rdFingerprintGenerator, rdMolDescriptors

from inputs import label, records


def read_structure(smiles):
    if not isinstance(smiles, str) or not 1 <= len(smiles) <= 4096:
        raise ValueError("SMILES must contain 1 to 4096 characters")
    options = Chem.SmilesParserParams()
    options.parseName = False
    options.allowCXSMILES = False
    with rdBase.BlockLogs():
        molecule = Chem.MolFromSmiles(smiles, options)
    if molecule is None or not molecule.GetNumAtoms():
        raise ValueError("invalid SMILES")
    if len(Chem.GetMolFrags(molecule)) != 1 or any(atom.GetAtomicNum() == 0 for atom in molecule.GetAtoms()):
        raise ValueError("select a single fully specified molecular structure")
    return molecule


def read_patterns(rows):
    patterns = {}
    for row in records(rows, "patterns", limit=20):
        name = label(row["label"], "pattern label")
        smarts = label(row["smarts"], "SMARTS")
        if len(smarts) > 512 or name in patterns:
            raise ValueError("patterns require unique labels and SMARTS of up to 512 characters")
        with rdBase.BlockLogs():
            pattern = Chem.MolFromSmarts(smarts)
        if pattern is None or not pattern.GetNumAtoms():
            raise ValueError(f"invalid SMARTS for {name}")
        patterns[name] = pattern
    return patterns


def describe(molecule, patterns):
    return {"canonical_smiles": Chem.MolToSmiles(molecule), "formula": rdMolDescriptors.CalcMolFormula(molecule),
            "molar_mass_g_mol": Descriptors.MolWt(molecule), "estimated_logp": Descriptors.MolLogP(molecule),
            "tpsa_angstrom2": Descriptors.TPSA(molecule), "h_bond_donors": Descriptors.NumHDonors(molecule),
            "h_bond_acceptors": Descriptors.NumHAcceptors(molecule),
            "matches": {name: molecule.HasSubstructMatch(pattern, useChirality=True) for name, pattern in patterns.items()}}


def run(payload):
    patterns = read_patterns(payload["patterns"]) if "patterns" in payload else {}
    reference = read_structure(payload["reference_smiles"]) if "reference_smiles" in payload else None
    fingerprint = rdFingerprintGenerator.GetMorganGenerator(radius=2, fpSize=2048, includeChirality=True)
    ref_fp = fingerprint.GetFingerprint(reference) if reference is not None else None
    result = []
    for row in records(payload["molecules"], "molecules", limit=200):
        name = label(row["label"], "molecule label")
        smiles = row.get("smiles")
        try:
            molecule = read_structure(smiles)
        except ValueError as exc:
            result.append({"label": name, "smiles": smiles, "error": str(exc)})
            continue
        properties = describe(molecule, patterns)
        if ref_fp is not None:
            properties["similarity"] = DataStructs.TanimotoSimilarity(ref_fp, fingerprint.GetFingerprint(molecule))
        result.append({"label": name, "smiles": smiles, **properties})
    return {"rdkit_version": rdBase.rdkitVersion, "molecules": result, "patterns": payload.get("patterns", []),
            "reference_smiles": payload.get("reference_smiles"),
            "similarity_method": "Tanimoto; Morgan bit fingerprint; radius 2; 2048 bits; chirality included" if ref_fp is not None else None,
            "scope": "descriptors for supplied discrete structures; no product or material performance prediction"}
