import { and, asc, count, eq, isNotNull, max, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { issueEntries, issues, photos } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser, requireRequestUser } from "@/lib/auth";
import { requireFinancialAccess, writeAudit } from "@/lib/access";
import { parseJson } from "@/lib/http";
import { issueCreateSchema } from "@/lib/validation";

export async function GET(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  return apiRoute(async () => {
    const user = await requireRequestUser(request);
    const { householdId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const db = getDb();
    const rows = await db.select().from(issues).where(eq(issues.householdId, householdId)).orderBy(asc(issues.createdAt));
    const entryAgg = await db.select({ issueId: issueEntries.issueId, lastEntryOn: max(issueEntries.entryOn), sentCount: sql<string>`count(*) filter (where ${issueEntries.kind} = 'sent')` })
      .from(issueEntries)
      .innerJoin(issues, and(eq(issues.id, issueEntries.issueId), eq(issues.householdId, householdId)))
      .groupBy(issueEntries.issueId);
    const photoAgg = await db.select({ issueId: photos.issueId, value: count() }).from(photos)
      .where(and(eq(photos.householdId, householdId), isNotNull(photos.issueId)))
      .groupBy(photos.issueId);
    const entriesByIssue = new Map(entryAgg.map((row) => [row.issueId, row]));
    const photosByIssue = new Map(photoAgg.map((row) => [row.issueId, Number(row.value)]));
    const list = rows.map((issue) => {
      const agg = entriesByIssue.get(issue.id);
      const lastEntryOn = agg?.lastEntryOn ?? null;
      return {
        id: issue.id,
        title: issue.title,
        location: issue.location,
        status: issue.status,
        openedOn: issue.openedOn,
        lastActivityOn: lastEntryOn && lastEntryOn > issue.openedOn ? lastEntryOn : issue.openedOn,
        sentCount: Number(agg?.sentCount ?? 0),
        photoCount: photosByIssue.get(issue.id) ?? 0,
      };
    });
    list.sort((a, b) => {
      if (a.status !== b.status) return a.status === "open" ? -1 : 1;
      return a.lastActivityOn < b.lastActivityOn ? 1 : a.lastActivityOn > b.lastActivityOn ? -1 : 0;
    });
    return { issues: list, counts: { open: list.filter((item) => item.status === "open").length, resolved: list.filter((item) => item.status === "resolved").length } };
  });
}

export async function POST(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const input = await parseJson(request, issueCreateSchema);
    const issue = await getDb().transaction(async (tx) => {
      const [created] = await tx.insert(issues).values({ householdId, title: input.title, location: input.location, openedOn: input.openedOn, createdByUserId: user.id }).returning();
      if (input.body) await tx.insert(issueEntries).values({ issueId: created.id, kind: "note", body: input.body, entryOn: input.openedOn, createdByUserId: user.id });
      return created;
    });
    await writeAudit(request, user, "issue.created", "issue", issue.id, householdId, { title: issue.title });
    return { issue };
  }, 201);
}
