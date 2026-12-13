from aird_agent.hosts.jsd.bindings import JsdBindings
from aird_agent.hosts.jsd.assistant_measurements import FAILURE, quantities


def test_known_kb_citations_must_support_local_measurements():
    binding = JsdBindings()
    title, data = "e" + "a" * 24, "e" + "b" * 24
    body = r"Sample Z was held at $- 23 ^ { \circ } \mathsf { C }$ for 5 minutes. The modulus was 0.9 MPa."
    evidence = {eid: {"text": text, "source": {"kind": "KB_PUBLICATION", "title": "Materials study",
                                              "document_id": "doc", "publication_id": "pub", "version_id": "version"}}
                for eid, text in [(title, "Authors A and B (2022), Figure 3b."), (data, body)]}
    run = {"profile": "assistant", "evidence": evidence}
    answer = f"材料记录于 2022 年，含 CaCl₂ [E:{title}]。样品在 −23 ℃ 放置 300 秒后模量为900 kPa [E:{data}]。"
    assert binding.validate_output(run, answer) == (answer, True)
    wrong = f"材料研究 [E:{data}]。模量为 900 kPa [E:{title}]。"
    assert not binding.validate_output(run, wrong)[1]
    diagnostic = binding.output_diagnostics(run, wrong)
    assert diagnostic["code"] == FAILURE
    assert diagnostic["issues"][0]["cited_evidence_ids"] == [title]
    assert [item["citation"] for item in diagnostic["available_evidence"]] == [f"[E:{data}]"]
    assert body == diagnostic["available_evidence"][0]["excerpt"]
    assert not binding.validate_output(run, f"在 +23 °C 条件下取得该结果 [E:{data}]。")[1]
    assert binding.validate_output(run, f"材料研究于 2022 年发表，提及 CaCl₂ [E:{title}]。")[1]


def test_temperature_and_fracture_units_allow_typesetting_without_changing_sign():
    assert set(quantities("−６１℃、3,400 J/m²")) == set(quantities(r"$- 61 \ ^ { \circ } \mathrm{C}$, 3400 J m⁻²"))
    assert set(quantities("-61°C")) != set(quantities("61°C"))


def test_mixed_sources_cannot_hide_an_unsupported_value_and_repair_can_use_a_qualitative_passage():
    from aird_agent.hosts.jsd.assistant_measurements import measurement_diagnostics, measurement_issues

    paragraph = ("The sample retained its conductivity after cooling. The authors also observed that its "
                 "appearance remained stable throughout this particular test.")
    evidence = {"kb": {"source": {"kind": "KB_PUBLICATION"}, "text": paragraph},
                "record": {"source": {"kind": "BUSINESS_RECORD"}, "text": "Product A batch status: active."}}
    answer = "The sample retained its conductivity at -16 °C [E:kb] [E:record]."
    assert len(measurement_issues(answer, evidence)) == 1
    diag = measurement_diagnostics({"evidence": evidence, "turn_evidence_ids": ["kb"]}, answer)
    assert diag["available_evidence"] == [{"citation": "[E:kb]", "title": None, "excerpt": paragraph}]
