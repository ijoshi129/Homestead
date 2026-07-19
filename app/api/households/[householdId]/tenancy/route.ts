import { and, asc, count, desc, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { calendarEvents, contacts, householdKv, leaseTerms, rooms, tenancyDetails } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser, requireRequestUser } from "@/lib/auth";
import { householdMembers, requireFinancialAccess, writeAudit } from "@/lib/access";
import { parseJson } from "@/lib/http";
import { tenancyUpdateSchema } from "@/lib/validation";

const numberSetting = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && value !== undefined && value !== "" ? parsed : fallback;
};

export async function GET(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  return apiRoute(async () => {
    const user = await requireRequestUser(request);
    const { householdId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const db = getDb();
    const [details] = await db.select().from(tenancyDetails).where(eq(tenancyDetails.householdId, householdId)).limit(1);
    const leases = await db.select().from(leaseTerms).where(eq(leaseTerms.householdId, householdId)).orderBy(asc(leaseTerms.startOn), asc(leaseTerms.createdAt));
    const contactRows = await db.select().from(contacts).where(eq(contacts.householdId, householdId)).orderBy(asc(contacts.createdAt));
    const roomRows = await db.select({ id: rooms.id, name: rooms.name }).from(rooms).where(eq(rooms.householdId, householdId)).orderBy(asc(rooms.name));
    const members = (await householdMembers(householdId)).map((member) => ({ id: member.id, displayName: member.displayName }));
    const kvRows = await db.select({ key: householdKv.key, value: householdKv.value }).from(householdKv).where(eq(householdKv.householdId, householdId));
    const kv = new Map(kvRows.map((row) => [row.key, row.value]));
    const [icsCountRow] = await db.select({ value: count() }).from(calendarEvents).where(and(eq(calendarEvents.householdId, householdId), eq(calendarEvents.source, "ics")));
    return {
      tenancy: { address: details?.address ?? "", unit: details?.unit ?? "", depositCents: details?.depositCents ?? 0 },
      leases,
      currentLease: leases.length ? leases[leases.length - 1] : null,
      contacts: contactRows,
      rooms: roomRows,
      members,
      settings: {
        icsFeedUrl: kv.get("ics_feed_url") ?? "",
        icsLastSync: kv.get("ics_last_sync") ?? "",
        icsLastError: kv.get("ics_last_error") ?? "",
        icsCount: Number(icsCountRow?.value ?? 0),
        remindLeadDays: numberSetting(kv.get("remind_lead_days"), 3),
        staleDays: numberSetting(kv.get("stale_days"), 14),
      },
    };
  });
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const input = await parseJson(request, tenancyUpdateSchema);
    await getDb().transaction(async (tx) => {
      if (input.address !== undefined || input.unit !== undefined || input.depositCents !== undefined) {
        const [existing] = await tx.select().from(tenancyDetails).where(eq(tenancyDetails.householdId, householdId)).limit(1);
        const merged = {
          address: input.address ?? existing?.address ?? "",
          unit: input.unit ?? existing?.unit ?? "",
          depositCents: input.depositCents ?? existing?.depositCents ?? 0,
          updatedAt: new Date(),
        };
        await tx.insert(tenancyDetails).values({ householdId, ...merged }).onConflictDoUpdate({ target: tenancyDetails.householdId, set: merged });
      }
      if (input.lease) {
        const values = { startOn: input.lease.startOn, endOn: input.lease.endOn, rentCents: input.lease.rentCents, dueDay: input.lease.dueDay };
        const [latest] = await tx.select().from(leaseTerms).where(eq(leaseTerms.householdId, householdId)).orderBy(desc(leaseTerms.startOn), desc(leaseTerms.createdAt)).limit(1);
        if (input.lease.newTerm || !latest) await tx.insert(leaseTerms).values({ householdId, ...values });
        else await tx.update(leaseTerms).set(values).where(eq(leaseTerms.id, latest.id));
      }
    });
    await writeAudit(request, user, "tenancy.updated", "tenancy", householdId, householdId, { lease: Boolean(input.lease) });
    return { ok: true };
  });
}
