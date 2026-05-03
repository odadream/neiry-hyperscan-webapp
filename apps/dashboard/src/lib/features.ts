// Dashboard feature flags. All `v3` flags default OFF until each phase ships.

export const FEATURES = {
  /** Master switch: render the new v3 layout (TopBar + 12-card grid + bottom row). */
  dashboardV3: false,
  /** Cytoscape directed sync graph instead of the legacy heatmap. */
  syncGraphV3: false,
  /** Per-channel quality bars and not-on-head overlay on DeviceCard. */
  qualityUI: false,
  /** Real-time artifact strip on DeviceCard (60s timeline). */
  artifactDetection: false,
  /** Per-device 30s calibration panel and Calibrate button on DeviceCard. */
  calibrationPanel: false,
  /** Show Validate (impedance) button + ImpedanceModal. */
  impedanceUI: false,
  /** Bipolar derivation toggle on DeviceCard. */
  bipolarMode: false,
  /** Recording panel + per-device REC indicator. */
  sessionRecorder: false,
  /** Global Controls bar (Scan / Connect All / Start All / Stop All / etc.). */
  globalControls: false,
  /** System Reboot button + sequencer dialog. */
  systemReboot: false,
} as const;

export type FeatureFlag = keyof typeof FEATURES;
