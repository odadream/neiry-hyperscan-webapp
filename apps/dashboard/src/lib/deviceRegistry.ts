/**
 * Static 12-slot device registry used by Dashboard v3 to render placeholder
 * cards even when a slot is not yet discovered/connected.
 *
 * Source of truth: `apps/dsp-engine/config.json` -> `devices[]`.
 * Keep this list in sync manually when adding/swapping headbands. Slots whose
 * `serial === 'tbd'` are reserved placeholders for future hardware and render
 * as a faded "empty slot" card in the UI.
 */

export interface DeviceRegistryEntry {
  /** Lab label, also used as `id` on td.frame.v1 etc. */
  label: string;
  /** Factory serial (or `'tbd'` for an unfilled slot). */
  serial: string;
  /** Lowercase MAC with colons. Placeholder MACs `00:00:00:00:00:0X` for tbd slots. */
  mac: string;
  /** 0-indexed slot in the 12-card grid. */
  slot: number;
}

export const DEVICE_REGISTRY: readonly DeviceRegistryEntry[] = [
  { slot: 0, label: '1', serial: '820976', mac: 'c3:d3:02:0e:6a:a8' },
  { slot: 1, label: '2', serial: '822058', mac: 'fc:e3:27:df:34:61' },
  { slot: 2, label: '3', serial: '822204', mac: 'c1:ce:e2:e5:3b:a8' },
  { slot: 3, label: '4', serial: '821654', mac: 'c0:33:3e:e4:e5:1c' },
  { slot: 4, label: '5', serial: '822222', mac: 'c1:b9:9b:4e:88:70' },
  { slot: 5, label: '6', serial: '822273', mac: 'd3:78:f1:2d:93:bd' },
  { slot: 6, label: '7', serial: '822096', mac: 'd3:a1:df:fd:ec:98' },
  { slot: 7, label: '8', serial: 'tbd', mac: '00:00:00:00:00:08' },
  { slot: 8, label: '9', serial: 'tbd', mac: '00:00:00:00:00:09' },
  { slot: 9, label: '10', serial: 'tbd', mac: '00:00:00:00:00:0a' },
  { slot: 10, label: '11', serial: 'tbd', mac: '00:00:00:00:00:0b' },
  { slot: 11, label: '12', serial: 'tbd', mac: '00:00:00:00:00:0c' },
] as const;

/** True for slots reserved for future hardware (no real headband bound yet). */
export function isPlaceholderSlot(entry: DeviceRegistryEntry): boolean {
  return entry.serial === 'tbd';
}

/** MAC short form ("6a:a8") used as a compact display label. */
export function macShort(mac: string): string {
  const clean = mac.replace(/:/g, '').toLowerCase();
  return clean.length >= 4 ? `${clean.slice(-4, -2)}:${clean.slice(-2)}` : clean;
}
