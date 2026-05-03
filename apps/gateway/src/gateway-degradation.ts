// G-C.5 — Automatic Gateway degradation under sustained load signals.
//
// Uses hysteresis on top of the same heuristics as `gateway.health.v1.mode`
// (nominal fps vs actual, P2 drop burst). When triggered for ENTER_STREAK
// consecutive health intervals, applies:
//   - FrameClock + FrameAssembler half rate (nominal → floor(nominal/2))
//   - FrameAssembler sync bands reduced to a single band (`theta` only)
//   - WebSocket P2 FIFO cap forced to P2_FIFO_MAX_GC55 (48)
//
// Recovery after EXIT_STREAK consecutive intervals where actual fps meets
// the *current degraded* clock target (≥85%) and P2 delta is quiet.

import type { Unifier } from './unifier.js';

export interface GatewayDegradationTickInput {
  /** `FrameClock.getStats().actualFps` (sliding window). */
  actualFps: number;
  /** P2 drops since previous health interval. */
  p2Delta: number;
}

export interface GatewayDegradationSnapshot {
  active: boolean;
  nominalFpsTarget: number;
  effectiveFrameRateHz: number;
}

const ENTER_STREAK = 3;
const EXIT_STREAK = 5;
const BAD_FPS_RATIO = 0.8;
const GOOD_FPS_RATIO = 0.85;
const BAD_P2_DELTA = 100;
const GOOD_P2_DELTA = 20;

export interface GatewayDegradationControllerOptions {
  nominalFps: number;
  /** When false, `tick()` is a no-op (always reports inactive). */
  enabled: boolean;
}

export class GatewayDegradationController {
  private applied = false;
  private badStreak = 0;
  private goodStreak = 0;

  constructor(
    private readonly unifier: Unifier,
    private readonly opts: GatewayDegradationControllerOptions,
  ) {}

  tick(input: GatewayDegradationTickInput): GatewayDegradationSnapshot {
    const nominal = Math.max(1, Math.floor(this.opts.nominalFps));
    if (!this.opts.enabled || !this.unifier.isFrameMode()) {
      return {
        active: this.applied,
        nominalFpsTarget: nominal,
        effectiveFrameRateHz: this.unifier.getFrameClock()?.getStats().rateHz ?? nominal,
      };
    }

    const degradedHz = Math.max(1, Math.floor(nominal / 2));
    const targetClock = this.applied ? degradedHz : nominal;

    const badFps = nominal > 0 && input.actualFps < nominal * BAD_FPS_RATIO;
    const badP2 = input.p2Delta > BAD_P2_DELTA;
    const signalEnter = !this.applied && (badFps || badP2);

    const goodFps = targetClock > 0 && input.actualFps >= targetClock * GOOD_FPS_RATIO;
    const goodP2 = input.p2Delta <= GOOD_P2_DELTA;
    const signalRecover = this.applied && goodFps && goodP2;

    if (!this.applied) {
      if (signalEnter) {
        this.badStreak += 1;
        this.goodStreak = 0;
        if (this.badStreak >= ENTER_STREAK) {
          this.applied = true;
          this.badStreak = 0;
          this.unifier.applyPipelineDegradation(true);
          console.warn(
            `[G-C.5] Degradation ACTIVE — frame ${nominal}→${degradedHz} Hz, sync bands reduced, P2 cap tightened`,
          );
        }
      } else {
        this.badStreak = 0;
      }
    } else if (signalRecover) {
      this.goodStreak += 1;
      this.badStreak = 0;
      if (this.goodStreak >= EXIT_STREAK) {
        this.applied = false;
        this.goodStreak = 0;
        this.unifier.applyPipelineDegradation(false);
        console.warn(`[G-C.5] Degradation cleared — restored ${nominal} Hz frame + full sync + transport`);
      }
    } else {
      this.goodStreak = 0;
    }

    const eff = this.unifier.getFrameClock()?.getStats().rateHz ?? nominal;
    return {
      active: this.applied,
      nominalFpsTarget: nominal,
      effectiveFrameRateHz: eff,
    };
  }
}
