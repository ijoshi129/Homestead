import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { householdKv } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser } from "@/lib/auth";
import { requireFinancialAccess, writeAudit } from "@/lib/access";
import { parseJson } from "@/lib/http";
import { calendarStatus, setFeedUrl } from "@/lib/ical";
import { tenancySettingsSchema } from "@/lib/validation";

async function kvSet(householdId: string, key: string, value: string) {
  await getDb().insert(householdKv).values({ householdId, key, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: [householdKv.householdId, householdKv.key], set: { value, updatedAt: new Date() } });
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const input = await parseJson(request, tenancySettingsSchema);
    if (input.remindLeadDays !== undefined) await kvSet(householdId, "remind_lead_days", String(input.remindLeadDays));
    if (input.staleDays !== undefined) await kvSet(householdId, "stale_days", String(input.staleDays));
    if (input.icsFeedUrl !== undefined) await setFeedUrl(householdId, input.icsFeedUrl);
    await writeAudit(request, user, "tenancy.settings_updated", "tenancy", householdId, householdId, { icsFeedChanged: input.icsFeedUrl !== undefined });
    const status = await calendarStatus(householdId);
    return { ok: true, ...status };
  });
}
