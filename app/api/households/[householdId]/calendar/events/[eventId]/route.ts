import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { calendarEvents } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser } from "@/lib/auth";
import { requireFinancialAccess } from "@/lib/access";
import { signalHousehold } from "@/lib/events";
import { ApiError, requireUuid } from "@/lib/http";

export async function DELETE(request: NextRequest, context: { params: Promise<{ householdId: string; eventId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId, eventId } = await context.params;
    await requireFinancialAccess(user, householdId);
    requireUuid(eventId, "Event identifier");
    // only app-entered events are deletable — ics rows belong to the feed
    const deleted = await getDb().delete(calendarEvents)
      .where(and(eq(calendarEvents.id, eventId), eq(calendarEvents.householdId, householdId), eq(calendarEvents.source, "app")))
      .returning({ id: calendarEvents.id });
    if (!deleted.length) throw new ApiError(404, "Event not found", "not_found");
    signalHousehold(householdId);
    return { ok: true };
  });
}
