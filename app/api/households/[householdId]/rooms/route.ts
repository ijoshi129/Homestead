import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { rooms } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser } from "@/lib/auth";
import { requireFinancialAccess, writeAudit } from "@/lib/access";
import { parseJson } from "@/lib/http";
import { roomSchema } from "@/lib/validation";

export async function POST(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const input = await parseJson(request, roomSchema);
    const [room] = await getDb().insert(rooms).values({ householdId, name: input.name }).returning();
    await writeAudit(request, user, "room.created", "room", room.id, householdId, { name: room.name });
    return { room };
  }, 201);
}
