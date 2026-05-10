// G-D D-2: directed neurosync graph rendered with Cytoscape.
//
// Layout: 12 nodes placed on a fixed circle (deterministic positions so the
// picture doesn't dance when pairs flicker on/off). Edges encode one
// (metric, band) at a time selected from the toolbar; `linkWidth` scales
// linearly with `value` and `linkColor` follows a fixed band palette.
//
// Re-render budget: we apply matrix updates at most every `MIN_REDRAW_MS`
// (currently 100 ms => 10 fps) to keep the canvas responsive even when DSP
// emits at frame rate.

import { useEffect, useMemo, useRef, useState } from 'react';
import CytoscapeComponent from 'react-cytoscapejs';
import type { Core, ElementDefinition, EventObject, StylesheetStyle } from 'cytoscape';
import { Network } from 'lucide-react';
import { useSyncMatrixStore, type SyncPair } from '@/stores/syncMatrixStore';
import { DEVICE_REGISTRY, isPlaceholderSlot } from '@/lib/deviceRegistry';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const BAND_COLOR: Record<string, string> = {
  theta: '#d97706',
  alpha: '#2563eb',
  beta: '#9333ea',
  gamma: '#db2777',
};

const MIN_VISIBLE = 0.05;
const MIN_REDRAW_MS = 100;

function buildNodes(): ElementDefinition[] {
  const n = DEVICE_REGISTRY.length;
  const radius = 220;
  const cx = 260;
  const cy = 240;
  return DEVICE_REGISTRY.map((entry, i) => {
    const angle = (i / n) * Math.PI * 2 - Math.PI / 2;
    const x = cx + radius * Math.cos(angle);
    const y = cy + radius * Math.sin(angle);
    return {
      data: {
        id: entry.label,
        label: entry.label,
        placeholder: isPlaceholderSlot(entry),
      },
      position: { x, y },
      classes: isPlaceholderSlot(entry) ? 'placeholder' : '',
    } as ElementDefinition;
  });
}

function buildEdges(
  pairs: SyncPair[],
  metric: string,
  band: string,
): ElementDefinition[] {
  const edges: ElementDefinition[] = [];
  for (const p of pairs) {
    const v = p.v[metric]?.[band];
    if (v == null) continue;
    if (Math.abs(v) < MIN_VISIBLE) continue;
    edges.push({
      data: {
        id: `${p.a}_${p.b}_${metric}_${band}`,
        source: p.a,
        target: p.b,
        value: v,
        band,
        metric,
      },
    });
  }
  return edges;
}

function buildStylesheet(): StylesheetStyle[] {
  // The `mapData(...)` strings are valid Cytoscape style values at runtime but
  // the TypeScript surface only types width/opacity as PropertyValue<…, number>.
  // We cast the inner style objects to `unknown` to keep ergonomics.
  return [
    {
      selector: 'node',
      style: {
        'background-color': '#1e293b',
        label: 'data(label)',
        color: '#f8fafc',
        'font-size': 14,
        'font-weight': 700,
        'text-valign': 'center',
        'text-halign': 'center',
        width: 36,
        height: 36,
        'border-width': 2,
        'border-color': '#0f172a',
      } as unknown as StylesheetStyle['style'],
    },
    {
      selector: 'node.placeholder',
      style: {
        'background-color': '#cbd5e1',
        color: '#475569',
        'border-color': '#94a3b8',
        opacity: 0.6,
      } as unknown as StylesheetStyle['style'],
    },
    {
      selector: 'edge',
      style: {
        width: 'mapData(value, 0, 1, 1, 9)',
        'line-color': 'data(color)',
        opacity: 'mapData(value, 0, 1, 0.15, 0.95)',
        'curve-style': 'straight',
        'target-arrow-shape': 'none',
      } as unknown as StylesheetStyle['style'],
    },
    {
      selector: 'edge:selected',
      style: {
        'line-color': '#0ea5e9',
        width: 6,
        opacity: 1,
      } as unknown as StylesheetStyle['style'],
    },
  ];
}

interface SelectedEdge {
  a: string;
  b: string;
  values: Record<string, Record<string, number>>;
  x: number;
  y: number;
}

export function SyncGraph() {
  const metrics = useSyncMatrixStore((s) => s.metrics);
  const bands = useSyncMatrixStore((s) => s.bands);
  const pairs = useSyncMatrixStore((s) => s.pairs);
  const ts = useSyncMatrixStore((s) => s.ts);

  const cyRef = useRef<Core | null>(null);
  const lastRenderRef = useRef(0);
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [metric, setMetric] = useState<string>('plv');
  const [band, setBand] = useState<string>('alpha');
  const [selected, setSelected] = useState<SelectedEdge | null>(null);

  const resolvedMetric = useMemo(() => {
    if (metrics.length > 0 && !metrics.includes(metric)) return metrics[0] ?? metric;
    return metric;
  }, [metrics, metric]);

  const resolvedBand = useMemo(() => {
    if (bands.length > 0 && !bands.includes(band)) return bands[0] ?? band;
    return band;
  }, [bands, band]);

  const syncSourceGuess = useMemo(() => {
    // Store is built from either:
    // - sync.matrix.v1 (metrics can be 3-4: plv/wpli/coherence/rhythm_match)
    // - td.frame.v1.sync (single metric + bands)
    // This is a heuristic; values correctness still comes from WS payloads.
    return metrics.length > 1 ? 'sync.matrix.v1' : 'td.frame.v1';
  }, [metrics.length]);

  const availableMetrics = metrics.length > 0 ? metrics : ['plv'];
  const availableBands = bands.length > 0 ? bands : ['alpha'];

  const edgeStats = useMemo(() => {
    let edges = 0;
    let maxAbs = 0;
    for (const p of pairs) {
      const v = p.v[resolvedMetric]?.[resolvedBand];
      const num = typeof v === 'number' ? v : 0;
      const abs = Math.abs(num);
      if (abs >= MIN_VISIBLE) edges += 1;
      if (abs > maxAbs) maxAbs = abs;
    }
    return { edges, maxAbs };
  }, [pairs, resolvedMetric, resolvedBand]);

  const edgesByBandForMetric = useMemo(() => {
    const out: Record<string, number> = {};
    for (const b of availableBands) out[b] = 0;
    for (const p of pairs) {
      const byBand = p.v[resolvedMetric] ?? {};
      for (const b of availableBands) {
        const num = typeof byBand[b] === 'number' ? byBand[b] : 0;
        if (Math.abs(num) >= MIN_VISIBLE) out[b] += 1;
      }
    }
    return out;
  }, [pairs, resolvedMetric, availableBands]);

  const edgesByMetricForBand = useMemo(() => {
    const out: Record<string, number> = {};
    for (const m of availableMetrics) out[m] = 0;
    for (const p of pairs) {
      for (const m of availableMetrics) {
        const num = typeof p.v[m]?.[resolvedBand] === 'number' ? p.v[m]?.[resolvedBand] : 0;
        if (Math.abs(num) >= MIN_VISIBLE) out[m] += 1;
      }
    }
    return out;
  }, [pairs, availableMetrics, resolvedBand]);

  const nodes = useMemo(() => buildNodes(), []);
  const stylesheet = useMemo(() => buildStylesheet(), []);

  // Apply edge updates onto the cytoscape Core directly (instead of forcing
  // React to re-render with new `elements`) — this keeps the layout stable.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;

    const apply = (): void => {
      lastRenderRef.current = Date.now();
      cy.batch(() => {
        cy.edges().remove();
        const edges = buildEdges(pairs, resolvedMetric, resolvedBand);
        for (const e of edges) {
          const data = e.data as { id?: string; source?: string; target?: string; value?: number; band?: string };
          cy.add({
            group: 'edges',
            data: {
              ...data,
              color: BAND_COLOR[resolvedBand] ?? '#475569',
            },
          });
        }
      });
    };

    const since = Date.now() - lastRenderRef.current;
    if (since >= MIN_REDRAW_MS) {
      apply();
    } else if (!pendingTimerRef.current) {
      pendingTimerRef.current = setTimeout(() => {
        pendingTimerRef.current = null;
        apply();
      }, MIN_REDRAW_MS - since);
    }
  }, [pairs, resolvedMetric, resolvedBand]);

  // Cleanup any pending redraw timer.
  useEffect(() => {
    return () => {
      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    };
  }, []);

  function attachCy(cy: Core): void {
    cyRef.current = cy;
    cy.on('tap', 'edge', (evt: EventObject) => {
      const edge = evt.target as { data: () => { source: string; target: string } };
      const data = edge.data();
      const pair = pairs.find(
        (p) => (p.a === data.source && p.b === data.target) ||
               (p.a === data.target && p.b === data.source),
      );
      if (!pair) {
        setSelected(null);
        return;
      }
      const renderedPos = (evt as unknown as { renderedPosition: { x: number; y: number } })
        .renderedPosition;
      setSelected({
        a: pair.a,
        b: pair.b,
        values: pair.v,
        x: renderedPos?.x ?? 0,
        y: renderedPos?.y ?? 0,
      });
    });
    cy.on('tap', (evt: EventObject) => {
      if (evt.target === cy) setSelected(null);
    });
  }

  return (
    <div className="bg-white rounded-lg border border-slate-200 shadow-sm p-3 h-full flex flex-col relative">
      <div className="flex items-center justify-between mb-2 gap-2">
        <h3 className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
          <Network className="w-3.5 h-3.5" />
          Sync Graph
        </h3>
        <div className="flex items-center gap-1.5">
          <Select value={resolvedMetric} onValueChange={setMetric}>
            <SelectTrigger className="h-7 text-[11px] w-[100px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {availableMetrics.map((m) => (
                <SelectItem key={m} value={m} className="text-[11px]">
                  {m.toUpperCase()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={resolvedBand} onValueChange={setBand}>
            <SelectTrigger className="h-7 text-[11px] w-[90px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {availableBands.map((b) => (
                <SelectItem key={b} value={b} className="text-[11px]">
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="inline-block w-2 h-2 rounded-full"
                      style={{ background: BAND_COLOR[b] ?? '#475569' }}
                    />
                    {b}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 items-center text-[9px] text-slate-500">
        <span className="font-mono">{syncSourceGuess}</span>
        <span>
          metric: <span className="font-mono text-slate-700">{resolvedMetric.toUpperCase()}</span>
        </span>
        <span>
          band: <span className="font-mono text-slate-700">{resolvedBand}</span>
        </span>
        <span>
          edges≥{MIN_VISIBLE}: <span className="font-mono text-slate-700">{edgeStats.edges}</span>
        </span>
        <span>
          max|v|: <span className="font-mono text-slate-700">{edgeStats.maxAbs.toFixed(2)}</span>
        </span>
        <span className="text-slate-400">
          metrics: {availableMetrics.map((m) => m.toUpperCase()).join(', ')}
        </span>
      </div>
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 items-center text-[9px] text-slate-500">
        <span>
          edges per band (metric={resolvedMetric}):{' '}
          {availableBands.map((b) => `${b}=${edgesByBandForMetric[b]}`).join(' · ')}
        </span>
        <span className="text-slate-400">
          edges per metric (band={resolvedBand}):{' '}
          {availableMetrics.map((m) => `${m}=${edgesByMetricForBand[m]}`).join(' · ')}
        </span>
      </div>
      <div className="flex-1 min-h-[260px] relative">
        <CytoscapeComponent
          elements={nodes}
          stylesheet={stylesheet}
          cy={attachCy}
          style={{ width: '100%', height: '100%' }}
          autoungrabify
          autounselectify={false}
          boxSelectionEnabled={false}
          minZoom={0.5}
          maxZoom={2}
          wheelSensitivity={0.2}
        />
        {selected && (
          <div
            className="absolute z-10 bg-white border border-slate-300 rounded-md shadow-lg p-2 text-[11px] font-mono pointer-events-none"
            style={{ left: selected.x + 12, top: selected.y + 12 }}
          >
            <div className="font-semibold text-slate-800 mb-1">
              {selected.a} ↔ {selected.b}
            </div>
            {availableMetrics.map((m) => (
              <div key={m} className="text-slate-600">
                <span className="text-slate-500">{m}:</span>{' '}
                {availableBands
                  .map((b) => `${b[0]}=${(selected.values[m]?.[b] ?? 0).toFixed(2)}`)
                  .join(' · ')}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="mt-2 flex items-center justify-between text-[9px] text-slate-400">
        <span>{pairs.length} pairs · band {resolvedBand}</span>
        <span>updated {ts ? new Date(ts).toLocaleTimeString() : '—'}</span>
      </div>
    </div>
  );
}
