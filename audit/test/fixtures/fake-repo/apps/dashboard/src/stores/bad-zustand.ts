// Fixture: ?? [] inside a zustand selector (one line) — must trip INV-zustand-fresh-literal
import { create } from 'zustand';

export const useBadStore = create(() => ({
  items: [] as string[],
}));

export function hook() {
  return useBadStore((s) => s.items ?? []);
}
