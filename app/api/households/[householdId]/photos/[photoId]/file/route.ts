import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db";
import { photos } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireRequestUser } from "@/lib/auth";
import { requireFinancialAccess } from "@/lib/access";
import { ApiError, requireUuid } from "@/lib/http";

export async function GET(request: NextRequest, context: { params: Promise<{ householdId: string; photoId: string }> }) {
  try {
    const user = await requireRequestUser(request);
    const { householdId, photoId } = await context.params;
    await requireFinancialAccess(user, householdId);
    requireUuid(photoId, "photo identifier");
    const [photo] = await getDb().select().from(photos).where(and(eq(photos.id, photoId), eq(photos.householdId, householdId))).limit(1);
    if (!photo) throw new ApiError(404, "Photo not found", "not_found");
    const wantThumb = request.nextUrl.searchParams.get("t") === "1";
    const body = wantThumb && photo.thumb ? photo.thumb : photo.data;
    const contentType = wantThumb && photo.thumb ? "image/jpeg" : photo.contentType;
    const inline = contentType.startsWith("image/");
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(body.byteLength),
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${inline ? "photo.jpg" : "document.pdf"}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=604800",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    });
  } catch (error) {
    return apiRoute(async () => { throw error; });
  }
}
