import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db";
import { issueEntries, issues } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireRequestUser } from "@/lib/auth";
import { requireFinancialAccess } from "@/lib/access";
import { ApiError, requireUuid } from "@/lib/http";

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function letterPage(letter: string, method: string, entryOn: string) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Notice</title>
<style>
  body { margin: 0; background: #fff; color: #111; }
  .chrome { font-family: system-ui, -apple-system, sans-serif; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 14px 24px; border-bottom: 1px solid #ddd; font-size: 13px; color: #555; }
  .chrome button { font: inherit; font-weight: 600; padding: 8px 16px; border: 1px solid #bbb; border-radius: 8px; background: #f6f6f6; cursor: pointer; }
  .letter { max-width: 640px; margin: 36px auto 64px; padding: 0 24px; font-family: Georgia, 'Times New Roman', serif; font-size: 15px; line-height: 1.7; white-space: pre-wrap; }
  @media print { .chrome { display: none; } .letter { margin: 0; max-width: none; padding: 0; } }
</style>
</head>
<body>
<div class="chrome"><span>Notice &middot; sent via ${esc(method || "—")} &middot; ${esc(entryOn)}</span><button onclick="window.print()">Print / save as PDF</button></div>
<div class="letter">${esc(letter)}</div>
</body>
</html>`;
}

export async function GET(request: NextRequest, context: { params: Promise<{ householdId: string; issueId: string; entryId: string }> }) {
  try {
    const user = await requireRequestUser(request);
    const { householdId, issueId, entryId } = await context.params;
    await requireFinancialAccess(user, householdId);
    requireUuid(issueId, "issue identifier");
    requireUuid(entryId, "entry identifier");
    const [row] = await getDb().select({ letter: issueEntries.letter, method: issueEntries.method, entryOn: issueEntries.entryOn })
      .from(issueEntries)
      .innerJoin(issues, and(eq(issues.id, issueEntries.issueId), eq(issues.householdId, householdId)))
      .where(and(eq(issueEntries.id, entryId), eq(issueEntries.issueId, issueId), eq(issueEntries.kind, "sent")))
      .limit(1);
    if (!row || !row.letter) throw new ApiError(404, "Letter not found", "not_found");
    return new NextResponse(letterPage(row.letter, row.method, row.entryOn), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
      },
    });
  } catch (error) {
    return apiRoute(async () => { throw error; });
  }
}
