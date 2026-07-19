import { isNull } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { households } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { ApiError } from "@/lib/http";
import { constantTimeEqual } from "@/lib/security";
import { generateDueBills } from "@/lib/recurring";
import { syncCalendar } from "@/lib/ical";
import { runReminders } from "@/lib/reminders";

export async function POST(request: NextRequest) {
  return apiRoute(async () => {
    const expected = process.env.CRON_SECRET;
    const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    if (!expected || !constantTimeEqual(token, expected)) throw new ApiError(401, "Invalid scheduler credential", "unauthorized");
    const bills = await generateDueBills();
    // per-household calendar sync + reminders; one household failing never
    // blocks the rest (feed fetch errors already land in household_kv)
    const active = await getDb().select({ id: households.id }).from(households).where(isNull(households.disabledAt));
    let calendarsSynced = 0;
    let remindersRun = 0;
    for (const household of active) {
      try { await syncCalendar(household.id); calendarsSynced += 1; }
      catch (error) { console.error(`calendar sync failed for household ${household.id}`, error); }
      try { await runReminders(household.id); remindersRun += 1; }
      catch (error) { console.error(`reminders failed for household ${household.id}`, error); }
    }
    return { ...bills, households: active.length, calendarsSynced, remindersRun };
  });
}
