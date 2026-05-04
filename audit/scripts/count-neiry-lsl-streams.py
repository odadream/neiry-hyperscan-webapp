#!/usr/bin/env python3
"""Emit a single integer for audit hardware preflight: Neiry-named EEG LSL streams.

Exit code always 0. Stdout:
  -1  pylsl import failed
   0+ stream count (resolve timeout 2.5s)
"""
from __future__ import annotations

import sys

try:
    import pylsl  # type: ignore
except ImportError:
    print(-1, flush=True)
    sys.exit(0)

streams = pylsl.resolve_streams(2.5)
n = len([s for s in streams if s.type() == 'EEG' and 'Neiry' in s.name()])
print(n, flush=True)
sys.exit(0)
