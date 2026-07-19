import { desc, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { calendarEvents, leaseTerms } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireRequestUser } from "@/lib/auth";
import { requireFinancialAccess } from "@/lib/access";
import { leaseProgress, nextDeadline, occurrences, todayIso, type OccurrenceInput } from "@/lib/dates";

// The Dates screen. Default: this calendar month only (top 10).
// Extended ("See more"): everything upcoming in the next 8 months (top 24).
// month=YYYY-MM: that calendar month's occurrences (paging the grid back/forward).
export async function GET(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  return apiRoute(async () => {
    const user = await requireRequestUser(request);
    const { householdId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const extended = request.nextUrl.searchParams.get("extended") === "1";

    const db = getDb();
    const [lease] = await db.select().from(leaseTerms).where(eq(leaseTerms.householdId, householdId)).orderBy(desc(leaseTerms.startOn)).limit(1);
    const events = await db.select().from(calendarEvents).where(eq(calendarEvents.householdId, householdId));
    const input: OccurrenceInput = {
      lease: lease ? { startOn: lease.startOn, endOn: lease.endOn } : null,
      events: events.map((e) => ({ id: e.id, title: e.title, eventOn: e.eventOn, recur: e.recur, note: e.note, source: e.source })),
    };

    const today = todayIso();
    const monthParam = request.nextUrl.searchParams.get("month");
    const month = monthParam && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam) ? monthParam : null;

    let list;
    if (month && month !== today.slice(0, 7)) {
      list = occurrences(input, `${month}-01`, 1).filter((o) => o.date.slice(0, 7) === month).slice(0, 20);
    } else {
      const all = occurrences(input, today.slice(0, 8) + "01", 8);
      list = extended
        ? all.filter((o) => o.date >= today).slice(0, 24)
        : all.filter((o) => o.date.slice(0, 7) === today.slice(0, 7)).slice(0, 10);
    }

    return {
      occurrences: list,
      marks: (month && month !== today.slice(0, 7) ? list : occurrences(input, today, 3)).map((o) => ({ date: o.date, kind: o.kind })),
      nextDeadline: nextDeadline(input, today),
      leaseProgress: lease ? leaseProgress({ startOn: lease.startOn, endOn: lease.endOn }, today) : null,
    };
  });
}
