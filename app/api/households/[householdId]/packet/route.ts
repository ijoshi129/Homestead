import { asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/db";
import { calendarEvents, contacts, issueEntries, issues, leaseTerms, payments, photos, tenancyDetails, users } from "@/db/schema";
import { householdMembers, requireFinancialAccess } from "@/lib/access";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

const SECTIONS = ["cover", "issues", "photos", "dates"] as const;
type Section = (typeof SECTIONS)[number];
const MAX_EMBEDDED_IMAGES = 60;
const MAX_PAYMENT_ROWS = 200;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function esc(value: string | null | undefined) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Postgres date columns arrive as "YYYY-MM-DD" strings. */
function fmtDate(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d || !MONTHS[m - 1]) return iso;
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

function fmtMoney(cents: number) {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function ordinal(n: number) {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

function daysBetween(fromIso: string, toIso: string) {
  const toUtc = (iso: string) => {
    const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
    return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  };
  return Math.max(0, Math.round((toUtc(toIso) - toUtc(fromIso)) / 86_400_000));
}

const firstName = (name: string) => name.split(/\s+/)[0] ?? name;

function readSections(request: NextRequest): Section[] {
  const requested = request.nextUrl.searchParams.getAll("s").filter((value): value is Section => (SECTIONS as readonly string[]).includes(value));
  return requested.length ? [...new Set(requested)] : [...SECTIONS];
}

type PhotoMeta = {
  id: string;
  kind: "photo" | "received";
  room: string;
  caption: string;
  takenOn: string;
  issueId: string | null;
  contentType: string;
  hasThumb: boolean;
  who: string;
};

export async function GET(request: NextRequest, context: { params: Promise<{ householdId: string }> }) {
  try {
    const user = await requireRequestUser(request);
    const { householdId } = await context.params;
    await requireFinancialAccess(user, householdId);
    const sections = readSections(request);
    const has = (s: Section) => sections.includes(s);
    const db = getDb();
    const today = new Date().toISOString().slice(0, 10);

    const [tenancyRows, terms] = await Promise.all([
      db.select().from(tenancyDetails).where(eq(tenancyDetails.householdId, householdId)).limit(1),
      db.select().from(leaseTerms).where(eq(leaseTerms.householdId, householdId)).orderBy(asc(leaseTerms.startOn)),
    ]);
    const tenancy = tenancyRows[0];
    const addr = [tenancy?.unit && `Unit ${tenancy.unit}`, tenancy?.address].filter(Boolean).join(", ");

    // Photo metadata only — byte columns are fetched separately, and only for embedded images.
    const needPhotoMeta = has("issues") || has("photos");
    const photoMeta: PhotoMeta[] = needPhotoMeta
      ? await db.select({
          id: photos.id,
          kind: photos.kind,
          room: photos.room,
          caption: photos.caption,
          takenOn: photos.takenOn,
          issueId: photos.issueId,
          contentType: photos.contentType,
          hasThumb: sql<boolean>`(${photos.thumb} is not null)`,
          who: users.displayName,
        }).from(photos)
          .innerJoin(users, eq(users.id, photos.createdByUserId))
          .where(eq(photos.householdId, householdId))
          .orderBy(asc(photos.takenOn), asc(photos.createdAt))
      : [];

    const issueRows = has("issues")
      ? await db.select({
          id: issues.id,
          title: issues.title,
          location: issues.location,
          status: issues.status,
          openedOn: issues.openedOn,
          who: users.displayName,
        }).from(issues)
          .innerJoin(users, eq(users.id, issues.createdByUserId))
          .where(eq(issues.householdId, householdId))
          .orderBy(asc(issues.openedOn), asc(issues.createdAt))
      : [];

    const entryRows = has("issues") && issueRows.length
      ? await db.select({
          id: issueEntries.id,
          issueId: issueEntries.issueId,
          kind: issueEntries.kind,
          body: issueEntries.body,
          method: issueEntries.method,
          letter: issueEntries.letter,
          entryOn: issueEntries.entryOn,
          who: users.displayName,
        }).from(issueEntries)
          .innerJoin(users, eq(users.id, issueEntries.createdByUserId))
          .where(inArray(issueEntries.issueId, issueRows.map((issue) => issue.id)))
          .orderBy(asc(issueEntries.entryOn), asc(issueEntries.createdAt))
      : [];

    // Decide which images get embedded, in document order, capped for document size.
    const issuePhotoOrder = issueRows.flatMap((issue) => photoMeta.filter((photo) => photo.issueId === issue.id));
    const loosePhotos = photoMeta.filter((photo) => photo.issueId === null);
    const documentOrder = [...(has("issues") ? issuePhotoOrder : []), ...(has("photos") ? loosePhotos : [])];
    const embeddable = documentOrder.filter((photo) => photo.contentType.startsWith("image/"));
    const embedded = embeddable.slice(0, MAX_EMBEDDED_IMAGES);
    const thumbIds = embedded.filter((photo) => photo.hasThumb).map((photo) => photo.id);
    const fullIds = embedded.filter((photo) => !photo.hasThumb).map((photo) => photo.id);
    const dataUri = new Map<string, string>();
    if (thumbIds.length) {
      const rows = await db.select({ id: photos.id, contentType: photos.contentType, thumb: photos.thumb }).from(photos).where(inArray(photos.id, thumbIds));
      for (const row of rows) if (row.thumb) dataUri.set(row.id, `data:image/jpeg;base64,${row.thumb.toString("base64")}`);
    }
    if (fullIds.length) {
      const rows = await db.select({ id: photos.id, contentType: photos.contentType, data: photos.data }).from(photos).where(inArray(photos.id, fullIds));
      for (const row of rows) dataUri.set(row.id, `data:${row.contentType};base64,${row.data.toString("base64")}`);
    }

    const renderFigure = (photo: PhotoMeta, caption: string) => {
      const uri = dataUri.get(photo.id);
      if (!uri) return `<div class="pdfref">[photo on file: ${esc(fmtDate(photo.takenOn))}]</div>`;
      return `<figure><img src="${uri}" alt=""><figcaption>${caption}</figcaption></figure>`;
    };

    let body = "";

    if (has("cover")) {
      const [members, contactRows] = await Promise.all([
        householdMembers(householdId),
        db.select().from(contacts).where(eq(contacts.householdId, householdId)).orderBy(asc(contacts.createdAt)),
      ]);
      body += `<section class="cover">
        <div class="doc-kicker">Tenancy record</div>
        <h1>${esc(addr || "Tenancy record")}</h1>
        <table class="facts">
          <tr><th>Tenants</th><td>${esc(members.map((member) => member.displayName).join(", "))}</td></tr>
          ${terms.map((term) => `<tr><th>Lease term</th><td>${esc(fmtDate(term.startOn))} — ${esc(fmtDate(term.endOn))} · ${esc(fmtMoney(term.rentCents))} / month · due the ${esc(ordinal(term.dueDay))}</td></tr>`).join("")}
          ${tenancy && tenancy.depositCents > 0 ? `<tr><th>Security deposit</th><td>${esc(fmtMoney(tenancy.depositCents))}</td></tr>` : ""}
          ${contactRows.map((contact) => `<tr><th>${esc(contact.role || "Contact")}</th><td>${esc([contact.name, contact.org, contact.email].filter(Boolean).join(" · "))}</td></tr>`).join("")}
          <tr><th>Prepared</th><td>${esc(fmtDate(today))} · generated by the household&#39;s shared log</td></tr>
        </table>
        <p class="coverfoot">This packet is a chronological record kept during the tenancy: reported issues with the written notices sent and replies received, dated photographs, and a log of payments and deadlines. Dates shown are the dates entries were made.</p>
      </section>`;
    }

    if (has("issues") && issueRows.length) {
      body += `<section><h2>Issues &amp; notices</h2>`;
      for (const issue of issueRows) {
        const entries = entryRows.filter((entry) => entry.issueId === issue.id);
        const issuePhotos = photoMeta.filter((photo) => photo.issueId === issue.id);
        const letters = entries.filter((entry) => entry.kind === "sent" && entry.letter);
        body += `<div class="issue">
          <h3>${esc(issue.title)}</h3>
          <div class="issmeta">${issue.location ? `${esc(issue.location)} · ` : ""}reported ${esc(fmtDate(issue.openedOn))} · by ${esc(firstName(issue.who))} · ${issue.status === "open" ? `<b>open — day ${daysBetween(issue.openedOn, today)}</b>` : "resolved"}</div>
          <table class="timeline">
            <tr><td class="d">${esc(fmtDate(issue.openedOn))}</td><td>Reported.</td></tr>
            ${entries.map((entry) => `<tr><td class="d">${esc(fmtDate(entry.entryOn))}</td><td>${
              entry.kind === "sent" ? `<b>Notice sent</b>${entry.method ? ` — via ${esc(entry.method)}` : ""}. ${esc(entry.body)}` :
              entry.kind === "received" ? `<b>Their reply, filed.</b> ${esc(entry.body)}` :
              entry.kind === "status" ? `<b>${esc(entry.body)}</b>` : esc(entry.body)
            } <span class="by">— ${esc(firstName(entry.who))}</span></td></tr>`).join("")}
          </table>
          ${issuePhotos.length ? `<div class="photorow">${issuePhotos.map((photo) => photo.contentType === "application/pdf"
            ? `<div class="pdfref">[PDF on file: ${esc(photo.caption || fmtDate(photo.takenOn))}]</div>`
            : renderFigure(photo, `${esc(fmtDate(photo.takenOn))}${photo.caption ? " — " + esc(photo.caption) : ""}`)).join("")}</div>` : ""}
          ${letters.map((entry) => `
            <div class="letter"><div class="letterhead">Notice sent ${esc(fmtDate(entry.entryOn))}${entry.method ? ` · via ${esc(entry.method)}` : ""}</div>
            <pre>${esc(entry.letter)}</pre></div>`).join("")}
        </div>`;
      }
      body += `</section>`;
    }

    if (has("photos") && loosePhotos.length) {
      body += `<section><h2>Photo log</h2><p class="secnote">Dated photographs and received documents not tied to a specific issue.</p><div class="photogrid">`;
      for (const photo of loosePhotos) {
        if (photo.contentType === "application/pdf") {
          body += `<figure class="docfig"><div class="pdfref">[PDF on file: ${esc(photo.caption || fmtDate(photo.takenOn))}]</div><figcaption>${esc(fmtDate(photo.takenOn))}${photo.caption ? " — " + esc(photo.caption) : ""}</figcaption></figure>`;
        } else {
          const caption = `${esc(fmtDate(photo.takenOn))}${photo.room ? " · " + esc(photo.room) : ""}${photo.kind === "received" ? " · received" : ""}${photo.caption ? " — " + esc(photo.caption) : ""} <span class="by">(${esc(firstName(photo.who))})</span>`;
          body += renderFigure(photo, caption);
        }
      }
      body += `</div></section>`;
    }

    if (has("dates")) {
      const payer = alias(users, "payer");
      const recipient = alias(users, "recipient");
      const [paymentRows, eventRows] = await Promise.all([
        db.select({
          paidAt: payments.paidAt,
          amountCents: payments.amountCents,
          from: payer.displayName,
          to: recipient.displayName,
        }).from(payments)
          .innerJoin(payer, eq(payer.id, payments.payerUserId))
          .innerJoin(recipient, eq(recipient.id, payments.recipientUserId))
          .where(eq(payments.householdId, householdId))
          .orderBy(asc(payments.paidAt))
          .limit(MAX_PAYMENT_ROWS),
        db.select().from(calendarEvents).where(eq(calendarEvents.householdId, householdId)).orderBy(asc(calendarEvents.eventOn)),
      ]);
      const latestLease = terms[terms.length - 1];
      body += `<section><h2>Dates log</h2>
        ${paymentRows.length ? `<h4>Payments logged</h4><table class="timeline">
          ${paymentRows.map((payment) => `<tr><td class="d">${esc(fmtDate(payment.paidAt.toISOString()))}</td><td>${esc(firstName(payment.from))} → ${esc(firstName(payment.to))}</td><td class="amt">${esc(fmtMoney(payment.amountCents))}</td></tr>`).join("")}</table>` : ""}
        ${latestLease || eventRows.length ? `<h4>Standing dates</h4><table class="timeline">
          ${latestLease ? `<tr><td class="d">monthly</td><td>Rent · ${esc(fmtMoney(latestLease.rentCents))} due the ${esc(ordinal(latestLease.dueDay))}</td></tr>` : ""}
          ${eventRows.map((event) => `<tr><td class="d">${esc(fmtDate(event.eventOn))}</td><td>${esc(event.title)}${event.recur !== "none" ? ` (${esc(event.recur)})` : ""}${event.note ? " — " + esc(event.note) : ""}</td></tr>`).join("")}
          ${latestLease ? `<tr><td class="d">${esc(fmtDate(latestLease.endOn))}</td><td>Lease ends</td></tr>` : ""}</table>` : ""}
      </section>`;
    }

    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Tenancy record — ${esc(addr || "household")}</title><style>
      @page{margin:22mm 18mm}
      body{font-family:Georgia,'Times New Roman',serif;color:#111;background:#fff;font-size:11.5pt;line-height:1.55;margin:0}
      .noprint{font-family:Georgia,'Times New Roman',serif;background:#f4f4f2;border-bottom:1px solid #ccc;padding:10pt 14pt;display:flex;align-items:center;gap:12pt}
      .noprint button{font:inherit;font-size:10.5pt;padding:4pt 14pt;border:1px solid #111;background:#fff;cursor:pointer}
      .noprint span{color:#555;font-size:10pt}
      @media print{.noprint{display:none}}
      .doc-kicker{font-size:9pt;letter-spacing:.2em;text-transform:uppercase;color:#555}
      h1{font-size:23pt;margin:4pt 0 16pt;border-bottom:2.5pt solid #111;padding-bottom:8pt}
      h2{font-size:15pt;margin:0 0 10pt;border-bottom:1.5pt solid #111;padding-bottom:4pt}
      h3{font-size:12.5pt;margin:0 0 2pt}
      h4{font-size:10.5pt;margin:12pt 0 4pt;text-transform:uppercase;letter-spacing:.08em}
      section{page-break-before:always;padding-top:2pt;margin:14pt 18pt}
      section:first-of-type{page-break-before:auto}
      table.facts{border-collapse:collapse;width:100%;margin-top:8pt}
      table.facts th{text-align:left;font-weight:normal;color:#555;padding:5pt 12pt 5pt 0;white-space:nowrap;vertical-align:top;width:1%}
      table.facts td{padding:5pt 0;border-bottom:.5pt solid #CCC}
      .coverfoot{margin-top:20pt;color:#444;font-size:10pt}
      .issue{margin-bottom:18pt;page-break-inside:avoid}
      .issmeta{color:#555;font-size:10pt;margin-bottom:6pt}
      table.timeline{border-collapse:collapse;width:100%}
      table.timeline td{vertical-align:top;padding:3.5pt 0;border-bottom:.5pt solid #DDD;font-size:10.5pt}
      table.timeline td.d{white-space:nowrap;padding-right:12pt;color:#555;width:1%}
      table.timeline td.amt{text-align:right;white-space:nowrap;width:1%;padding-left:12pt}
      .by{color:#888;font-size:9pt}
      .photorow{display:flex;flex-wrap:wrap;gap:8pt;margin:8pt 0}
      .photorow figure{margin:0;width:130pt;page-break-inside:avoid}
      .photorow img{width:100%;border:.5pt solid #999}
      figcaption{font-size:8.5pt;color:#444;margin-top:2pt}
      .photogrid{display:grid;grid-template-columns:1fr 1fr;gap:12pt}
      .photogrid figure{margin:0;page-break-inside:avoid}
      .photogrid img{width:100%;border:.5pt solid #999}
      .letter{border:.75pt solid #111;padding:10pt 12pt;margin:10pt 0;page-break-inside:avoid}
      .letterhead{font-size:9pt;letter-spacing:.1em;text-transform:uppercase;color:#555;margin-bottom:6pt}
      .letter pre{white-space:pre-wrap;font-family:inherit;font-size:10.5pt;margin:0}
      .pdfref{font-size:9.5pt;color:#555;border:.5pt dashed #999;padding:8pt;margin:4pt 0}
      .secnote{color:#555;font-size:10pt;margin:0 0 8pt}
      @media print{section{margin:0}}
    </style></head><body><div class="noprint"><button type="button" onclick="window.print()">Print</button><span>Use your browser&#39;s Print → Save as PDF.</span></div>${body}</body></html>`;

    return new NextResponse(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
