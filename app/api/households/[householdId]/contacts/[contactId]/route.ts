import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { contacts } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser } from "@/lib/auth";
import { requireFinancialAccess, writeAudit } from "@/lib/access";
import { ApiError, parseJson, requireUuid } from "@/lib/http";
import { contactUpdateSchema } from "@/lib/validation";

async function contactForRequest(householdId: string, contactId: string) {
  requireUuid(contactId, "contact identifier");
  const [contact] = await getDb().select().from(contacts).where(and(eq(contacts.id, contactId), eq(contacts.householdId, householdId))).limit(1);
  if (!contact) throw new ApiError(404, "Contact not found", "not_found");
  return contact;
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ householdId: string; contactId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId, contactId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const input = await parseJson(request, contactUpdateSchema);
    const existing = await contactForRequest(householdId, contactId);
    const changes = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
    if (Object.keys(changes).length === 0) return { contact: existing };
    const [contact] = await getDb().update(contacts).set(changes).where(eq(contacts.id, contactId)).returning();
    await writeAudit(request, user, "contact.updated", "contact", contactId, householdId, changes);
    return { contact };
  });
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ householdId: string; contactId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId, contactId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const contact = await contactForRequest(householdId, contactId);
    await getDb().delete(contacts).where(eq(contacts.id, contactId));
    await writeAudit(request, user, "contact.deleted", "contact", contactId, householdId, { name: contact.name });
    return { ok: true };
  });
}
