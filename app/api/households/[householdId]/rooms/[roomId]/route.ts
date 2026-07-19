import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { issues, photos, rooms } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser } from "@/lib/auth";
import { requireFinancialAccess, writeAudit } from "@/lib/access";
import { ApiError, parseJson, requireUuid } from "@/lib/http";
import { roomSchema } from "@/lib/validation";

async function roomForRequest(householdId: string, roomId: string) {
  requireUuid(roomId, "room identifier");
  const [room] = await getDb().select().from(rooms).where(and(eq(rooms.id, roomId), eq(rooms.householdId, householdId))).limit(1);
  if (!room) throw new ApiError(404, "Room not found", "not_found");
  return room;
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ householdId: string; roomId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId, roomId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const input = await parseJson(request, roomSchema);
    const existing = await roomForRequest(householdId, roomId);
    if (input.name === existing.name) return { room: existing };
    // Renaming a room retags every photo and issue already carrying the old name (Latch parity).
    const room = await getDb().transaction(async (tx) => {
      const [updated] = await tx.update(rooms).set({ name: input.name }).where(eq(rooms.id, roomId)).returning();
      await tx.update(photos).set({ room: input.name }).where(and(eq(photos.householdId, householdId), eq(photos.room, existing.name)));
      await tx.update(issues).set({ location: input.name }).where(and(eq(issues.householdId, householdId), eq(issues.location, existing.name)));
      return updated;
    });
    await writeAudit(request, user, "room.renamed", "room", roomId, householdId, { from: existing.name, to: input.name });
    return { room };
  });
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ householdId: string; roomId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId, roomId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const room = await roomForRequest(householdId, roomId);
    // Removes the name from the pick list only — photos and issues keep their tag.
    await getDb().delete(rooms).where(eq(rooms.id, roomId));
    await writeAudit(request, user, "room.deleted", "room", roomId, householdId, { name: room.name });
    return { ok: true };
  });
}
