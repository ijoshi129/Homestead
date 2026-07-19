import { and, asc, desc, eq, type SQL } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { issues, photos, rooms } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser, requireRequestUser } from "@/lib/auth";
import { requireFinancialAccess, writeAudit } from "@/lib/access";
import { ApiError, requireUuid } from "@/lib/http";
import { MAX_PHOTO_BYTES, processUpload } from "@/lib/photo-processing";
import { photoUploadFieldsSchema } from "@/lib/validation";

const PHOTO_COLUMNS = { id: photos.id, kind: photos.kind, room: photos.room, caption: photos.caption, takenOn: photos.takenOn, issueId: photos.issueId, contentType: photos.contentType };

export async function GET(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  return apiRoute(async () => {
    const user = await requireRequestUser(request);
    const { householdId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const filter = request.nextUrl.searchParams.get("filter") ?? "all";
    const conditions: SQL[] = [eq(photos.householdId, householdId)];
    if (filter === "received") conditions.push(eq(photos.kind, "received"));
    else if (filter === "docs") conditions.push(eq(photos.contentType, "application/pdf"));
    else if (filter !== "all") conditions.push(eq(photos.room, filter));
    const db = getDb();
    const photoRows = await db.select(PHOTO_COLUMNS).from(photos).where(and(...conditions)).orderBy(desc(photos.takenOn), desc(photos.createdAt));
    const roomRows = await db.select({ name: rooms.name }).from(rooms).where(eq(rooms.householdId, householdId)).orderBy(asc(rooms.name));
    return { photos: photoRows, rooms: roomRows.map((row) => row.name) };
  });
}

const formText = (value: FormDataEntryValue | null) => (typeof value === "string" && value !== "" ? value : undefined);

export async function POST(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const declaredLength = Number(request.headers.get("content-length") ?? 0);
    if (declaredLength > MAX_PHOTO_BYTES + 8_192) throw new ApiError(413, "Uploads are limited to 30 MB", "photo_too_large");
    const form = await request.formData().catch(() => { throw new ApiError(400, "A multipart file upload is required", "invalid_upload"); });
    const file = form.get("file");
    if (!(file instanceof File)) throw new ApiError(400, "A multipart file upload is required", "invalid_upload");
    if (file.size === 0 || file.size > MAX_PHOTO_BYTES) throw new ApiError(413, "Uploads must be between 1 byte and 30 MB", "photo_too_large");
    const fields = photoUploadFieldsSchema.parse({
      kind: formText(form.get("kind")),
      room: formText(form.get("room")),
      caption: formText(form.get("caption")),
      takenOn: formText(form.get("takenOn")),
      issueId: formText(form.get("issueId")),
    });
    const db = getDb();
    if (fields.issueId) {
      requireUuid(fields.issueId, "issue identifier");
      const [issue] = await db.select({ id: issues.id }).from(issues).where(and(eq(issues.id, fields.issueId), eq(issues.householdId, householdId))).limit(1);
      if (!issue) throw new ApiError(404, "Issue not found", "not_found");
    }
    const processed = await processUpload(Buffer.from(await file.arrayBuffer()), file.type);
    const [photo] = await db.insert(photos).values({
      householdId,
      kind: fields.kind,
      room: fields.room,
      caption: fields.caption,
      takenOn: fields.takenOn,
      issueId: fields.issueId ?? null,
      contentType: processed.contentType,
      sizeBytes: processed.data.byteLength,
      data: processed.data,
      thumb: processed.thumb,
      createdByUserId: user.id,
    }).returning(PHOTO_COLUMNS);
    await writeAudit(request, user, "photo.added", "photo", photo.id, householdId, { kind: photo.kind, contentType: photo.contentType });
    return { photo };
  }, 201);
}
