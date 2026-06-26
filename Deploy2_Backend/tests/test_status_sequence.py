"""Unit tests for sequential stage completion rules in _apply_status_cascade."""

import pytest
from unittest.mock import MagicMock, patch
from app.services.asset_service import _apply_status_cascade
from app.models.asset import Asset


STAGES = ["1st Fix", "2nd Fix", "3rd Fix", "Test", "Commission", "Handover"]
DATE = "2026-05-27"


def _make_asset(project_id="proj1", asset_id="asset1"):
    a = MagicMock(spec=Asset)
    a.id = asset_id
    a.project_id = project_id
    return a


def _run_cascade(asset, field, value, status_cols, data, db=None):
    if db is None:
        db = MagicMock()
    _apply_status_cascade(db, asset, field, value, status_cols, "proj1", "user1", data)
    return data, db


# ── Forward cascade ────────────────────────────────────────────


class TestForwardCascade:
    def test_marks_target_stage(self):
        asset = _make_asset()
        data = {s: None for s in STAGES}
        data, _ = _run_cascade(asset, "1st Fix", DATE, STAGES, data)
        assert data["1st Fix"] == DATE

    def test_filling_middle_stage_auto_fills_earlier(self):
        """Setting 3rd Fix Done when 1st and 2nd are empty auto-fills them."""
        asset = _make_asset()
        data = {s: None for s in STAGES}
        data, _ = _run_cascade(asset, "3rd Fix", DATE, STAGES, data)
        assert data["1st Fix"] == DATE
        assert data["2nd Fix"] == DATE
        assert data["3rd Fix"] == DATE
        # Later stages remain empty
        assert data["Test"] is None
        assert data["Commission"] is None
        assert data["Handover"] is None

    def test_filling_last_stage_fills_all(self):
        asset = _make_asset()
        data = {s: None for s in STAGES}
        data, _ = _run_cascade(asset, "Handover", DATE, STAGES, data)
        for s in STAGES:
            assert data[s] == DATE

    def test_forward_cascade_does_not_overwrite_already_filled(self):
        asset = _make_asset()
        data = {s: None for s in STAGES}
        data["1st Fix"] = "2026-01-01"
        data, _ = _run_cascade(asset, "3rd Fix", DATE, STAGES, data)
        # Forward cascade should not overwrite the already-filled 1st Fix
        assert data["1st Fix"] == "2026-01-01"
        assert data["2nd Fix"] == DATE
        assert data["3rd Fix"] == DATE

    def test_first_stage_no_cascade_needed(self):
        asset = _make_asset()
        data = {s: None for s in STAGES}
        data, _ = _run_cascade(asset, "1st Fix", DATE, STAGES, data)
        assert data["1st Fix"] == DATE
        for s in STAGES[1:]:
            assert data[s] is None


# ── Reverse cascade ────────────────────────────────────────────


class TestReverseCascade:
    def test_clearing_stage_clears_all_later(self):
        """Clearing 3rd Fix must also clear Test, Commission, Handover."""
        asset = _make_asset()
        data = {s: DATE for s in STAGES}
        data, _ = _run_cascade(asset, "3rd Fix", "", STAGES, data)
        assert data["1st Fix"] == DATE
        assert data["2nd Fix"] == DATE
        assert data["3rd Fix"] == ""
        assert data["Test"] == ""
        assert data["Commission"] == ""
        assert data["Handover"] == ""

    def test_clearing_first_stage_clears_all(self):
        asset = _make_asset()
        data = {s: DATE for s in STAGES}
        data, _ = _run_cascade(asset, "1st Fix", "", STAGES, data)
        for s in STAGES:
            assert data[s] == ""

    def test_clearing_last_stage_only_clears_that_stage(self):
        asset = _make_asset()
        data = {s: DATE for s in STAGES}
        data, _ = _run_cascade(asset, "Handover", "", STAGES, data)
        for s in STAGES[:-1]:
            assert data[s] == DATE
        assert data["Handover"] == ""

    def test_clearing_already_empty_stage_no_change_to_later(self):
        asset = _make_asset()
        data = {s: None for s in STAGES}
        data["1st Fix"] = DATE
        data, _ = _run_cascade(asset, "2nd Fix", "", STAGES, data)
        assert data["1st Fix"] == DATE
        assert data["2nd Fix"] == ""
        # 3rd Fix and later were already empty — still empty
        for s in STAGES[2:]:
            assert data[s] is None

    def test_clearing_middle_does_not_touch_earlier(self):
        asset = _make_asset()
        data = {s: DATE for s in STAGES}
        data, _ = _run_cascade(asset, "2nd Fix", "", STAGES, data)
        assert data["1st Fix"] == DATE
        assert data["2nd Fix"] == ""
        assert data["3rd Fix"] == ""
        assert data["Test"] == ""


# ── No-gap invariant ───────────────────────────────────────────


class TestNoGapInvariant:
    def test_sequential_done_always_contiguous(self):
        """After any cascade, completed stages form a contiguous prefix."""
        asset = _make_asset()
        data = {s: None for s in STAGES}

        # Mark up to 3rd Fix
        for stage in ["1st Fix", "2nd Fix", "3rd Fix"]:
            _run_cascade(asset, stage, DATE, STAGES, data)

        filled = [s for s in STAGES if data[s] is not None and str(data[s]).strip()]
        assert filled == STAGES[:3]

    def test_reverse_cascade_maintains_contiguous_prefix(self):
        asset = _make_asset()
        data = {s: DATE for s in STAGES}

        # Undo from 3rd Fix
        _run_cascade(asset, "3rd Fix", "", STAGES, data)

        filled = [s for s in STAGES if data[s] is not None and str(data[s]).strip() != ""]
        assert filled == STAGES[:2]  # only 1st Fix + 2nd Fix remain
