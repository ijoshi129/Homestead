// In-process change signals for live updates. Homestead runs as a single
// container, so a module-level channel map is sufficient — no Redis/LISTEN.
// Mutations call signalHousehold(); open SSE streams subscribe per household.
// Stored on globalThis so dev hot-reload and route-chunk isolation share it.

type Listener = () => void;

const globalForEvents = globalThis as unknown as { homesteadEventChannels?: Map<string, Set<Listener>> };

function channels() {
  return (globalForEvents.homesteadEventChannels ??= new Map<string, Set<Listener>>());
}

export function signalHousehold(householdId: string) {
  const listeners = channels().get(householdId);
  if (!listeners) return;
  for (const listener of listeners) {
    try { listener(); } catch { /* a dead stream must not break the mutation */ }
  }
}

export function subscribeHousehold(householdId: string, listener: Listener) {
  const map = channels();
  const set = map.get(householdId) ?? new Set<Listener>();
  set.add(listener);
  map.set(householdId, set);
  return () => {
    set.delete(listener);
    if (!set.size) map.delete(householdId);
  };
}
