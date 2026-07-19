"use client";

// One EventSource per household, shared app-wide. Server pings arrive as
// "changed" messages; we debounce a burst of mutations into a single
// window-level "homestead:changed" event that data hooks listen for.
// Polling stays underneath as the fallback when the stream is down.

export const LIVE_EVENT = "homestead:changed";

let current: { householdId: string; source: EventSource } | null = null;
let debounce: number | undefined;

export function ensureLiveStream(householdId: string) {
  if (typeof window === "undefined" || !householdId) return;
  if (current?.householdId === householdId && current.source.readyState !== EventSource.CLOSED) return;
  current?.source.close();
  const source = new EventSource(`/api/households/${householdId}/events`);
  source.onmessage = () => {
    window.clearTimeout(debounce);
    debounce = window.setTimeout(() => window.dispatchEvent(new CustomEvent(LIVE_EVENT)), 250);
  };
  current = { householdId, source };
}
