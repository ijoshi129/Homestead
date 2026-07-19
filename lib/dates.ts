// Pure date math + occurrence logic, ported from Latch (src/dates.js) and made
// data-driven: no DB access here — callers load the lease and events and pass
// them in. All month stepping is numeric on ISO strings — Date-object month
// arithmetic skips months when a UTC-parsed date lands on the 31st locally.

export const pad = (n: number) => String(n).padStart(2, "0");

export const localIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const todayIso = () => localIso(new Date());

// add k months to an ISO date, clamping the day to the target month's length
export function addMonthsIso(iso: string, k: number) {
  let [y, m] = iso.slice(0, 10).split("-").map(Number);
  const d = Number(iso.slice(8, 10));
  m += k;
  y += Math.floor((m - 1) / 12);
  m = (((m - 1) % 12) + 12) % 12 + 1;
  const dim = new Date(y, m, 0).getDate();
  return `${y}-${pad(m)}-${pad(Math.min(d, dim))}`;
}

export const daysBetween = (aIso: string, bIso: string) =>
  Math.round((new Date(bIso).getTime() - new Date(aIso).getTime()) / 864e5);

export const fmtMoney = (cents: number) =>
  "$" + (cents / 100).toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: cents % 100 ? 2 : 0 });

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function fmtDate(iso: string, withYear = true) {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}${withYear ? ", " + y : ""}`;
}

export const fmtDay = (iso: string) => ({ mm: MONTHS[Number(iso.slice(5, 7)) - 1], dd: String(Number(iso.slice(8, 10))) });

// Timestamps arrive either as Date objects (Drizzle timestamp columns), plain
// YYYY-MM-DD strings (date columns), or full ISO strings. Normalize any of
// them to a local YYYY-MM-DD for display.
export function localDateOfTs(ts: string | Date) {
  if (!ts) return "";
  if (ts instanceof Date) return localIso(ts);
  if (ts.length <= 10) return ts.slice(0, 10);
  const normalized = ts.replace(" ", "T");
  return localIso(new Date(/Z|[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : normalized + "Z"));
}

export type EventRecur = "none" | "monthly" | "quarterly" | "yearly";
export type EventSource = "app" | "ics";

export type OccurrenceInput = {
  lease: { startOn: string; endOn: string } | null;
  events: Array<{ id: string; title: string; eventOn: string; recur: EventRecur; note: string; source: EventSource }>;
};

export type Occurrence = {
  kind: "walkthrough" | "lease_end" | "custom";
  id?: string;
  title: string;
  date: string;
  note: string;
  recur?: EventRecur;
  source?: EventSource;
};

// Upcoming occurrences (events + derived lease dates), sorted by date.
// Rent is deliberately NOT tracked here (it lives in the bills ledger).
export function occurrences(input: OccurrenceInput, fromIso: string, months = 12): Occurrence[] {
  const out: Occurrence[] = [];
  const until = addMonthsIso(fromIso, months);
  const { lease, events } = input;

  if (lease) {
    // derived: walkthrough reminder (14 days before end) + lease end —
    // bounded by the horizon like everything else, so move-out chatter only
    // appears once it's actually near
    const remind = new Date(lease.endOn + "T12:00:00");
    remind.setDate(remind.getDate() - 14);
    const remindIso = localIso(remind);
    if (remindIso <= until && remindIso >= fromIso) out.push({ kind: "walkthrough", date: remindIso, title: "Record move-out walkthrough", note: "reminder created from lease end" });
    if (lease.endOn <= until && lease.endOn >= fromIso) out.push({ kind: "lease_end", date: lease.endOn, title: "Lease ends", note: "deposit return window starts" });
  }

  for (const ev of events) {
    if (ev.recur === "none") {
      if (ev.eventOn >= fromIso && ev.eventOn <= until) out.push({ kind: "custom", id: ev.id, title: ev.title, note: ev.note, recur: ev.recur, source: ev.source, date: ev.eventOn });
      continue;
    }
    const step = ev.recur === "monthly" ? 1 : ev.recur === "quarterly" ? 3 : 12;
    for (let k = 0; k < 240; k++) {
      const iso = addMonthsIso(ev.eventOn, k * step);
      if (iso > until) break;
      if (iso < fromIso) continue;
      out.push({ kind: "custom", id: ev.id, title: ev.title, note: ev.note, recur: ev.recur, source: ev.source, date: iso });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// Home's deadline pod: only looks 3 months out — beyond that, "nothing soon"
// beats an anxiety countdown to a date a year away.
export function nextDeadline(input: OccurrenceInput, today: string): Occurrence | null {
  return occurrences(input, today, 3).find((o) => o.date >= today) ?? null;
}

export function leaseProgress(lease: { startOn: string; endOn: string }, today: string) {
  const total = daysBetween(lease.startOn, lease.endOn) + 1;
  const day = Math.min(Math.max(daysBetween(lease.startOn, today) + 1, 0), total);
  return { day, total, left: Math.max(daysBetween(today, lease.endOn), 0), pct: Math.round((day / total) * 100) };
}
