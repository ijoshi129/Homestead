import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { issueEntries, issues } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser } from "@/lib/auth";
import { requireFinancialAccess, writeAudit } from "@/lib/access";
import { ApiError, parseJson, requireUuid } from "@/lib/http";
import { issueStatusSchema } from "@/lib/validation";

export async function POST(request: NextRequest, context: { params: Promise<{ householdId: string; issueId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId, issueId } = await context.params;
    await requireFinancialAccess(user, householdId);
    requireUuid(issueId, "issue identifier");
    const input = await parseJson(request, issueStatusSchema);
    const issue = await getDb().transaction(async (tx) => {
      const [existing] = await tx.select({ id: issues.id }).from(issues).where(and(eq(issues.id, issueId), eq(issues.householdId, householdId))).limit(1);
      if (!existing) throw new ApiError(404, "Issue not found", "not_found");
      const [updated] = await tx.update(issues).set({ status: input.status }).where(eq(issues.id, issueId)).returning();
      await tx.insert(issueEntries).values({ issueId, kind: "status", body: input.status === "resolved" ? "Resolved." : "Reopened.", entryOn: new Date().toISOString().slice(0, 10), createdByUserId: user.id });
      return updated;
    });
    await writeAudit(request, user, "issue.status_changed", "issue", issueId, householdId, { status: input.status });
    return { issue };
  });
}
