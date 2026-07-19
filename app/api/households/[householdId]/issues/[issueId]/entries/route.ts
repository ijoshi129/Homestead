import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { issueEntries, issues } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser } from "@/lib/auth";
import { requireFinancialAccess, writeAudit } from "@/lib/access";
import { ApiError, parseJson, requireUuid } from "@/lib/http";
import { issueEntrySchema } from "@/lib/validation";

export async function POST(request: NextRequest, context: { params: Promise<{ householdId: string; issueId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId, issueId } = await context.params;
    await requireFinancialAccess(user, householdId);
    requireUuid(issueId, "issue identifier");
    const input = await parseJson(request, issueEntrySchema);
    const db = getDb();
    const [issue] = await db.select({ id: issues.id }).from(issues).where(and(eq(issues.id, issueId), eq(issues.householdId, householdId))).limit(1);
    if (!issue) throw new ApiError(404, "Issue not found", "not_found");
    const [entry] = await db.insert(issueEntries).values({ issueId, kind: input.kind, body: input.body, method: input.method, entryOn: input.entryOn, createdByUserId: user.id }).returning();
    await writeAudit(request, user, "issue.entry_added", "issue_entry", entry.id, householdId, { issueId, kind: input.kind });
    return { entry };
  }, 201);
}
