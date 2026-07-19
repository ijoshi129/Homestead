import { z } from "zod";
import { BILL_CATEGORIES } from "./categories";

const email = z.string().trim().email().max(254);
const password = z.string().min(12).max(128).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/);
const uuid = z.string().uuid();
const money = z.number().int().min(0).max(100_000_000_000);

export const bootstrapSchema = z.object({ setupToken: z.string().min(16), email, displayName: z.string().trim().min(2).max(100), password });
export const loginSchema = z.object({ email, password: z.string().min(1).max(128) });
export const userCreateSchema = z.object({ email, displayName: z.string().trim().min(2).max(100), password, role: z.enum(["member", "administrator"]).default("member") });
export const userUpdateSchema = z.object({ id: uuid, displayName: z.string().trim().min(2).max(100).optional(), status: z.enum(["active", "disabled"]).optional(), password: password.optional() });
export const householdCreateSchema = z.object({ name: z.string().trim().min(2).max(120), currency: z.string().length(3).default("USD"), timezone: z.string().trim().min(1).max(80).default("UTC"), memberIds: z.array(uuid).max(100).default([]) });
export const householdUpdateSchema = z.object({ name: z.string().trim().min(2).max(120).optional(), currency: z.string().length(3).optional(), timezone: z.string().trim().min(1).max(80).optional(), disabled: z.boolean().optional(), memberIds: z.array(uuid).max(100).optional() });
export const contributionSchema = z.object({ userId: uuid, amountCents: money });
export const allocationSchema = z.object({ userId: uuid, amountCents: money, percentageBasisPoints: z.number().int().min(0).max(10_000).optional() });
export const billSchema = z.object({
  name: z.string().trim().min(2).max(160),
  category: z.enum(BILL_CATEGORIES).default("other"),
  amountCents: money.positive(),
  periodLabel: z.string().trim().min(1).max(120),
  dueDate: z.string().datetime().nullable().optional(),
  amountState: z.enum(["estimated", "final"]),
  allocationMethod: z.enum(["equal", "percentage", "fixed"]),
  contributions: z.array(contributionSchema).min(1).max(100),
  allocations: z.array(allocationSchema).min(1).max(100),
  recurringTemplateId: uuid.nullable().optional(),
});
export const billUpdateSchema = billSchema.extend({ revision: z.number().int().positive() });
const paymentLineSchema = z.object({ billId: uuid, amountCents: money.positive() });
const linesMatchTotal = (v: { lines?: Array<{ billId: string; amountCents: number }>; amountCents?: number }) => {
  if (!v.lines?.length) return true;
  if (new Set(v.lines.map((line) => line.billId)).size !== v.lines.length) return false;
  return v.lines.reduce((sum, line) => sum + line.amountCents, 0) === v.amountCents;
};
export const paymentSchema = z.object({ idempotencyKey: uuid, payerUserId: uuid, recipientUserId: uuid, amountCents: money.positive(), note: z.string().trim().max(500).optional(), paidAt: z.string().datetime().optional(), lines: z.array(paymentLineSchema).max(200).optional() }).refine((v) => v.payerUserId !== v.recipientUserId, "Payer and recipient must differ").refine(linesMatchTotal, "Bill lines must be unique and add up to the payment amount");
export const recurringSchema = z.object({ name: z.string().trim().min(2).max(160), category: z.enum(BILL_CATEGORIES).default("other"), expectedAmountCents: money.nullable(), cadence: z.enum(["weekly", "monthly", "quarterly", "yearly"]), nextOccurrence: z.string().datetime(), allocationMethod: z.enum(["equal", "percentage", "fixed"]), contributions: z.array(contributionSchema).min(1), allocations: z.array(allocationSchema).min(1), active: z.boolean().optional() }).superRefine((value, context) => {
  const amount = value.expectedAmountCents ?? value.allocations.reduce((sum, item) => sum + item.amountCents, 0);
  if (value.contributions.reduce((sum, item) => sum + item.amountCents, 0) !== amount) context.addIssue({ code: "custom", message: "Recurring contributions must equal the expected amount" });
  if (value.allocations.reduce((sum, item) => sum + item.amountCents, 0) !== amount) context.addIssue({ code: "custom", message: "Recurring allocations must equal the expected amount" });
});
export const billCreateSchema = billSchema.extend({ recurring: recurringSchema.optional() });
export const notificationPreferenceSchema = z.object({ billsEnabled: z.boolean(), paymentsEnabled: z.boolean(), balanceChangesEnabled: z.boolean() });
export const pushSubscriptionSchema = z.object({ endpoint: z.string().url().max(2048), keys: z.object({ p256dh: z.string().min(1).max(512), auth: z.string().min(1).max(256) }) });
export const userSettingsSchema = z.object({ displayName: z.string().trim().min(2).max(100).optional(), themePreference: z.enum(["sage", "dusk", "butter", "sky"]).optional() });
export const passwordChangeSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: password });
export const commentSchema = z.object({ body: z.string().trim().min(1).max(1_000) });
export const claimSchema = z.object({ creditorUserId: uuid, amountCents: money.positive(), note: z.string().trim().max(500).optional(), lines: z.array(paymentLineSchema).max(200).optional() }).refine(linesMatchTotal, "Bill lines must be unique and add up to the claimed amount");
export const claimUpdateSchema = z.object({ amountCents: money.positive().optional(), note: z.string().trim().max(500).optional(), lines: z.array(paymentLineSchema).max(200).optional() }).refine((v) => !v.lines?.length || v.amountCents !== undefined, "Provide the total when sending bill lines").refine(linesMatchTotal, "Bill lines must be unique and add up to the claimed amount");
export const nudgeSchema = z.object({ debtorUserId: uuid });
export const inviteAcceptSchema = z.object({ email, displayName: z.string().trim().min(2).max(100), password });

// ---- Homestead tenancy modules ----
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected a YYYY-MM-DD date");
const todayDate = () => new Date().toISOString().slice(0, 10);
export const issueCreateSchema = z.object({ title: z.string().trim().min(1).max(200), location: z.string().trim().max(100).default(""), openedOn: dateOnly.default(todayDate), body: z.string().trim().max(2_000).optional() });
export const issueEntrySchema = z.object({ kind: z.enum(["note", "received"]), body: z.string().trim().min(1).max(2_000), method: z.string().trim().max(60).default(""), entryOn: dateOnly.default(todayDate) });
export const issueStatusSchema = z.object({ status: z.enum(["open", "resolved"]) });
export const issueNoticeSchema = z.object({ contactId: uuid.optional(), letter: z.string().min(1).max(20_000), method: z.enum(["email", "certified mail", "mail", "hand-delivered", "portal"]), entryOn: dateOnly.default(todayDate) });
export const photoUploadFieldsSchema = z.object({ kind: z.enum(["photo", "received"]).default("photo"), room: z.string().trim().max(100).default(""), caption: z.string().trim().max(300).default(""), takenOn: dateOnly.default(todayDate), issueId: uuid.optional() });
export const photoUpdateSchema = z.object({ takenOn: dateOnly.optional(), room: z.string().trim().max(100).optional(), kind: z.enum(["photo", "received"]).optional(), caption: z.string().trim().max(300).optional(), issueId: uuid.nullable().optional() });
const leaseSchema = z.object({ startOn: dateOnly, endOn: dateOnly, rentCents: money.positive(), dueDay: z.number().int().min(1).max(28), newTerm: z.boolean() }).refine((v) => v.endOn > v.startOn, "The lease end date must come after its start date");
export const tenancyUpdateSchema = z.object({ address: z.string().trim().max(300).optional(), unit: z.string().trim().max(50).optional(), depositCents: money.optional(), lease: leaseSchema.optional() });
export const tenancySettingsSchema = z.object({ icsFeedUrl: z.string().trim().max(2_048).regex(/^(webcal|https?):\/\//i, "The calendar link must start with webcal:// or https://").nullable().optional(), remindLeadDays: z.number().int().min(1).max(14).optional(), staleDays: z.number().int().min(3).max(90).optional() });
export const contactCreateSchema = z.object({ name: z.string().trim().min(1).max(120), role: z.string().trim().max(120).default(""), org: z.string().trim().max(120).default(""), email: z.string().trim().max(200).default(""), notes: z.string().trim().max(1_000).default("") });
export const contactUpdateSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), role: z.string().trim().max(120).optional(), org: z.string().trim().max(120).optional(), email: z.string().trim().max(200).optional(), notes: z.string().trim().max(1_000).optional() });
export const roomSchema = z.object({ name: z.string().trim().min(1).max(60) });
