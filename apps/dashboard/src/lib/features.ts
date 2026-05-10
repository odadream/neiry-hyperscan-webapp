// Dashboard v3 feature flags — ON for the shipped Hyperscan lab UI (12-card grid, scoped commands).

export const FEATURES = {
  /** Master switch: render the new v3 layout (TopBar + 12-card grid + bottom row). */
  dashboardV3: true,
  /** Compact single-screen layout: no page scroll, inline fleet + command bar. */
  compactDashboard: true,
  /** Cytoscape directed sync graph instead of the legacy heatmap. */
  syncGraphV3: true,
  /** Per-channel quality bars and not-on-head overlay on DeviceCard. */
  qualityUI: true,
  /** Real-time artifact strip on DeviceCard (60s timeline). */
  artifactDetection: true,
  /** Per-device 30s calibration panel and Calibrate button on DeviceCard. */
  calibrationPanel: true,
  /** Show Validate (impedance) button + ImpedanceModal. */
  impedanceUI: true,
  /** Bipolar derivation toggle on DeviceCard. */
  bipolarMode: true,
  /** Recording panel + per-device REC indicator. */
  sessionRecorder: true,
  /** Global Controls bar (Scan / Connect All / Start All / Stop All / etc.). */
  globalControls: true,
  /** System Reboot button + sequencer dialog. */
  systemReboot: true,
  /** Cold-start cycle: StepPicker + OperatorNotesPanel (ui.event.v1). */
  operatorNotes: true,
} as const;

export type FeatureFlag = keyof typeof FEATURES;
