import importlib.util
from pathlib import Path
import sys

import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from research.core import journal
from research.core.journal import ResearchLog


def test_new_process_resumes_variant_count_and_oos_flag(tmp_path):
    first = ResearchLog.resume("study", tmp_path, hypothesis="h", mechanism="m", in_sample_end="2022-01-01")
    first.record({"lookback": 5}, "return", 0.01, 100)
    first.mark_out_of_sample_used()
    first.save(tmp_path)
    second = ResearchLog.resume("study", tmp_path, hypothesis="h", mechanism="m", in_sample_end="2022-01-01")
    assert second.variants_tested == 1
    with pytest.raises(RuntimeError, match="樣本外已經用過"):
        second.mark_out_of_sample_used()
    with pytest.raises(ValueError, match="分界不可變更"):
        ResearchLog.resume("study", tmp_path, in_sample_end="2023-01-01")


def test_oos_flag_is_saved_before_evaluation_can_fail(tmp_path, monkeypatch):
    monkeypatch.setattr(journal, "JOURNAL_DIR", tmp_path)
    path = Path(__file__).resolve().parents[1] / "studies" / "01_short_term_reversal.py"
    spec = importlib.util.spec_from_file_location("reversal_study_test", path)
    study = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(study)
    log = ResearchLog(study="oos_test", hypothesis="h", mechanism="m")
    def fail_after_claim(*args):
        raise RuntimeError("evaluation failed")
    monkeypatch.setattr(study, "build_features", fail_after_claim)
    frame = pd.DataFrame({"date": pd.to_datetime(["2026-12-01"])})
    with pytest.raises(RuntimeError, match="evaluation failed"):
        study.stage_5_out_of_sample(frame, log, 5)
    restored = ResearchLog.load("oos_test", tmp_path)
    assert restored.out_of_sample_used
    with pytest.raises(RuntimeError, match="樣本外已經用過"):
        study.stage_5_out_of_sample(frame, restored, 5)
