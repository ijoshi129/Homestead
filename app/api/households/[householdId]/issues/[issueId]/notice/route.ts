import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { contacts, issueEntries, issues } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser } from "@/lib/auth";
import { requireFinancialAccess, writeAudit } from "@/lib/access";
import { ApiError, parseJson, requireUuid } from "@/lib/http";
import { issueNoticeSchema } from "@/lib/validation";

export async function POST(request: NextRequest, context: { params: Promise<{ householdId: string; issueId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId, issueId } = await context.params;
    await requireFinancialAccess(user, householdId);
    requireUuid(issueId, "issue identifier");
    const input = await parseJson(request, issueNoticeSchema);
    const db = getDb();
    const [issue] = await db.select({ id: issues.id }).from(issues).where(and(eq(issues.id, issueId), eq(issues.householdId, householdId))).limit(1);
    if (!issue) throw new ApiError(404, "Issue not found", "not_found");
    let recipientName = "the landlord";
    if (input.contactId) {
      const [contact] = await db.select({ name: contacts.name }).from(contacts).where(and(eq(contacts.id, input.contactId), eq(contacts.householdId, householdId))).limit(1);
      if (contact) recipientName = contact.name;
    }
    const [entry] = await db.insert(issueEntries).values({ issueId, kind: "sent", body: `To ${recipientName}.`, method: input.method, letter: input.letter, entryOn: input.entryOn, createdByUserId: user.id }).returning();
    await writeAudit(request, user, "issue.notice_sent", "issue_entry", entry.id, householdId, { issueId, method: input.method });
    return { entry };
  }, 201);
}
