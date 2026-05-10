"""Cross-device neurosync metrics (slow layer).

This iteration implements ``rhythm_match`` from relative bandpower shares.
PLV / wPLI / coherence require buffered raw signal — scaffolds return empty.
"""

from __future__ import annotations

from typing import Dict, List, Optional

from config import SyncConfig


class SyncEngine:
    """Holds the latest per-device bandpower snapshot and computes sync edges."""

    def __init__(self, config: SyncConfig) -> None:
        self.config = config
        self._last_snapshot: Dict[str, Dict[str, float]] = {}

    def update(self, per_device_bandpower: Dict[str, Dict[str, float]]) -> None:
        """Replace the in-memory snapshot used by ``compute_rhythm_match``."""
        self._last_snapshot = {k: dict(v) for k, v in per_device_bandpower.items()}

    def compute_rhythm_match(
        self,
        snapshot: Optional[Dict[str, Dict[str, float]]] = None,
        *,
        dom_min_share: Optional[float] = None,
        dom_min_edge: Optional[float] = None,
        allowed_bands: Optional[List[str]] = None,
    ) -> List[Dict[str, object]]:
        """Pairwise rhythm dominance match on normalized bandpower shares.

        Emits only edges with value >= ``dom_min_edge`` (after dominance checks).
        """
        if not self.config.enabled or "rhythm_match" not in self.config.metrics:
            return []

        snap = self._last_snapshot if snapshot is None else snapshot
        if not snap:
            return []

        d_share = float(self.config.dom_min_share if dom_min_share is None else dom_min_share)
        d_edge = float(self.config.dom_min_edge if dom_min_edge is None else dom_min_edge)
        bands = list(self.config.bands if allowed_bands is None else allowed_bands)
        if not bands:
            return []

        shares: Dict[str, Dict[str, float]] = {}
        doms: Dict[str, Optional[str]] = {}

        for label, bp in snap.items():
            total = sum(float(bp.get(b, 0.0) or 0.0) for b in bands)
            if total <= 0.0:
                total = 1e-12
            s = {b: float(bp.get(b, 0.0) or 0.0) / total for b in bands}
            shares[label] = s
            dom = max(s, key=s.get)
            doms[label] = dom if s[dom] >= d_share else None

        labels = sorted(shares.keys())
        out: List[Dict[str, object]] = []
        for i in range(len(labels)):
            for j in range(i + 1, len(labels)):
                a, b = labels[i], labels[j]
                for band in bands:
                    if doms.get(a) != band or doms.get(b) != band:
                        continue
                    val = max(0.0, 1.0 - abs(shares[a][band] - shares[b][band]))
                    if val < d_edge:
                        continue
                    pair_key = f"{a}_{b}"
                    out.append(
                        {
                            "pair": pair_key,
                            "metric": "rhythm_match",
                            "band": band,
                            "value": float(val),
                        }
                    )
        return out

    def compute_plv(self) -> List[Dict[str, object]]:
        """TODO: Phase-2 PLV from Hilbert phase — not implemented."""
        return []

    def compute_wpli(self) -> List[Dict[str, object]]:
        """TODO: Phase-2 wPLI — not implemented."""
        return []

    def compute_coherence(self) -> List[Dict[str, object]]:
        """TODO: Phase-2 magnitude-squared coherence — not implemented."""
        return []
