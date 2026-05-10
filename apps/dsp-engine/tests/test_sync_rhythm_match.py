"""Unit tests for ``rhythm_match`` neurosync edges."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

_SRC = Path(__file__).resolve().parents[1] / "src"
if str(_SRC) not in sys.path:
    sys.path.insert(0, str(_SRC))

from config import SyncConfig  # noqa: E402
from sync import SyncEngine  # noqa: E402


class TestRhythmMatch(unittest.TestCase):
    def test_pair_emits_when_dominant_band_agrees(self) -> None:
        cfg = SyncConfig(
            enabled=True,
            metrics=["rhythm_match"],
            bands=["theta", "alpha", "beta", "gamma"],
            dom_min_share=0.40,
            dom_min_edge=0.6,
        )
        eng = SyncEngine(cfg)
        snap = {
            "1": {"theta": 0.5, "alpha": 0.2, "beta": 0.2, "gamma": 0.1},
            "2": {"theta": 0.42, "alpha": 0.2, "beta": 0.2, "gamma": 0.18},
        }
        out = eng.compute_rhythm_match(snap)
        self.assertEqual(len(out), 1)
        e = out[0]
        self.assertEqual(e["pair"], "1_2")
        self.assertEqual(e["metric"], "rhythm_match")
        self.assertEqual(e["band"], "theta")
        self.assertAlmostEqual(float(e["value"]), 1.0 - abs(0.5 - 0.42), places=9)

    def test_dom_min_share_blocks_weak_dominance(self) -> None:
        cfg = SyncConfig(
            enabled=True,
            metrics=["rhythm_match"],
            bands=["theta", "alpha", "beta", "gamma"],
            dom_min_share=0.40,
            dom_min_edge=0.6,
        )
        eng = SyncEngine(cfg)
        snap = {
            "1": {"theta": 0.34, "alpha": 0.33, "beta": 0.33, "gamma": 0.0},
            "2": {"theta": 0.50, "alpha": 0.2, "beta": 0.2, "gamma": 0.1},
        }
        self.assertEqual(eng.compute_rhythm_match(snap), [])

    def test_dom_min_edge_filters_near_matches(self) -> None:
        cfg = SyncConfig(
            enabled=True,
            metrics=["rhythm_match"],
            bands=["theta", "alpha", "beta", "gamma"],
            dom_min_share=0.40,
            dom_min_edge=0.95,
        )
        eng = SyncEngine(cfg)
        snap = {
            "1": {"theta": 0.50, "alpha": 0.2, "beta": 0.2, "gamma": 0.1},
            "2": {"theta": 0.42, "alpha": 0.2, "beta": 0.2, "gamma": 0.18},
        }
        self.assertEqual(eng.compute_rhythm_match(snap), [])


if __name__ == "__main__":
    unittest.main()
