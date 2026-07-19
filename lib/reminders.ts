import "server-only";
import { and, desc, eq, max } from "drizzle-orm";
import { getDb } from "@/db";
import { calendarEvents, issueEntries, issues, leaseTerms } from "@/db/schema";
import { daysBetween, fmtDate, occurrences, todayIso, type OccurrenceInput } from "./dates";
import { kvGet, kvPrunePrefix, kvSet } from "./ical";
import { notifyHousehold } from "./notifications";

// Reminder rules ported from Latch (src/push.js dueNotifications + the
// stale-issue nudge from src/routes/home.js), run per household from the cron
// route. Dedupe lives in household_kv rows keyed `notif:<reminder key>` with
// the send date as the value, pruned after 90 days.

type Due = { key: string; title: string; body: string };

async function dueNotifications(householdId: string): Promise<Due[]> {
  const db = getDb();
  const today = todayIso();
  const out: Due[] = [];

  const lead = parseInt(await kvGet(householdId, "remind_lead_days"), 10) || 3;
  const staleDays = parseInt(await kvGet(householdId, "stale_days"), 10) || 14;

  const [lease] = await db.select().from(leaseTerms).where(eq(leaseTerms.householdId, householdId)).orderBy(desc(leaseTerms.startOn)).limit(1);
  const events = await db.select().from(calendarEvents).where(eq(calendarEvents.householdId, householdId));
  const input: OccurrenceInput = {
    lease: lease ? { startOn: lease.startOn, endOn: lease.endOn } : null,
    events: events.map((e) => ({ id: e.id, title: e.title, eventOn: e.eventOn, recur: e.recur, note: e.note, source: e.source })),
  };

  for (const o of occurrences(input, today, 2)) {
    const days = daysBetween(today, o.date);
    const id = o.id ?? o.kind; // distinguish two events on the same date
    if (days === lead) out.push({ key: `ev-${o.kind}-${id}-${o.date}-${lead}d`, title: `Coming up in ${lead} day${lead === 1 ? "" : "s"}`, body: `${o.title} — ${fmtDate(o.date)}.` });
    if (days === 0) out.push({ key: `ev-${o.kind}-${id}-${o.date}-0d`, title: "Today", body: `${o.title} — ${fmtDate(o.date)}.` });
  }

  // stale issue: the open issue that has been quiet the longest
  const open = await db.select({ id: issues.id, title: issues.title, openedOn: issues.openedOn, lastEntry: max(issueEntries.entryOn) })
    .from(issues).leftJoin(issueEntries, eq(issueEntries.issueId, issues.id))
    .where(and(eq(issues.householdId, householdId), eq(issues.status, "open")))
    .groupBy(issues.id, issues.title, issues.openedOn);
  let stale: { id: string; title: string; last: string } | null = null;
  for (const issue of open) {
    const last = issue.lastEntry && issue.lastEntry > issue.openedOn ? issue.lastEntry : issue.openedOn;
    if (!stale || last < stale.last) stale = { id: issue.id, title: issue.title, last };
  }
  if (stale) {
    const quiet = daysBetween(stale.last, today);
    if (quiet >= staleDays) out.push({ key: `stale-${stale.id}-${stale.last}`, title: "An issue has gone quiet", body: `${stale.title} — nothing for ${quiet} days. Send a follow-up?` });
  }

  return out;
}

export async function runReminders(householdId: string) {
  // only ping during waking hours (server TZ — set TZ in the container)
  const hour = new Date().getHours();
  if (hour < 9 || hour >= 21) return;

  const today = todayIso();
  for (const n of await dueNotifications(householdId)) {
    const dedupeKey = `notif:${n.key}`;
    if (await kvGet(householdId, dedupeKey)) continue;
    await kvSet(householdId, dedupeKey, today);
    // Notification type: "bill" — notifyHousehold only accepts bill/payment/
    // balance, and notifyUser drops anything whose matching preference is
    // switched off. All three default to enabled (a missing preferences row
    // passes every filter); "bill" is the closest semantic fit for date/
    // deadline reminders, so a user who muted payment or balance chatter
    // still gets them, and muting bill notices mutes these too, which is the
    // least surprising coupling.
    await notifyHousehold({ householdId, type: "bill", title: n.title, body: n.body, targetPath: "/" });
  }

  // keep the dedupe log from growing forever
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 90);
  await kvPrunePrefix(householdId, "notif:", cutoff.toISOString().slice(0, 10));
}
