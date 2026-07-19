"use client";

// Homestead's tenancy screens (Issues / Photos / Dates / Tenancy details),
// ported from Latch onto the FairShare engine. Each screen owns its data:
// it fetches from the household-scoped API and refreshes after mutations.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LIVE_EVENT } from "./live";

type MutateFn = (path: string, method: string, body?: unknown) => Promise<unknown>;

type IssueListItem = { id: string; title: string; location: string; status: "open" | "resolved"; openedOn: string; lastActivityOn: string; sentCount: number; photoCount: number };
type IssueEntry = { id: string; kind: "note" | "sent" | "received" | "status"; body: string; method: string; entryOn: string; hasLetter: boolean; authorName: string };
type IssueDetail = { issue: IssueListItem & { createdByName?: string }; entries: IssueEntry[]; photos: Array<{ id: string; takenOn: string; contentType: string; caption: string }> };
type PhotoItem = { id: string; kind: "photo" | "received"; room: string; caption: string; takenOn: string; issueId: string | null; contentType: string };
type Occurrence = { kind: "walkthrough" | "lease_end" | "custom"; id?: string; title: string; date: string; note: string; recur: string; source: string };
type CalendarData = { occurrences: Occurrence[]; marks: Array<{ date: string; kind: string }>; nextDeadline: Occurrence | null; leaseProgress: { day: number; total: number; left: number; pct: number } | null };
type Contact = { id: string; name: string; role: string; org: string; email: string; notes: string };
type Room = { id: string; name: string };
type Lease = { id: string; startOn: string; endOn: string; rentCents: number; dueDay: number };
type TenancyData = { tenancy: { address: string; unit: string; depositCents: number }; leases: Lease[]; currentLease: Lease | null; contacts: Contact[]; rooms: Room[]; members: Array<{ id: string; displayName: string }>; settings: { icsFeedUrl: string | null; icsLastSync: string | null; icsLastError: string | null; icsCount: number; remindLeadDays: number; staleDays: number } };

const money = (cents: number, currency = "USD") => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(cents / 100);
const fmtDate = (iso: string, year = true) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) });
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const daysBetween = (a: string, b: string) => Math.round((+new Date(`${b}T12:00:00`) - +new Date(`${a}T12:00:00`)) / 864e5);
const firstName = (name: string) => name.split(/\s+/)[0] || name;

function useHouseholdResource<T>(householdId: string, path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const hasData = useRef(false);
  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/households/${householdId}${path}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not load");
      hasData.current = true; setData(body as T); setError("");
    } catch (cause) {
      // A failed background refresh keeps showing the data we have; only a
      // failed first load surfaces the error state.
      if (!hasData.current) setError(cause instanceof Error ? cause.message : "Could not load");
    }
  }, [householdId, path]);
  // Same freshness contract as the money screens: refetch silently when the
  // app regains focus, and poll gently while it stays visible.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state lands after the fetch resolves, not synchronously
    void load();
    const refetch = () => { if (document.visibilityState === "visible") void load(); };
    const timer = setInterval(refetch, 45_000);
    window.addEventListener("focus", refetch);
    document.addEventListener("visibilitychange", refetch);
    window.addEventListener(LIVE_EVENT, refetch);
    return () => { clearInterval(timer); window.removeEventListener("focus", refetch); document.removeEventListener("visibilitychange", refetch); window.removeEventListener(LIVE_EVENT, refetch); };
  }, [load]);
  return { data, error, reload: load };
}

// ---------- Issues ----------

export function IssuesScreen({ householdId, mutate, onToast }: { householdId: string; mutate: MutateFn; onToast: (message: string) => void }) {
  const { data, error, reload } = useHouseholdResource<{ issues: IssueListItem[]; counts: { open: number; resolved: number } }>(householdId, "/issues");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"open" | "resolved" | "all">("open");
  const [reporting, setReporting] = useState(false);
  if (error) return <p className="empty">{error}</p>;
  if (!data) return <div className="wide-card loading-card">Loading issues…</div>;
  if (selectedId) return <IssueDetailView householdId={householdId} issueId={selectedId} mutate={mutate} onToast={onToast} onBack={() => { setSelectedId(null); void reload(); }} />;
  const visible = data.issues.filter((issue) => filter === "all" || issue.status === filter);
  const stale = data.issues.filter((issue) => issue.status === "open").map((issue) => ({ issue, quiet: daysBetween(issue.lastActivityOn, todayIso()) })).sort((a, b) => b.quiet - a.quiet)[0];
  return <div className="ledger-view">
    <div className="filters">{(["open", "resolved", "all"] as const).map((value) => <button key={value} className={`fchip ${filter === value ? "on" : ""}`} onClick={() => setFilter(value)}>{value === "open" ? `Open · ${data.counts.open}` : value === "resolved" ? `Resolved · ${data.counts.resolved}` : "All"}</button>)}</div>
    {visible.map((issue) => <button className="issrow" key={issue.id} onClick={() => setSelectedId(issue.id)}>
      <span className={`st ${issue.status}`} />
      <span><span className="t">{issue.title}</span><span className="s" style={{ display: "block" }}>{[issue.location, issue.status === "open" ? `day ${daysBetween(issue.openedOn, todayIso())}` : `resolved`, issue.sentCount ? `${issue.sentCount} notice${issue.sentCount === 1 ? "" : "s"} sent` : "nothing sent yet", issue.photoCount ? `${issue.photoCount} photo${issue.photoCount === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")}</span></span>
      <span className="go">›</span>
    </button>)}
    {!visible.length && <p className="empty">{filter === "open" ? <>Nothing broken right now. <b>Long may it last.</b></> : "Nothing here yet."}</p>}
    {stale && stale.quiet >= 7 && <div className="nudge"><span className="tx"><b>{stale.issue.title}</b> has been quiet for {stale.quiet} days — send a notice?</span><button className="go" onClick={() => setSelectedId(stale.issue.id)}>›</button></div>}
    <button className="primary-button" style={{ width: "100%", marginTop: 14 }} onClick={() => setReporting(true)}>Report an issue</button>
    {reporting && <ReportIssueModal householdId={householdId} mutate={mutate} close={() => setReporting(false)} done={(id) => { setReporting(false); onToast("Issue reported."); void reload(); setSelectedId(id); }} />}
  </div>;
}

function ReportIssueModal({ householdId, mutate, close, done }: { householdId: string; mutate: MutateFn; close: () => void; done: (id: string) => void }) {
  const { data } = useHouseholdResource<TenancyData>(householdId, "/tenancy");
  const [title, setTitle] = useState(""); const [location, setLocation] = useState(""); const [openedOn, setOpenedOn] = useState(todayIso()); const [body, setBody] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}><section className="modal" role="dialog" aria-modal="true"><div className="modal-header"><div><h2>Report an issue</h2><p>It starts a dated record you can send notices from.</p></div><button className="icon-button" onClick={close}>✕</button></div><div className="modal-body">
    {error && <div className="error-banner">{error}</div>}
    <label className="field-label">What&rsquo;s wrong?<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Dishwasher leaking under sink" maxLength={200} /></label>
    <label className="field-label">Where<input value={location} onChange={(e) => setLocation(e.target.value)} list="homestead-rooms" placeholder="Kitchen" maxLength={100} /></label>
    <datalist id="homestead-rooms">{(data?.rooms ?? []).map((room) => <option key={room.id} value={room.name} />)}</datalist>
    <label className="field-label">Noticed on<input type="date" value={openedOn} onChange={(e) => setOpenedOn(e.target.value)} /></label>
    <label className="field-label">Notes<textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={2000} placeholder="What happened, what you tried…" /></label>
    <button className="primary-button" style={{ width: "100%" }} disabled={busy || !title.trim()} onClick={async () => { setBusy(true); try { const result = await mutate(`/api/households/${householdId}/issues`, "POST", { title: title.trim(), location: location.trim(), openedOn, ...(body.trim() ? { body: body.trim() } : {}) }) as { issue: { id: string } }; done(result.issue.id); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not report"); setBusy(false); } }}>Start the record</button>
  </div></section></div>;
}

function IssueDetailView({ householdId, issueId, mutate, onToast, onBack }: { householdId: string; issueId: string; mutate: MutateFn; onToast: (message: string) => void; onBack: () => void }) {
  const { data, error, reload } = useHouseholdResource<IssueDetail>(householdId, `/issues/${issueId}`);
  const [adding, setAdding] = useState<null | "note" | "received">(null);
  const [noticing, setNoticing] = useState(false);
  const [body, setBody] = useState(""); const [method, setMethod] = useState(""); const [busy, setBusy] = useState(false);
  if (error) return <div className="ledger-view"><button className="ledger-back" onClick={onBack}>‹ ISSUES</button><p className="empty">{error}</p></div>;
  if (!data) return <div className="wide-card loading-card">Loading…</div>;
  const { issue, entries, photos } = data;
  const dotClass = (kind: IssueEntry["kind"]) => kind === "sent" ? "sent" : kind === "received" ? "received" : "";
  return <div className="ledger-view">
    <button className="ledger-back" onClick={onBack}>‹ ISSUES</button>
    <div className="wide-card">
      <p className="idl">{issue.status === "open" ? `Open · day ${daysBetween(issue.openedOn, todayIso())}` : "Resolved"}{issue.location ? ` · ${issue.location}` : ""}</p>
      <h2 style={{ margin: "4px 0 2px" }}>{issue.title}</h2>
      <ul className="tl">
        <li><span className="when">{fmtDate(issue.openedOn)}</span><span className="what" style={{ display: "block" }}><b>Reported.</b></span></li>
        {entries.map((entry) => <li key={entry.id} className={dotClass(entry.kind)}><span className="when">{fmtDate(entry.entryOn)} · {firstName(entry.authorName)}</span><span className="what" style={{ display: "block" }}>
          {entry.kind === "sent" ? <><b>Notice sent</b> — via {entry.method || "message"}. {entry.body}{entry.hasLetter && <a className="docline" style={{ marginLeft: 6 }} href={`/api/households/${householdId}/issues/${issueId}/letters/${entry.id}`} target="_blank" rel="noreferrer">the letter</a>}</>
            : entry.kind === "received" ? <><b>Their reply, filed.</b> {entry.body}{entry.method ? ` (via ${entry.method})` : ""}</>
            : entry.kind === "status" ? <b>{entry.body}</b> : entry.body}
        </span></li>)}
        {issue.status === "open" && <li className="warn"><span className="when">today</span><span className="what" style={{ display: "block" }}>Still open.</span></li>}
      </ul>
      {photos.length > 0 && <div className="issphotos">{photos.map((photo) => <a key={photo.id} href={`/api/households/${householdId}/photos/${photo.id}/file`} target="_blank" rel="noreferrer">{photo.contentType === "application/pdf" ? <span className="doctile" style={{ width: 56, height: 56, display: "grid", placeItems: "center" }}>PDF</span> : <img src={`/api/households/${householdId}/photos/${photo.id}/file?t=1`} alt={photo.caption || `Photo from ${photo.takenOn}`} width={56} height={56} style={{ borderRadius: 12, objectFit: "cover" }} />}</a>)}</div>}
    </div>
    {adding && <div className="wide-card">
      <p className="idl">{adding === "note" ? "Add a note" : "File their reply"}</p>
      {adding === "received" && <label className="field-label">Via<input value={method} onChange={(e) => setMethod(e.target.value)} placeholder="email" maxLength={60} /></label>}
      <label className="field-label">What happened?<textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={2000} /></label>
      <div className="ledger-btnrow"><button className="ledger-btn solid" disabled={busy || !body.trim()} onClick={async () => { setBusy(true); try { await mutate(`/api/households/${householdId}/issues/${issueId}/entries`, "POST", { kind: adding, body: body.trim(), method: method.trim() }); setAdding(null); setBody(""); setMethod(""); await reload(); } catch (cause) { onToast(cause instanceof Error ? cause.message : "Could not save"); } finally { setBusy(false); } }}>Save</button><button className="ledger-btn ghost" onClick={() => setAdding(null)}>Cancel</button></div>
    </div>}
    <div className="ledger-btnrow" style={{ marginTop: 14, flexWrap: "wrap" }}>
      {issue.status === "open" && <button className="ledger-btn solid" onClick={() => setNoticing(true)}>Send a notice</button>}
      <button className="ledger-btn ghost" onClick={() => { setAdding("note"); setBody(""); }}>Add a note</button>
      <button className="ledger-btn ghost" onClick={() => { setAdding("received"); setBody(""); }}>File their reply</button>
      <button className="ledger-btn ghost" onClick={async () => { try { await mutate(`/api/households/${householdId}/issues/${issueId}/status`, "POST", { status: issue.status === "open" ? "resolved" : "open" }); onToast(issue.status === "open" ? "Marked resolved." : "Reopened."); await reload(); } catch (cause) { onToast(cause instanceof Error ? cause.message : "Could not update"); } }}>{issue.status === "open" ? "Mark resolved" : "Reopen"}</button>
    </div>
    {noticing && <NoticeModal householdId={householdId} issue={issue} entries={entries} mutate={mutate} close={() => setNoticing(false)} done={() => { setNoticing(false); onToast("Notice recorded — the letter is saved on the timeline."); void reload(); }} />}
  </div>;
}

function NoticeModal({ householdId, issue, entries, mutate, close, done }: { householdId: string; issue: IssueListItem; entries: IssueEntry[]; mutate: MutateFn; close: () => void; done: () => void }) {
  const { data } = useHouseholdResource<TenancyData>(householdId, "/tenancy");
  const [contactChoice, setContactChoice] = useState(""); const [method, setMethod] = useState("email"); const [edited, setEdited] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const priorSent = entries.filter((entry) => entry.kind === "sent");
  const contactId = contactChoice || data?.contacts[0]?.id || "";
  // The default letter is derived, never stored — editing it switches to the edited copy.
  const defaultLetter = useMemo(() => {
    if (!data) return "";
    const contact = data.contacts.find((item) => item.id === contactId);
    const address = [data.tenancy.unit && `Unit ${data.tenancy.unit}`, data.tenancy.address].filter(Boolean).join(", ") || "[address]";
    const tenants = data.members.map((member) => member.displayName).join(" and ") || "[tenants]";
    const opening = priorSent.length
      ? `This is a follow-up to ${priorSent.length === 1 ? "my notice" : "my notices"} of ${priorSent.map((entry) => fmtDate(entry.entryOn)).join(", ")}. ${daysBetween(issue.openedOn, todayIso())} days have now passed since this issue was reported, and it remains unresolved.`
      : `I am writing to report the following issue at ${address}${issue.location ? ` (${issue.location.toLowerCase()})` : ""}, first noticed on ${fmtDate(issue.openedOn)}.`;
    return `${fmtDate(todayIso())}\n\nDear ${contact?.name ?? "[recipient]"},\n\n${opening}\n\n${issue.title}.\n\nPlease let us know when this can be addressed. We are happy to arrange access.\n\nThank you,\n${tenants}\n${address}`;
  }, [data, contactId, issue, priorSent]);
  const letter = edited ?? defaultLetter;
  const setLetter = setEdited;
  const setContactId = setContactChoice;
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}><section className="modal" role="dialog" aria-modal="true"><div className="modal-header"><div><h2>Send a notice</h2><p>The letter is kept word-for-word on the record.</p></div><button className="icon-button" onClick={close}>✕</button></div><div className="modal-body">
    {error && <div className="error-banner">{error}</div>}
    <label className="field-label">To<select value={contactId} onChange={(e) => setContactId(e.target.value)}>{(data?.contacts ?? []).map((contact) => <option key={contact.id} value={contact.id}>{contact.name}{contact.role ? ` (${contact.role})` : ""}</option>)}{!data?.contacts.length && <option value="">the landlord (add contacts under Lease &amp; contacts)</option>}</select></label>
    <label className="field-label">How it goes out<select value={method} onChange={(e) => setMethod(e.target.value)}>{["email", "certified mail", "mail", "hand-delivered", "portal"].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
    <label className="field-label">The letter<textarea value={letter} onChange={(e) => setLetter(e.target.value)} rows={12} maxLength={20000} style={{ fontFamily: "Georgia, serif", fontSize: 13 }} /></label>
    <button className="primary-button" style={{ width: "100%" }} disabled={busy || !letter.trim()} onClick={async () => { setBusy(true); try { await mutate(`/api/households/${householdId}/issues/${issue.id}/notice`, "POST", { ...(contactId ? { contactId } : {}), letter, method }); done(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not record the notice"); setBusy(false); } }}>Record it as sent</button>
    <p className="ledger-note">Homestead doesn&rsquo;t send it for you — send the letter by {method}, and this stamps the record.</p>
  </div></section></div>;
}

// ---------- Photos ----------

export function PhotosScreen({ householdId, csrfToken, mutate, onToast }: { householdId: string; csrfToken: string; mutate: MutateFn; onToast: (message: string) => void }) {
  const { data, error, reload } = useHouseholdResource<{ photos: PhotoItem[]; rooms: string[] }>(householdId, "/photos");
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState<PhotoItem | null>(null);
  const [uploading, setUploading] = useState(false);
  if (error) return <p className="empty">{error}</p>;
  if (!data) return <div className="wide-card loading-card">Loading photos…</div>;
  const usedRooms = [...new Set(data.photos.map((photo) => photo.room).filter(Boolean))].sort();
  const visible = data.photos.filter((photo) => filter === "all" ? true : filter === "received" ? photo.kind === "received" : filter === "docs" ? photo.contentType === "application/pdf" : photo.room === filter);
  const months: Array<{ key: string; label: string; photos: PhotoItem[] }> = [];
  for (const photo of visible) { const key = photo.takenOn.slice(0, 7); const bucket = months[months.length - 1]; const label = new Date(`${photo.takenOn}T12:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" }); if (bucket && bucket.key === key) bucket.photos.push(photo); else months.push({ key, label, photos: [photo] }); }
  const fileHref = (photo: PhotoItem, thumb = false) => `/api/households/${householdId}/photos/${photo.id}/file${thumb ? "?t=1" : ""}`;
  return <div className="ledger-view">
    <div className="filters">{["all", "received", "docs", ...usedRooms].map((value) => <button key={value} className={`fchip ${filter === value ? "on" : ""}`} onClick={() => setFilter(value)}>{value === "all" ? "All" : value === "received" ? "Received" : value === "docs" ? "Docs" : value}</button>)}</div>
    {months.map((bucket) => <div key={bucket.key}>
      <div className="moh"><span className="m">{bucket.label}</span><span className="c">{bucket.photos.length} item{bucket.photos.length === 1 ? "" : "s"}</span></div>
      <div className="pgrid">{bucket.photos.map((photo) => <a key={photo.id} onClick={(event) => { event.preventDefault(); setSelected(photo); }} href={fileHref(photo)} className={photo.contentType === "application/pdf" ? "doctile" : ""}>
        {photo.contentType !== "application/pdf" && <img src={fileHref(photo, true)} alt={photo.caption || `Photo from ${photo.takenOn}`} loading="lazy" />}
        {photo.contentType === "application/pdf" && <span style={{ fontWeight: 700, fontSize: 11 }}>PDF</span>}
        {photo.issueId && <span className="tag">!</span>}
        <span className="stamp">{fmtDate(photo.takenOn, false).toUpperCase()}</span>
      </a>)}</div>
    </div>)}
    {!visible.length && <p className="empty">No photos here yet. <b>Move-in shots are the ones you&rsquo;ll wish you had.</b></p>}
    <button className="primary-button" style={{ width: "100%", marginTop: 14 }} onClick={() => setUploading(true)}>Add a photo</button>
    {uploading && <UploadModal householdId={householdId} csrfToken={csrfToken} rooms={data.rooms.length ? data.rooms : usedRooms} close={() => setUploading(false)} done={() => { setUploading(false); onToast("Filed."); void reload(); }} />}
    {selected && <PhotoDetailModal householdId={householdId} photo={selected} rooms={data.rooms.length ? data.rooms : usedRooms} mutate={mutate} onToast={onToast} close={() => setSelected(null)} changed={() => { void reload(); }} />}
  </div>;
}

function UploadModal({ householdId, csrfToken, rooms, close, done }: { householdId: string; csrfToken: string; rooms: string[]; close: () => void; done: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<"photo" | "received">("photo"); const [room, setRoom] = useState(""); const [caption, setCaption] = useState(""); const [takenOn, setTakenOn] = useState(todayIso());
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}><section className="modal" role="dialog" aria-modal="true"><div className="modal-header"><div><h2>Add to the log</h2><p>Photos are re-compressed; PDFs are kept as-is.</p></div><button className="icon-button" onClick={close}>✕</button></div><div className="modal-body">
    {error && <div className="error-banner">{error}</div>}
    <label className="field-label">File<input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
    <label className="field-label">What is it?<select value={kind} onChange={(e) => setKind(e.target.value as "photo" | "received")}><option value="photo">Something we photographed</option><option value="received">Something we received</option></select></label>
    <label className="field-label">Room<input value={room} onChange={(e) => setRoom(e.target.value)} list="homestead-rooms-up" maxLength={100} placeholder="Kitchen" /></label>
    <datalist id="homestead-rooms-up">{rooms.map((name) => <option key={name} value={name} />)}</datalist>
    <label className="field-label">Taken on<input type="date" value={takenOn} onChange={(e) => setTakenOn(e.target.value)} /></label>
    <label className="field-label">Caption<input value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={300} /></label>
    <button className="primary-button" style={{ width: "100%" }} disabled={busy || !file} onClick={async () => {
      if (!file) return; setBusy(true); setError("");
      try {
        const form = new FormData(); form.append("file", file); form.append("kind", kind); form.append("room", room.trim()); form.append("caption", caption.trim()); form.append("takenOn", takenOn);
        const response = await fetch(`/api/households/${householdId}/photos`, { method: "POST", headers: { "x-csrf-token": csrfToken }, body: form });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error ?? "Upload failed");
        done();
      } catch (cause) { setError(cause instanceof Error ? cause.message : "Upload failed"); setBusy(false); }
    }}>{busy ? "Filing…" : "File it"}</button>
  </div></section></div>;
}

function PhotoDetailModal({ householdId, photo, rooms, mutate, onToast, close, changed }: { householdId: string; photo: PhotoItem; rooms: string[]; mutate: MutateFn; onToast: (message: string) => void; close: () => void; changed: () => void }) {
  const [editing, setEditing] = useState(false);
  const [room, setRoom] = useState(photo.room); const [caption, setCaption] = useState(photo.caption); const [takenOn, setTakenOn] = useState(photo.takenOn); const [kind, setKind] = useState(photo.kind);
  const href = `/api/households/${householdId}/photos/${photo.id}/file`;
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}><section className="modal" role="dialog" aria-modal="true"><div className="modal-header"><div><h2>{photo.caption || fmtDate(photo.takenOn)}</h2><p>{[fmtDate(photo.takenOn), photo.room, photo.kind === "received" ? "received" : ""].filter(Boolean).join(" · ")}</p></div><button className="icon-button" onClick={close}>✕</button></div><div className="modal-body">
    {photo.contentType === "application/pdf" ? <a className="secondary-button" href={href} target="_blank" rel="noreferrer">Open the PDF</a> : <img src={href} alt={photo.caption || `Photo from ${photo.takenOn}`} style={{ width: "100%", borderRadius: 18 }} />}
    {editing ? <>
      <label className="field-label">Taken on<input type="date" value={takenOn} onChange={(e) => setTakenOn(e.target.value)} /></label>
      <label className="field-label">Room<select value={room} onChange={(e) => setRoom(e.target.value)}><option value="">—</option>{rooms.map((name) => <option key={name} value={name}>{name}</option>)}{room && !rooms.includes(room) && <option value={room}>{room}</option>}</select></label>
      <label className="field-label">Kind<select value={kind} onChange={(e) => setKind(e.target.value as "photo" | "received")}><option value="photo">Photo</option><option value="received">Received</option></select></label>
      <label className="field-label">Caption<input value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={300} /></label>
      <div className="ledger-btnrow"><button className="ledger-btn solid" onClick={async () => { try { await mutate(`/api/households/${householdId}/photos/${photo.id}`, "PATCH", { takenOn, room, caption, kind }); onToast("Updated."); changed(); close(); } catch (cause) { onToast(cause instanceof Error ? cause.message : "Could not update"); } }}>Save</button><button className="ledger-btn ghost" onClick={() => setEditing(false)}>Cancel</button></div>
    </> : <div className="ledger-btnrow" style={{ marginTop: 12 }}>
      <button className="ledger-btn ghost" onClick={() => setEditing(true)}>Edit details</button>
      <button className="ledger-btn ghost danger" onClick={async () => { if (!confirm("Delete this from the log? There is no undo.")) return; try { await mutate(`/api/households/${householdId}/photos/${photo.id}`, "DELETE"); onToast("Deleted."); changed(); close(); } catch (cause) { onToast(cause instanceof Error ? cause.message : "Could not delete"); } }}>Delete</button>
    </div>}
  </div></section></div>;
}

// ---------- Dates ----------

const OCC_TINT: Record<string, string> = { walkthrough: "sage", lease_end: "blush", custom: "sky" };

export function DatesScreen({ householdId, mutate, onToast, onPayTab }: { householdId: string; mutate: MutateFn; onToast: (message: string) => void; onPayTab: () => void }) {
  const [extended, setExtended] = useState(false);
  const [monthOffset, setMonthOffset] = useState(0);
  const today = todayIso();
  const shifted = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + monthOffset, 1);
  const shownMonth = `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, "0")}`;
  const browsing = monthOffset !== 0;
  const { data, error, reload } = useHouseholdResource<CalendarData>(householdId, browsing ? `/calendar?month=${shownMonth}` : `/calendar${extended ? "?extended=1" : ""}`);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState(""); const [eventOn, setEventOn] = useState(todayIso()); const [recur, setRecur] = useState("none"); const [note, setNote] = useState(""); const [busy, setBusy] = useState(false);
  if (error) return <p className="empty">{error}</p>;
  if (!data) return <div className="wide-card loading-card">Loading dates…</div>;
  const marks = new Map(data.marks.map((mark) => [mark.date, mark.kind]));
  // Monday-start grid over the shown month.
  const [year, month] = [shifted.getFullYear(), shifted.getMonth()];
  const first = shifted;
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const cells: Array<{ iso: string; day: number; dim: boolean }> = [];
  for (let index = 0; index < 42; index += 1) { const cell = new Date(start); cell.setDate(start.getDate() + index); const iso = `${cell.getFullYear()}-${String(cell.getMonth() + 1).padStart(2, "0")}-${String(cell.getDate()).padStart(2, "0")}`; cells.push({ iso, day: cell.getDate(), dim: cell.getMonth() !== month }); }
  while (cells.length > 35 && cells.slice(35).every((cell) => cell.dim)) cells.length = 35;
  return <div className="ledger-view">
    <div className="wide-card">
      <div className="mh">
        <button className="cal-nav" aria-label="Previous month" onClick={() => setMonthOffset((value) => value - 1)}>‹</button>
        <span className="m">{first.toLocaleDateString(undefined, { month: "long" })} <span className="y">{year}</span></span>
        <span style={{ display: "inline-flex", gap: 6 }}>
          {browsing && <button className="cal-nav today-btn" onClick={() => setMonthOffset(0)}>today</button>}
          <button className="cal-nav" aria-label="Next month" onClick={() => setMonthOffset((value) => value + 1)}>›</button>
        </span>
      </div>
      <div className="dategrid">
        {["MO", "TU", "WE", "TH", "FR", "SA", "SU"].map((dow) => <span className="dow" key={dow}>{dow}</span>)}
        {cells.map((cell) => <span key={cell.iso} className={`d ${cell.dim ? "dim" : ""} ${cell.iso === today ? "today" : marks.has(cell.iso) ? (marks.get(cell.iso) === "lease_end" ? "markr" : "mark") : ""}`}>{cell.day}</span>)}
      </div>
    </div>
    {data.occurrences.map((occurrence, index) => <div className="ev" key={`${occurrence.kind}:${occurrence.id ?? occurrence.title}:${occurrence.date}:${index}`}>
      <span className={`cal ${occurrence.source === "ics" ? "sky" : OCC_TINT[occurrence.kind] ?? "sky"}`}><span className="mm">{new Date(`${occurrence.date}T12:00:00`).toLocaleDateString(undefined, { month: "short" })}</span><span className="dd">{Number(occurrence.date.slice(8, 10))}</span></span>
      <span><span className="t" style={{ display: "block" }}>{occurrence.title}</span>{(occurrence.note || occurrence.date < today) && <span className="s" style={{ display: "block" }}>{[occurrence.note, occurrence.date < today ? "past" : ""].filter(Boolean).join(" · ")}</span>}</span>
      {occurrence.source === "ics" ? <span className="rec">from calendar</span> : occurrence.kind === "walkthrough" ? <span className="rec">auto</span> : occurrence.recur !== "none" ? <span className="rec">{occurrence.recur}</span> : occurrence.kind === "custom" && occurrence.id ? <button className="rec" style={{ border: 0, cursor: "pointer" }} onClick={async () => { if (!confirm(`Remove “${occurrence.title}”?`)) return; try { await mutate(`/api/households/${householdId}/calendar/events/${occurrence.id}`, "DELETE"); await reload(); } catch (cause) { onToast(cause instanceof Error ? cause.message : "Could not remove"); } }}>remove</button> : null}
    </div>)}
    {!data.occurrences.length && <p className="empty">Nothing on the calendar {browsing ? `in ${first.toLocaleDateString(undefined, { month: "long", year: "numeric" })}` : extended ? "in the next six months" : "this month"}.</p>}
    <div className="ledger-btnrow" style={{ marginTop: 14 }}>
      {!browsing && <button className="ledger-btn ghost" onClick={() => setExtended((value) => !value)}>{extended ? "This month" : "See more · next 6 months"}</button>}
      <button className="ledger-btn solid" onClick={() => { setEventOn(browsing ? `${shownMonth}-01` : todayIso()); setAdding(true); }}>Add a date</button>
    </div>
    <p className="ledger-note">Bills and rent live on the <button style={{ font: "inherit", color: "inherit", textDecoration: "underline", background: "none", border: 0, padding: 0, cursor: "pointer" }} onClick={onPayTab}>Pay tab</button>; a shared phone calendar can sync in under Lease &amp; contacts.</p>
    {adding && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setAdding(false); }}><section className="modal" role="dialog" aria-modal="true"><div className="modal-header"><div><h2>Add a date</h2><p>Reminders go to everyone before it lands.</p></div><button className="icon-button" onClick={() => setAdding(false)}>✕</button></div><div className="modal-body">
      <label className="field-label">What<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="HOA inspection" /></label>
      <label className="field-label">When<input type="date" value={eventOn} onChange={(e) => setEventOn(e.target.value)} /></label>
      <label className="field-label">Repeats<select value={recur} onChange={(e) => setRecur(e.target.value)}>{["none", "monthly", "quarterly", "yearly"].map((value) => <option key={value} value={value}>{value === "none" ? "just once" : value}</option>)}</select></label>
      <label className="field-label">Note<input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></label>
      <button className="primary-button" style={{ width: "100%" }} disabled={busy || !title.trim()} onClick={async () => { setBusy(true); try { await mutate(`/api/households/${householdId}/calendar/events`, "POST", { title: title.trim(), eventOn, recur, note: note.trim() }); setAdding(false); setTitle(""); setNote(""); setRecur("none"); onToast("On the calendar."); await reload(); } catch (cause) { onToast(cause instanceof Error ? cause.message : "Could not add"); } finally { setBusy(false); } }}>Add it</button>
    </div></section></div>}
  </div>;
}

// ---------- The lease (read-only "state of the tenancy"; editing lives in Settings) ----------

const addDaysIso = (iso: string, delta: number) => { const date = new Date(`${iso}T12:00:00`); date.setDate(date.getDate() + delta); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };
const ordinal = (n: number) => `${n}${n === 1 || n === 21 ? "st" : n === 2 || n === 22 ? "nd" : n === 3 || n === 23 ? "rd" : "th"}`;
const calTile = (iso: string) => ({ mm: new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: "short" }), dd: Number(iso.slice(8, 10)) });

export function LeaseScreen({ householdId, onBack, currency }: { householdId: string; onBack: () => void; currency: string }) {
  const { data: tenancy, error } = useHouseholdResource<TenancyData>(householdId, "/tenancy");
  const { data: calendar } = useHouseholdResource<CalendarData>(householdId, "/calendar");
  if (error) return <div className="ledger-view"><button className="ledger-back" onClick={onBack}>‹ HOME</button><p className="empty">{error}</p></div>;
  if (!tenancy) return <div className="wide-card loading-card">Loading…</div>;
  const lease = tenancy.currentLease;
  const progress = calendar?.leaseProgress ?? null;
  if (!lease) return <div className="ledger-view">
    <button className="ledger-back" onClick={onBack}>‹ HOME</button>
    <p className="empty">No lease on file yet. <b>Set it up under Settings</b> — address, term, rent, and the deposit all live there.</p>
    <a className="secondary-button" style={{ textAlign: "center", textDecoration: "none" }} href="/settings">Open Settings</a>
  </div>;
  const today = todayIso();
  const walkthroughOn = addDaysIso(lease.endOn, -14);
  const depositOn = addDaysIso(lease.endOn, 1);
  const ended = lease.endOn < today;
  const endgame = [
    { iso: walkthroughOn, tint: "sage", title: "Record move-out walkthrough", note: "every room, slow pan · video stays on your phone", badge: "auto" },
    { iso: lease.endOn, tint: "blush", title: ended ? "Lease ended" : "Lease ends", note: "keys back · final meter photos", badge: null },
    { iso: depositOn, tint: "butter", title: "Deposit window opens", note: `${tenancy.tenancy.depositCents ? `${money(tenancy.tenancy.depositCents, currency)} held · ` : ""}packet ready to send`, badge: null },
  ];
  return <div className="ledger-view">
    <button className="ledger-back" onClick={onBack}>‹ HOME</button>
    <div className="wide-card">
      <p className="idl" style={{ display: "flex", justifyContent: "space-between" }}><span>Where we stand</span><a href="/settings" style={{ color: "var(--green-deep, #5D7A43)", fontWeight: 700, textDecoration: "none" }}>Edit ›</a></p>
      {progress ? <>
        <p className="ledger-big" style={{ margin: "4px 0 0" }}>{progress.left > 0 ? `${progress.left} day${progress.left === 1 ? "" : "s"} left` : "Term is over"}</p>
        <div className="hb-track"><i style={{ width: `${Math.min(progress.pct, 100)}%` }} /><b style={{ left: `${Math.min(progress.pct, 100)}%` }} /></div>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, marginTop: 8, color: "var(--muted, #7C8272)", fontWeight: 600 }}><span>day {progress.day} of {progress.total}</span><span>{ended ? "ended" : "ends"} {fmtDate(lease.endOn, false)}</span></div>
      </> : <p className="ledger-note">Runs {fmtDate(lease.startOn)} — {fmtDate(lease.endOn)}.</p>}
    </div>
    <p className="sech">The endgame</p>
    {endgame.map((item) => <div className="ev" key={item.title}>
      <span className={`cal ${item.tint}`}><span className="mm">{calTile(item.iso).mm}</span><span className="dd">{calTile(item.iso).dd}</span></span>
      <span><span className="t" style={{ display: "block" }}>{item.title}</span><span className="s" style={{ display: "block" }}>{item.note}</span></span>
      {item.badge ? <span className="rec">{item.badge}</span> : item.iso < today && !ended ? <span className="rec">past</span> : null}
    </div>)}
    <div className="wide-card">
      <p className="idl">The story so far</p>
      <ul className="tl">
        {tenancy.leases.map((term, index) => <li key={term.id}><span className="when">{fmtDate(term.startOn)}</span><span className="what" style={{ display: "block" }}><b>{index === 0 ? "Signed." : "Renewed."}</b> {money(term.rentCents, currency)}/mo, due the {ordinal(term.dueDay)}.</span></li>)}
        <li className="warn"><span className="when">{fmtDate(lease.endOn)}</span><span className="what" style={{ display: "block" }}><b>{ended ? "Term ended." : "Term ends."}</b></span></li>
      </ul>
    </div>
    <a className="primary-button" style={{ width: "100%", marginTop: 14, textDecoration: "none", boxSizing: "border-box" }} href={`/api/households/${householdId}/packet`} target="_blank" rel="noreferrer">Open the move-out packet</a>
    <p className="ledger-note">Issues, notices, letters &amp; photos as one formal document — prints stern on purpose. Editing the lease itself lives in Settings.</p>
  </div>;
}

// ---------- Tenancy (lease, contacts, rooms, calendar sync, packet) ----------

export function TenancyScreen({ householdId, mutate, onToast, onBack, currency }: { householdId: string; mutate: MutateFn; onToast: (message: string) => void; onBack?: () => void; currency: string }) {
  const { data, error, reload } = useHouseholdResource<TenancyData>(householdId, "/tenancy");
  const [editing, setEditing] = useState(false);
  const [contactModal, setContactModal] = useState<Contact | "new" | null>(null);
  const [feedUrl, setFeedUrl] = useState<string | null>(null);
  const [newRoom, setNewRoom] = useState("");
  if (error) return <div className="ledger-view">{onBack && <button className="ledger-back" onClick={onBack}>‹ HOME</button>}<p className="empty">{error}</p></div>;
  if (!data) return <div className="wide-card loading-card">Loading…</div>;
  const lease = data.currentLease;
  const packetBase = `/api/households/${householdId}/packet`;
  return <div className="ledger-view">
    {onBack && <button className="ledger-back" onClick={onBack}>‹ HOME</button>}
    <div className="wide-card">
      <p className="idl">The lease</p>
      <div className="kv-rows">
        <Row k="Address" v={[data.tenancy.unit && `Unit ${data.tenancy.unit}`, data.tenancy.address || "—"].filter(Boolean).join(", ")} />
        <Row k="Term" v={lease ? `${fmtDate(lease.startOn)} — ${fmtDate(lease.endOn)}` : "—"} />
        {data.leases.length > 1 && <Row k="Prior terms" v={`${data.leases.length - 1} kept on file`} />}
        <Row k="Rent" v={lease ? `${money(lease.rentCents, currency)} / month · due the ${lease.dueDay}${lease.dueDay === 1 ? "st" : lease.dueDay === 2 ? "nd" : lease.dueDay === 3 ? "rd" : "th"}` : "—"} />
        <Row k="Deposit" v={data.tenancy.depositCents ? money(data.tenancy.depositCents, currency) : "—"} />
        <Row k="Tenants" v={data.members.map((member) => member.displayName).join(", ")} />
      </div>
      <button className="secondary-button" style={{ marginTop: 12 }} onClick={() => setEditing(true)}>Edit lease &amp; address</button>
    </div>
    <div className="wide-card">
      <p className="idl">Who notices go to</p>
      {data.contacts.map((contact) => <button key={contact.id} className="fr-row" style={{ width: "100%" }} onClick={() => setContactModal(contact)}><span className="fr-avatar">{contact.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()}</span><span className="fr-who"><b>{contact.name}</b><small>{[contact.role, contact.org, contact.email].filter(Boolean).join(" · ") || "no details"}</small></span></button>)}
      {!data.contacts.length && <p className="ledger-note">No contacts yet — add the landlord so notices have somewhere to go.</p>}
      <button className="secondary-button" style={{ marginTop: 10 }} onClick={() => setContactModal("new")}>Add a contact</button>
    </div>
    <div className="wide-card">
      <p className="idl">Rooms &amp; areas</p>
      <div className="filters" style={{ marginTop: 8 }}>{data.rooms.map((room) => <span key={room.id} className="fchip">{room.name}<button style={{ border: 0, background: "none", marginLeft: 6, cursor: "pointer", color: "inherit", font: "inherit" }} aria-label={`Remove ${room.name}`} onClick={async () => { if (!confirm(`Remove “${room.name}” from the pick list? Tagged photos keep their tag.`)) return; try { await mutate(`/api/households/${householdId}/rooms/${room.id}`, "DELETE"); await reload(); } catch (cause) { onToast(cause instanceof Error ? cause.message : "Could not remove"); } }}>✕</button></span>)}</div>
      <div className="ledger-btnrow" style={{ marginTop: 10 }}>
        <input value={newRoom} onChange={(e) => setNewRoom(e.target.value)} maxLength={60} placeholder="Add a room…" style={{ flex: 1 }} />
        <button className="ledger-btn ghost" disabled={!newRoom.trim()} onClick={async () => { try { await mutate(`/api/households/${householdId}/rooms`, "POST", { name: newRoom.trim() }); setNewRoom(""); await reload(); } catch (cause) { onToast(cause instanceof Error ? cause.message : "Could not add"); } }}>Add</button>
      </div>
      {!data.rooms.length && <div className="ledger-btnrow" style={{ marginTop: 8 }}><button className="ledger-btn ghost" onClick={async () => { try { for (const name of ["Kitchen", "Living room", "Bathroom", "Bedroom", "Hallway", "Balcony", "Building"]) await mutate(`/api/households/${householdId}/rooms`, "POST", { name }); await reload(); } catch (cause) { onToast(cause instanceof Error ? cause.message : "Could not seed rooms"); } }}>Start with the usual rooms</button></div>}
    </div>
    <div className="wide-card">
      <p className="idl">Shared phone calendar</p>
      <p className="ledger-note" style={{ marginTop: 6 }}>Paste the public link of a shared iCloud/Google calendar and its events appear under Dates. One-way — the phone stays the source of truth.</p>
      <label className="field-label">Feed URL<input value={feedUrl ?? data.settings.icsFeedUrl ?? ""} onChange={(e) => setFeedUrl(e.target.value)} placeholder="webcal://…" /></label>
      <div className="ledger-btnrow">
        <button className="ledger-btn ghost" onClick={async () => { try { await mutate(`/api/households/${householdId}/tenancy/settings`, "PATCH", { icsFeedUrl: (feedUrl ?? data.settings.icsFeedUrl ?? "").trim() || null }); onToast("Calendar saved — syncing."); await reload(); } catch (cause) { onToast(cause instanceof Error ? cause.message : "Could not save"); } }}>Save &amp; sync</button>
        {data.settings.icsFeedUrl && <button className="ledger-btn ghost danger" onClick={async () => { try { await mutate(`/api/households/${householdId}/tenancy/settings`, "PATCH", { icsFeedUrl: null }); setFeedUrl(null); onToast("Calendar disconnected."); await reload(); } catch (cause) { onToast(cause instanceof Error ? cause.message : "Could not disconnect"); } }}>Disconnect</button>}
      </div>
      <p className="ledger-note">{data.settings.icsLastError ? `Last sync failed: ${data.settings.icsLastError}` : data.settings.icsLastSync ? `Synced ${new Date(data.settings.icsLastSync).toLocaleString()} · ${data.settings.icsCount} events` : "Not synced yet."}</p>
    </div>
    <div className="wide-card">
      <p className="idl">Reminders</p>
      <label className="field-label">Days of warning before a date<input type="number" min={1} max={14} defaultValue={data.settings.remindLeadDays} onBlur={async (e) => { const value = Math.min(Math.max(Number(e.target.value) || 3, 1), 14); try { await mutate(`/api/households/${householdId}/tenancy/settings`, "PATCH", { remindLeadDays: value }); onToast("Saved."); } catch { onToast("Could not save"); } }} /></label>
      <label className="field-label">Days before an issue counts as “gone quiet”<input type="number" min={3} max={90} defaultValue={data.settings.staleDays} onBlur={async (e) => { const value = Math.min(Math.max(Number(e.target.value) || 14, 3), 90); try { await mutate(`/api/households/${householdId}/tenancy/settings`, "PATCH", { staleDays: value }); onToast("Saved."); } catch { onToast("Could not save"); } }} /></label>
    </div>
    <div className="wide-card">
      <p className="idl">Move-out packet</p>
      <p className="ledger-note" style={{ marginTop: 6 }}>Everything on file — issues, notices, letters, the photo log, the dates — as one formal document. It prints stern on purpose: it&rsquo;s for them, not us.</p>
      <div className="ledger-btnrow"><a className="ledger-btn solid" href={packetBase} target="_blank" rel="noreferrer" style={{ textDecoration: "none", textAlign: "center" }}>Open the packet</a><a className="ledger-btn ghost" href={`${packetBase}?s=cover&s=issues`} target="_blank" rel="noreferrer" style={{ textDecoration: "none", textAlign: "center" }}>Issues only</a></div>
      <p className="ledger-note">Use your browser&rsquo;s Print → Save as PDF.</p>
    </div>
    {editing && <LeaseModal householdId={householdId} data={data} currency={currency} mutate={mutate} close={() => setEditing(false)} done={() => { setEditing(false); onToast("Saved."); void reload(); }} />}
    {contactModal && <ContactModal householdId={householdId} contact={contactModal === "new" ? null : contactModal} mutate={mutate} close={() => setContactModal(null)} done={() => { setContactModal(null); void reload(); }} onToast={onToast} />}
  </div>;
}

function Row({ k, v }: { k: string; v: string }) { return <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "8px 2px", borderTop: "1.5px dashed var(--track, #E4E9DB)", fontSize: 13 }}><span style={{ color: "var(--muted, #7C8272)", fontWeight: 600, flex: "none" }}>{k}</span><span style={{ fontWeight: 700, textAlign: "right", overflowWrap: "anywhere" }}>{v}</span></div>; }

function LeaseModal({ householdId, data, currency, mutate, close, done }: { householdId: string; data: TenancyData; currency: string; mutate: MutateFn; close: () => void; done: () => void }) {
  const lease = data.currentLease;
  const [address, setAddress] = useState(data.tenancy.address); const [unit, setUnit] = useState(data.tenancy.unit); const [deposit, setDeposit] = useState(data.tenancy.depositCents ? (data.tenancy.depositCents / 100).toFixed(2) : "");
  const [startOn, setStartOn] = useState(lease?.startOn ?? ""); const [endOn, setEndOn] = useState(lease?.endOn ?? ""); const [rent, setRent] = useState(lease ? (lease.rentCents / 100).toFixed(2) : ""); const [dueDay, setDueDay] = useState(String(lease?.dueDay ?? 1)); const [newTerm, setNewTerm] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}><section className="modal" role="dialog" aria-modal="true"><div className="modal-header"><div><h2>Lease &amp; address</h2><p>Renewals keep the old term on file.</p></div><button className="icon-button" onClick={close}>✕</button></div><div className="modal-body">
    {error && <div className="error-banner">{error}</div>}
    <label className="field-label">Address<input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} /></label>
    <label className="field-label">Unit<input value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={50} /></label>
    <label className="field-label">Security deposit ({currency})<input inputMode="decimal" value={deposit} onChange={(e) => setDeposit(e.target.value)} placeholder="0.00" /></label>
    <label className="field-label">Lease starts<input type="date" value={startOn} onChange={(e) => setStartOn(e.target.value)} /></label>
    <label className="field-label">Lease ends<input type="date" value={endOn} onChange={(e) => setEndOn(e.target.value)} /></label>
    <label className="field-label">Rent / month ({currency})<input inputMode="decimal" value={rent} onChange={(e) => setRent(e.target.value)} placeholder="0.00" /></label>
    <label className="field-label">Due day<input type="number" min={1} max={28} value={dueDay} onChange={(e) => setDueDay(e.target.value)} /></label>
    {lease && <label className="field-label">Is this a renewal?<select value={newTerm ? "yes" : "no"} onChange={(e) => setNewTerm(e.target.value === "yes")}><option value="no">No — correcting the current term</option><option value="yes">Yes — we renewed (keeps history)</option></select></label>}
    <button className="primary-button" style={{ width: "100%" }} disabled={busy} onClick={async () => {
      setBusy(true); setError("");
      try {
        const depositCents = Math.round(Number(deposit || "0") * 100);
        const rentCents = Math.round(Number(rent || "0") * 100);
        const body: Record<string, unknown> = { address: address.trim(), unit: unit.trim(), depositCents: Number.isFinite(depositCents) && depositCents >= 0 ? depositCents : 0 };
        if (startOn && endOn && rentCents > 0) body.lease = { startOn, endOn, rentCents, dueDay: Math.min(Math.max(Number(dueDay) || 1, 1), 28), newTerm };
        await mutate(`/api/households/${householdId}/tenancy`, "PATCH", body);
        done();
      } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save"); setBusy(false); }
    }}>Save</button>
  </div></section></div>;
}

function ContactModal({ householdId, contact, mutate, close, done, onToast }: { householdId: string; contact: Contact | null; mutate: MutateFn; close: () => void; done: () => void; onToast: (message: string) => void }) {
  const [name, setName] = useState(contact?.name ?? ""); const [role, setRole] = useState(contact?.role ?? ""); const [org, setOrg] = useState(contact?.org ?? ""); const [email, setEmail] = useState(contact?.email ?? ""); const [notes, setNotes] = useState(contact?.notes ?? "");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}><section className="modal" role="dialog" aria-modal="true"><div className="modal-header"><div><h2>{contact ? "Edit contact" : "Add a contact"}</h2><p>Usually the landlord or property manager.</p></div><button className="icon-button" onClick={close}>✕</button></div><div className="modal-body">
    {error && <div className="error-banner">{error}</div>}
    <label className="field-label">Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></label>
    <label className="field-label">Role<input value={role} onChange={(e) => setRole(e.target.value)} maxLength={120} placeholder="Landlord" /></label>
    <label className="field-label">Company<input value={org} onChange={(e) => setOrg(e.target.value)} maxLength={120} /></label>
    <label className="field-label">Email<input value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} /></label>
    <label className="field-label">Notes<textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={1000} /></label>
    <div className="ledger-btnrow">
      <button className="ledger-btn solid" disabled={busy || !name.trim()} onClick={async () => { setBusy(true); try { if (contact) await mutate(`/api/households/${householdId}/contacts/${contact.id}`, "PATCH", { name: name.trim(), role: role.trim(), org: org.trim(), email: email.trim(), notes: notes.trim() }); else await mutate(`/api/households/${householdId}/contacts`, "POST", { name: name.trim(), role: role.trim(), org: org.trim(), email: email.trim(), notes: notes.trim() }); done(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save"); setBusy(false); } }}>Save</button>
      {contact && <button className="ledger-btn ghost danger" onClick={async () => { if (!confirm(`Remove ${contact.name}?`)) return; try { await mutate(`/api/households/${householdId}/contacts/${contact.id}`, "DELETE"); done(); } catch (cause) { onToast(cause instanceof Error ? cause.message : "Could not remove"); } }}>Remove</button>}
    </div>
  </div></section></div>;
}

// ---------- Home pods (data hook used by the Home screen in household-app) ----------

export function useHomePods(householdId: string) {
  const [pods, setPods] = useState<{ openIssues: number; nextDeadline: Occurrence | null; lease: Lease | null; leaseProgress: CalendarData["leaseProgress"] } | null>(null);
  useEffect(() => {
    if (!householdId) return;
    let cancelled = false;
    const load = async () => {
      try {
        const [issuesResponse, calendarResponse, tenancyResponse] = await Promise.all([
          fetch(`/api/households/${householdId}/issues`, { cache: "no-store" }),
          fetch(`/api/households/${householdId}/calendar`, { cache: "no-store" }),
          fetch(`/api/households/${householdId}/tenancy`, { cache: "no-store" }),
        ]);
        const issues = issuesResponse.ok ? await issuesResponse.json() : { counts: { open: 0 } };
        const calendar = calendarResponse.ok ? await calendarResponse.json() : { nextDeadline: null, leaseProgress: null };
        const tenancy = tenancyResponse.ok ? await tenancyResponse.json() : { currentLease: null };
        if (!cancelled) setPods({ openIssues: issues.counts?.open ?? 0, nextDeadline: calendar.nextDeadline ?? null, lease: tenancy.currentLease ?? null, leaseProgress: calendar.leaseProgress ?? null });
      } catch { /* pods stay hidden */ }
    };
    void load();
    const timer = setInterval(load, 60_000);
    const onLive = () => void load();
    window.addEventListener(LIVE_EVENT, onLive);
    return () => { cancelled = true; clearInterval(timer); window.removeEventListener(LIVE_EVENT, onLive); };
  }, [householdId]);
  return pods;
}

export { fmtDate as fmtDateShort, todayIso as todayIsoLocal };
