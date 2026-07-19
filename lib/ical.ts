import "server-only";
import { and, eq, inArray, like, lt } from "drizzle-orm";
import { getDb } from "@/db";
import { calendarEvents, householdKv } from "@/db/schema";
import { ApiError } from "./http";
import { addMonthsIso, localIso, todayIso } from "./dates";

// Subscribed phone-calendar feed (e.g. iCloud "Public Calendar" webcal link),
// ported from Latch (src/ical.js) and scoped per household. One-way: the phone
// calendar is the source of truth; rows it owns are tagged source='ics' and
// keyed ics_uid = `${UID}#${occurrenceDate}`, so app-entered events are never
// touched.
//
// Repeat rules are expanded here into concrete dated rows (2 months back to
// 12 months ahead) rather than mapped onto the app's recur field. That's what
// makes single-occurrence edits on the phone stick: EXDATE drops the deleted
// date, a RECURRENCE-ID override replaces the moved or retitled one, and
// daily/weekly rules work at all.

const pad = (n: number) => String(n).padStart(2, "0");
const unesc = (s: string) => s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1");
const isoToDate = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d, 12); };
const addDays = (dt: Date, n: number) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + n, 12);
const WEEKDAYS: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

// ---------- household kv helpers ----------

export async function kvGet(householdId: string, key: string, fallback = "") {
  const [row] = await getDb().select({ value: householdKv.value }).from(householdKv)
    .where(and(eq(householdKv.householdId, householdId), eq(householdKv.key, key))).limit(1);
  return row?.value ?? fallback;
}

export async function kvSet(householdId: string, key: string, value: string) {
  await getDb().insert(householdKv).values({ householdId, key, value })
    .onConflictDoUpdate({ target: [householdKv.householdId, householdKv.key], set: { value, updatedAt: new Date() } });
}

export async function kvDelete(householdId: string, key: string) {
  await getDb().delete(householdKv).where(and(eq(householdKv.householdId, householdId), eq(householdKv.key, key)));
}

export async function kvPrunePrefix(householdId: string, prefix: string, olderThanIsoValue: string) {
  await getDb().delete(householdKv).where(and(
    eq(householdKv.householdId, householdId),
    like(householdKv.key, `${prefix}%`),
    lt(householdKv.value, olderThanIsoValue),
  ));
}

// ---------- parsing ----------

// DTSTART comes in three shapes: all-day (VALUE=DATE), floating/TZID local
// time, or UTC (trailing Z). All-day and TZID keep their literal date; UTC
// converts to server-local. Returns { date, time } (time '' for all-day).
function parseDtstart(value: string): { date: string; time: string } | null {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})\d{2}(Z?))?/);
  if (!m) return null;
  const [, y, mo, d, hh, mm, z] = m;
  if (hh === undefined) return { date: `${y}-${mo}-${d}`, time: "" };
  if (z) {
    const local = new Date(`${y}-${mo}-${d}T${hh}:${mm}:00Z`);
    return { date: localIso(local), time: local.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) };
  }
  const h = Number(hh);
  return { date: `${y}-${mo}-${d}`, time: `${((h + 11) % 12) + 1}:${mm} ${h < 12 ? "AM" : "PM"}` };
}

// "2TU" → 2nd Tuesday, "-1FR" → last Friday; null when the month lacks one
function nthWeekdayOfMonth(ym: string, n: number, wd: number) {
  const [y, m] = ym.split("-").map(Number);
  const dim = new Date(y, m, 0).getDate();
  let day: number;
  if (n > 0) {
    const off = (wd - new Date(y, m - 1, 1, 12).getDay() + 7) % 7;
    day = 1 + off + (n - 1) * 7;
  } else {
    const off = (new Date(y, m - 1, dim, 12).getDay() - wd + 7) % 7;
    day = dim - off + (n + 1) * 7;
  }
  return day >= 1 && day <= dim ? `${ym}-${pad(day)}` : null;
}

function rruleParts(rrule: string): Record<string, string> {
  return Object.fromEntries(rrule.split(";").map((kv) => kv.split("=")));
}

export function freqLabel(rrule: string | undefined) {
  if (!rrule) return "";
  const p = rruleParts(rrule);
  const n = Math.max(1, Number(p.INTERVAL) || 1);
  const unit = ({ DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" } as Record<string, string>)[p.FREQ];
  if (!unit) return "repeats";
  return n === 1 ? ({ day: "daily", week: "weekly", month: "monthly", year: "yearly" } as Record<string, string>)[unit] : `every ${n} ${unit}s`;
}

// Expand an RRULE from its series start into concrete ISO dates up to
// `untilIso` (the sync horizon), honoring INTERVAL, COUNT, UNTIL, and
// BYDAY for weekly (day list) and monthly (nth-weekday) rules.
export function expandRrule(startIso: string, rrule: string, untilIso: string) {
  const p = rruleParts(rrule);
  const interval = Math.max(1, Number(p.INTERVAL) || 1);
  const count = p.COUNT ? Number(p.COUNT) : Infinity;
  let until = untilIso;
  const um = (p.UNTIL || "").match(/^(\d{4})(\d{2})(\d{2})/);
  if (um) { const u = `${um[1]}-${um[2]}-${um[3]}`; if (u < until) until = u; }

  const out: string[] = [];
  if (p.FREQ === "DAILY") {
    const start = isoToDate(startIso);
    for (let i = 0; out.length < count && i < 5000; i += interval) {
      const iso = localIso(addDays(start, i));
      if (iso > until) break;
      out.push(iso);
    }
  } else if (p.FREQ === "WEEKLY") {
    const start = isoToDate(startIso);
    const days = (p.BYDAY ? p.BYDAY.split(",") : []).map((d) => WEEKDAYS[d]).filter((n) => n !== undefined);
    if (!days.length) days.push(start.getDay());
    const mondayOf = (dt: Date) => addDays(dt, -((dt.getDay() + 6) % 7));
    const w0 = mondayOf(start);
    for (let i = 0; out.length < count && i < 5000; i++) {
      const d = addDays(start, i);
      const iso = localIso(d);
      if (iso > until) break;
      const week = Math.round((mondayOf(d).getTime() - w0.getTime()) / (7 * 864e5));
      if (days.includes(d.getDay()) && week % interval === 0) out.push(iso);
    }
  } else if (p.FREQ === "MONTHLY") {
    const nth = /^(-?\d)([A-Z]{2})$/.exec(p.BYDAY || "");
    for (let k = 0; out.length < count && k < 500; k++) {
      const monthIso = addMonthsIso(startIso, k * interval);
      const iso = nth ? nthWeekdayOfMonth(monthIso.slice(0, 7), Number(nth[1]), WEEKDAYS[nth[2]]) : monthIso;
      if (!iso) continue;
      if (iso > until) break;
      out.push(iso);
    }
  } else if (p.FREQ === "YEARLY") {
    for (let k = 0; out.length < count && k < 100; k++) {
      const iso = addMonthsIso(startIso, k * 12 * interval);
      if (iso > until) break;
      out.push(iso);
    }
  } else {
    return [startIso];
  }
  return out;
}

type RawVevent = { EXDATE: string[] } & Partial<Record<"UID" | "SUMMARY" | "DTSTART" | "RRULE" | "STATUS" | "LOCATION" | "RECURRENCE-ID", string>>;

function rawVevents(text: string): RawVevent[] {
  // unfold continuation lines, then collect the properties we care about
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const events: RawVevent[] = [];
  let cur: RawVevent | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { cur = { EXDATE: [] }; continue; }
    if (line === "END:VEVENT") { if (cur) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = line.indexOf(":");
    if (i < 1) continue;
    const name = line.slice(0, i).split(";")[0];
    const value = line.slice(i + 1);
    if (name === "EXDATE") cur.EXDATE.push(value);
    else if (["UID", "SUMMARY", "DTSTART", "RRULE", "STATUS", "LOCATION", "RECURRENCE-ID"].includes(name)) cur[name as "UID"] = value;
  }
  return events;
}

// → [{ key, title, date, note }] — one entry per concrete occurrence,
// keyed by UID + the series slot it fills (so a moved occurrence keeps
// its key and updates in place).
export function parseIcs(text: string, floorIso: string, horizonIso: string) {
  const masters: RawVevent[] = [];
  const overrides = new Map<string, RawVevent>();
  for (const ev of rawVevents(text)) {
    if (!ev.UID || !ev.DTSTART) continue;
    if (ev["RECURRENCE-ID"]) {
      const m = ev["RECURRENCE-ID"].match(/(\d{4})(\d{2})(\d{2})/);
      if (m) overrides.set(`${ev.UID}#${m[1]}-${m[2]}-${m[3]}`, ev);
    } else if (ev.SUMMARY) {
      masters.push(ev);
    }
  }

  const out: Array<{ key: string; title: string; date: string; note: string }> = [];
  for (const ev of masters) {
    if (ev.STATUS === "CANCELLED") continue;
    const start = parseDtstart(ev.DTSTART!);
    if (!start) continue;
    const dates = ev.RRULE ? expandRrule(start.date, ev.RRULE, horizonIso) : [start.date];
    const label = freqLabel(ev.RRULE);
    const exdates = new Set(ev.EXDATE.flatMap((v) => v.split(",")).map((v) => {
      const m = v.match(/(\d{4})(\d{2})(\d{2})/);
      return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
    }));

    for (const d of dates) {
      if (exdates.has(d)) continue;
      const key = `${ev.UID}#${d}`;
      const ov = overrides.get(key);
      const src = ov || ev;
      if (src.STATUS === "CANCELLED") continue;
      const when = ov ? (ov.DTSTART && parseDtstart(ov.DTSTART)) || start : start;
      const date = ov ? when.date : d;
      if (date < floorIso || date > horizonIso) continue;
      const note = [when.time, unesc(src.LOCATION || ""), !when.time && !src.LOCATION ? label : ""].filter(Boolean).join(" · ").slice(0, 120);
      out.push({ key, title: unesc(src.SUMMARY || ev.SUMMARY || "").slice(0, 80), date, note });
    }
  }
  return out;
}

// ---------- sync + status ----------

export async function calendarStatus(householdId: string) {
  const db = getDb();
  const rows = await db.select({ id: calendarEvents.id }).from(calendarEvents)
    .where(and(eq(calendarEvents.householdId, householdId), eq(calendarEvents.source, "ics")));
  return {
    url: await kvGet(householdId, "ics_feed_url"),
    last: await kvGet(householdId, "ics_last_sync"),
    error: await kvGet(householdId, "ics_last_error"),
    count: rows.length,
  };
}

export async function setFeedUrl(householdId: string, url: string | null) {
  const trimmed = (url ?? "").trim();
  if (!trimmed) {
    await kvDelete(householdId, "ics_feed_url");
    await kvDelete(householdId, "ics_last_sync");
    await kvDelete(householdId, "ics_last_error");
    await getDb().delete(calendarEvents).where(and(eq(calendarEvents.householdId, householdId), eq(calendarEvents.source, "ics")));
    return;
  }
  if (!/^(webcal|https?):\/\//i.test(trimmed)) throw new ApiError(400, "Calendar link must start with webcal://, https:// or http://", "invalid_feed_url");
  await kvSet(householdId, "ics_feed_url", trimmed);
  await syncCalendar(householdId);
}

export async function syncCalendar(householdId: string) {
  const url = await kvGet(householdId, "ics_feed_url");
  if (!url) return;
  try {
    const res = await fetch(url.replace(/^webcal:/i, "https:"), { signal: AbortSignal.timeout(20_000), redirect: "follow" });
    if (!res.ok) throw new Error(`calendar responded ${res.status}`);
    const text = await res.text();
    if (!text.includes("BEGIN:VCALENDAR")) throw new Error("link did not return a calendar");

    const today = todayIso();
    const events = parseIcs(text, addMonthsIso(today, -2), addMonthsIso(today, 12));

    await getDb().transaction(async (tx) => {
      const existing = await tx.select({ id: calendarEvents.id, icsUid: calendarEvents.icsUid }).from(calendarEvents)
        .where(and(eq(calendarEvents.householdId, householdId), eq(calendarEvents.source, "ics")));
      const byUid = new Map(existing.map((row) => [row.icsUid, row.id]));
      for (const e of events) {
        const id = byUid.get(e.key);
        if (id) await tx.update(calendarEvents).set({ title: e.title, eventOn: e.date, note: e.note }).where(eq(calendarEvents.id, id));
        else await tx.insert(calendarEvents).values({ householdId, title: e.title, eventOn: e.date, note: e.note, recur: "none", source: "ics", icsUid: e.key });
      }
      // deleted on the phone (or rolled past the horizon) → deleted here
      const keep = new Set(events.map((e) => e.key));
      const stale = existing.filter((row) => !row.icsUid || !keep.has(row.icsUid)).map((row) => row.id);
      if (stale.length) await tx.delete(calendarEvents).where(inArray(calendarEvents.id, stale));
    });
    await kvSet(householdId, "ics_last_sync", new Date().toISOString());
    await kvDelete(householdId, "ics_last_error");
  } catch (e) {
    const message = e instanceof Error ? (e.name === "TimeoutError" ? "calendar took too long to respond" : e.message) : String(e);
    await kvSet(householdId, "ics_last_error", message);
  }
}
