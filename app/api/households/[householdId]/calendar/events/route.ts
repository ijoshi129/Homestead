import { NextRequest } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { calendarEvents } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser } from "@/lib/auth";
import { requireFinancialAccess } from "@/lib/access";
import { signalHousehold } from "@/lib/events";
import { parseJson } from "@/lib/http";

const createEventSchema = z.object({
  title: z.string().trim().min(1).max(120),
  eventOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
  recur: z.enum(["none", "monthly", "quarterly", "yearly"]),
  note: z.string().trim().max(500).default(""),
});

export async function POST(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const input = await parseJson(request, createEventSchema);
    const [event] = await getDb().insert(calendarEvents)
      .values({ householdId, title: input.title, eventOn: input.eventOn, recur: input.recur, note: input.note, source: "app" })
      .returning();
    signalHousehold(householdId);
    return { event };
  }, 201);
}
