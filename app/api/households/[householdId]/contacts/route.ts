import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { contacts } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser } from "@/lib/auth";
import { requireFinancialAccess, writeAudit } from "@/lib/access";
import { parseJson } from "@/lib/http";
import { contactCreateSchema } from "@/lib/validation";

export async function POST(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const input = await parseJson(request, contactCreateSchema);
    const [contact] = await getDb().insert(contacts).values({ householdId, ...input }).returning();
    await writeAudit(request, user, "contact.created", "contact", contact.id, householdId, { name: contact.name });
    return { contact };
  }, 201);
}
