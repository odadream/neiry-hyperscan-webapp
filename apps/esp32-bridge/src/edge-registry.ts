import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Loader for docs/devices/esp32-edge-registry.json — the lab catalogue of
 * physical ESP32 boards keyed by EFUSE base MAC. See
 * docs/ops/esp32-edge-registry.md.
 */

export interface EdgeRegistryEntry {
  label: string;
  baseMac: string | null;
  btMac?: string | null;
  board?: string;
  antenna?: string;
  notes?: string;
}

export interface EdgeRegistry {
  /** Lookup by lower-cased baseMac. */
  byBaseMac: Map<string, EdgeRegistryEntry>;
  /** Lookup by lower-cased btMac. */
  byBtMac: Map<string, EdgeRegistryEntry>;
  /** Source path for diagnostics. */
  sourcePath: string;
  /** Raw entries (sorted in source order). */
  entries: EdgeRegistryEntry[];
}

function defaultRegistryPath(): string {
  // bridge runs from apps/esp32-bridge/dist or /src, so the registry is up the tree.
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, '..', '..', '..', 'docs', 'devices', 'esp32-edge-registry.json');
}

export async function loadEdgeRegistry(path?: string): Promise<EdgeRegistry | null> {
  const sourcePath = path ?? process.env.ESP32_EDGE_REGISTRY ?? defaultRegistryPath();
  let raw: string;
  try {
    raw = await readFile(sourcePath, 'utf8');
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const modules = (parsed as { modules?: unknown }).modules;
  if (!Array.isArray(modules)) return null;

  const entries: EdgeRegistryEntry[] = [];
  const byBaseMac = new Map<string, EdgeRegistryEntry>();
  const byBtMac = new Map<string, EdgeRegistryEntry>();
  for (const item of modules) {
    if (typeof item !== 'object' || item === null) continue;
    const m = item as Record<string, unknown>;
    if (typeof m.label !== 'string' || m.label.length === 0) continue;
    const entry: EdgeRegistryEntry = {
      label: m.label,
      baseMac: typeof m.baseMac === 'string' && m.baseMac.length > 0 ? m.baseMac.toLowerCase() : null,
      btMac: typeof m.btMac === 'string' && m.btMac.length > 0 ? m.btMac.toLowerCase() : null,
      board: typeof m.board === 'string' ? m.board : undefined,
      antenna: typeof m.antenna === 'string' ? m.antenna : undefined,
      notes: typeof m.notes === 'string' ? m.notes : undefined,
    };
    entries.push(entry);
    if (entry.baseMac) byBaseMac.set(entry.baseMac, entry);
    if (entry.btMac) byBtMac.set(entry.btMac, entry);
  }
  return { byBaseMac, byBtMac, sourcePath, entries };
}

export function lookupEdge(reg: EdgeRegistry, mac: string | undefined): EdgeRegistryEntry | undefined {
  if (!mac) return undefined;
  const key = mac.toLowerCase();
  return reg.byBaseMac.get(key) ?? reg.byBtMac.get(key);
}

/** Reserved for tests / orchestrator scripts that want the same default path. */
export function getDefaultRegistryPath(): string {
  return defaultRegistryPath();
}

// Suppress unused-import warning when Node strips type-only imports.
void join;
