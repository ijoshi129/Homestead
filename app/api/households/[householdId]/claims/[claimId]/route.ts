import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/db";
import { paymentClaimLines, paymentClaims } from "@/db/schema";
import { apiRoute } from "@/lib/api";
import { requireMutationUser } from "@/lib/auth";
import { requireFinancialAccess, writeAudit } from "@/lib/access";
import { ApiError, parseJson, requireUuid } from "@/lib/http";
import { outstandingByBillForPair, outstandingForPair } from "@/lib/ledger";
import { notifyUser } from "@/lib/notifications";
import { claimUpdateSchema } from "@/lib/validation";

async function loadPending(householdId: string, claimId: string) {
  const [claim] = await getDb().select().from(paymentClaims)
    .where(and(eq(paymentClaims.id, claimId), eq(paymentClaims.householdId, householdId), eq(paymentClaims.status, "pending"))).limit(1);
  if (!claim) throw new ApiError(404, "No pending claim found", "claim_not_found");
  return claim;
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ householdId: string; claimId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId, claimId } = await context.params;
    await requireFinancialAccess(user, householdId);
    requireUuid(claimId, "claim id");
    const input = await parseJson(request, claimUpdateSchema);
    const claim = await loadPending(householdId, claimId);
    if (claim.debtorUserId !== user.id) throw new ApiError(403, "Only the person who made the claim can edit it", "not_claim_owner");
    if (input.amountCents !== undefined) {
      const outstanding = await outstandingForPair(householdId, claim.debtorUserId, claim.creditorUserId);
      if (outstanding <= 0) throw new ApiError(400, "You have no outstanding balance with this member", "no_outstanding_balance");
      if (input.amountCents > outstanding) throw new ApiError(400, "The claim is larger than what you owe", "claim_exceeds_balance");
    }
    if (input.lines?.length) {
      const outstandingByBill = await outstandingByBillForPair(householdId, claim.debtorUserId, claim.creditorUserId);
      for (const line of input.lines) {
        const cap = outstandingByBill.get(line.billId) ?? 0;
        if (line.amountCents > cap) throw new ApiError(400, "A bill line is larger than what you still owe on that bill", "line_exceeds_bill");
      }
    }
    const updated = await getDb().transaction(async (tx) => {
      const [row] = await tx.update(paymentClaims)
        .set({ ...(input.amountCents !== undefined ? { amountCents: input.amountCents } : {}), ...(input.note !== undefined ? { note: input.note } : {}), updatedAt: new Date() })
        .where(and(eq(paymentClaims.id, claimId), eq(paymentClaims.status, "pending"))).returning();
      if (row && input.lines !== undefined) {
        await tx.delete(paymentClaimLines).where(eq(paymentClaimLines.claimId, claimId));
        if (input.lines.length) await tx.insert(paymentClaimLines).values(input.lines.map((line) => ({ claimId, billId: line.billId, amountCents: line.amountCents })));
      }
      return row;
    });
    await writeAudit(request, user, "claim.edited", "payment_claim", claimId, householdId, input);
    return { claim: updated };
  });
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ householdId: string; claimId: string }> }) {
  return apiRoute(async () => {
    const user = await requireMutationUser(request);
    const { householdId, claimId } = await context.params;
    const household = await requireFinancialAccess(user, householdId);
    requireUuid(claimId, "claim id");
    const claim = await loadPending(householdId, claimId);
    const isDebtor = claim.debtorUserId === user.id;
    const isCreditor = claim.creditorUserId === user.id;
    if (!isDebtor && !isCreditor) throw new ApiError(403, "Only the two people involved can resolve this claim", "not_claim_party");
    const status = isDebtor ? "cancelled" : "dismissed";
    await getDb().update(paymentClaims).set({ status, resolvedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(paymentClaims.id, claimId), eq(paymentClaims.status, "pending")));
    if (isCreditor) await notifyUser({ householdId, userId: claim.debtorUserId, type: "payment", title: "Payment claim dismissed", body: `${user.displayName} says they didn't receive your payment of ${(claim.amountCents / 100).toFixed(2)} ${household.currency}. The balance stays open.`, targetPath: "/" });
    await writeAudit(request, user, isDebtor ? "claim.cancelled" : "claim.dismissed", "payment_claim", claimId, householdId);
    return { ok: true, status };
  });
}
