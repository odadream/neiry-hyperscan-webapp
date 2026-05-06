// Neiry BLE Core — Device registry (single source of truth)
// AGENT-NOTE: При добавлении нового устройства обновляйте ТОЛЬКО этот файл.
// .kimi/DEVICES.db.md и docs/ синхронизируются вручную.

/** Full device entry with metadata. */
export interface DeviceEntry {
  /** Factory serial number (e.g. '822058'). */
  serial: string;
  /** Human-readable name. */
  name: string;
  /** Physical color or label for lab inventory. */
  color: string;
  /** Lifecycle status. */
  status: 'active' | 'validated' | 'unpaired' | 'failed';
  /** Free-form lab notes. */
  notes?: string;
}

/** Canonical registry of all known Headband Pro devices. */
export const DEVICE_REGISTRY: Record<string, DeviceEntry> = {
  'fc:e3:27:df:34:61': {
    serial: '822058',
    name: 'Headband Pro',
    color: '2',
    status: 'active',
    notes: 'Primary test device; little-endian EEG confirmed',
  },
  'c0:33:3e:e4:e5:1c': {
    serial: '821654',
    name: 'Headband Pro',
    color: '4',
    status: 'validated',
  },
  'c1:ce:e2:e5:3b:a8': {
    serial: '822204',
    name: 'Headband Pro',
    color: '3',
    status: 'validated',
  },
  'c3:d3:02:0e:6a:a8': {
    serial: '820976',
    name: 'Headband Pro',
    color: '1',
    status: 'active',
    notes: 'Saturated values, check scaling',
  },
  'c1:b9:9b:4e:88:70': {
    serial: '822222',
    name: 'Headband Pro',
    color: '5',
    status: 'active',
  },
  'd3:78:f1:2d:93:bd': {
    serial: '822273',
    name: 'Headband Pro',
    color: '6',
    status: 'active',
  },
  'd3:a1:df:fd:ec:98': {
    serial: '822096',
    name: 'Headband Pro',
    color: '7',
    status: 'active',
  },
  'c8:58:70:49:aa:78': {
    serial: '821113',
    name: 'Headband Pro',
    color: '13',
    status: 'active',
  },
  'ce:ab:93:4c:8a:c7': {
    serial: '821071',
    name: 'Headband Pro',
    color: '12',
    status: 'active',
  },
  'f1:61:ad:fa:f8:a5': {
    serial: '820907',
    name: 'Headband Pro',
    color: '11',
    status: 'active',
  },
  'f9:fc:e1:2b:b6:98': {
    serial: '821648',
    name: 'Headband Pro',
    color: '9',
    status: 'active',
  },
  'da:c1:43:e4:5d:b0': {
    serial: '820965',
    name: 'Headband Pro',
    color: '10',
    status: 'active',
  },
  'c6:82:ae:cb:63:26': {
    serial: '821477',
    name: 'Headband Pro',
    color: '8',
    status: 'active',
  },
};

/** Quick MAC → serial lookup (useful for OSC/LSL labels). */
export const DEVICE_SERIALS: Record<string, string> = Object.fromEntries(
  Object.entries(DEVICE_REGISTRY).map(([mac, entry]) => [mac, entry.serial])
);

/** Set of known MAC addresses for membership tests during scan. */
export const KNOWN_DEVICE_MACS = new Set(Object.keys(DEVICE_REGISTRY));

/** Lookup by BLE MAC (case-insensitive). */
export function getDeviceByMac(mac: string): DeviceEntry | undefined {
  return DEVICE_REGISTRY[mac.toLowerCase()];
}

/** Lookup by factory serial number. */
export function getDeviceBySerial(
  serial: string
): { mac: string; entry: DeviceEntry } | undefined {
  const found = Object.entries(DEVICE_REGISTRY).find(([, e]) => e.serial === serial);
  return found ? { mac: found[0], entry: found[1] } : undefined;
}
