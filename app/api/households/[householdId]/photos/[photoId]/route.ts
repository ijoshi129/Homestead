import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { issues, photos } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser } from "@/lib/auth";
import { requireFinancialAccess, writeAudit } from "@/lib/access";
import { ApiError, parseJson, requireUuid } from "@/lib/http";
import { photoUpdateSchema } from "@/lib/validation";

const PHOTO_COLUMNS = { id: photos.id, kind: photos.kind, room: photos.room, caption: photos.caption, takenOn: photos.takenOn, issueId: photos.issueId, contentType: photos.contentType };

async function photoForRequest(householdId: string, photoId: string) {
  requireUuid(photoId, "photo identifier");
  const [photo] = await getDb().select(PHOTO_COLUMNS).from(photos).where(and(eq(photos.id, photoId), eq(photos.householdId, householdId))).limit(1);
  if (!photo) throw new ApiError(404, "Photo not found", "not_found");
  return photo;
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ householdId: string; photoId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId, photoId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const input = await parseJson(request, photoUpdateSchema);
    const existing = await photoForRequest(householdId, photoId);
    const db = getDb();
    if (input.issueId) {
      const [issue] = await db.select({ id: issues.id }).from(issues).where(and(eq(issues.id, input.issueId), eq(issues.householdId, householdId))).limit(1);
      if (!issue) throw new ApiError(404, "Issue not found", "not_found");
    }
    const changes: Partial<{ takenOn: string; room: string; kind: "photo" | "received"; caption: string; issueId: string | null }> = {};
    if (input.takenOn !== undefined) changes.takenOn = input.takenOn;
    if (input.room !== undefined) changes.room = input.room;
    if (input.kind !== undefined) changes.kind = input.kind;
    if (input.caption !== undefined) changes.caption = input.caption;
    if (input.issueId !== undefined) changes.issueId = input.issueId;
    if (Object.keys(changes).length === 0) return { photo: existing };
    const [photo] = await db.update(photos).set(changes).where(eq(photos.id, photoId)).returning(PHOTO_COLUMNS);
    await writeAudit(request, user, "photo.updated", "photo", photoId, householdId, changes);
    return { photo };
  });
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ householdId: string; photoId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId, photoId } = await context.params;
    await requireFinancialAccess(user, householdId);
    await photoForRequest(householdId, photoId);
    await getDb().delete(photos).where(eq(photos.id, photoId));
    await writeAudit(request, user, "photo.deleted", "photo", photoId, householdId);
    return { ok: true };
  });
}
