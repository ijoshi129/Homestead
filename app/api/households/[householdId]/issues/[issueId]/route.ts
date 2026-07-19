import { and, asc, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { issueEntries, issues, photos, users } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireRequestUser } from "@/lib/auth";
import { requireFinancialAccess } from "@/lib/access";
import { ApiError, requireUuid } from "@/lib/http";

export async function GET(request: NextRequest, context: { params: Promise<{ householdId: string; issueId: string }> }) {
  return apiRoute(async () => {
    const user = await requireRequestUser(request);
    const { householdId, issueId } = await context.params;
    await requireFinancialAccess(user, householdId);
    requireUuid(issueId, "issue identifier");
    const db = getDb();
    const [issue] = await db.select().from(issues).where(and(eq(issues.id, issueId), eq(issues.householdId, householdId))).limit(1);
    if (!issue) throw new ApiError(404, "Issue not found", "not_found");
    const entryRows = await db.select({ id: issueEntries.id, kind: issueEntries.kind, body: issueEntries.body, method: issueEntries.method, letter: issueEntries.letter, entryOn: issueEntries.entryOn, authorName: users.displayName })
      .from(issueEntries)
      .innerJoin(users, eq(users.id, issueEntries.createdByUserId))
      .where(eq(issueEntries.issueId, issueId))
      .orderBy(asc(issueEntries.entryOn), asc(issueEntries.createdAt));
    const photoRows = await db.select({ id: photos.id, takenOn: photos.takenOn, contentType: photos.contentType, caption: photos.caption })
      .from(photos).where(eq(photos.issueId, issueId)).orderBy(asc(photos.takenOn), asc(photos.createdAt));
    return {
      issue,
      entries: entryRows.map(({ letter, ...entry }) => ({ ...entry, hasLetter: letter.length > 0 })),
      photos: photoRows,
    };
  });
}
