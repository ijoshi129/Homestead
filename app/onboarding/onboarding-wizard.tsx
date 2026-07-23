"use client";

import { useEffect, useState } from "react";
import { BrandMark } from "../brand-mark";
import { isThemeId } from "@/lib/themes";
import { PasswordInput } from "@/app/password-input";

const STEP_NAMES = ["Your account", "The household", "Housemates", "Done"];
const CURRENCIES = [["USD", "US Dollar"], ["EUR", "Euro"], ["GBP", "Pound"], ["CAD", "Canadian Dollar"], ["AUD", "Australian Dollar"]];
const ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Europe/London", "Europe/Berlin", "Australia/Sydney", "UTC"];

type Mate = { name: string; email: string; password: string };

function initial(name: string) { return (name.trim()[0] || "?").toUpperCase(); }

export function OnboardingWizard() {
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [bootstrapped, setBootstrapped] = useState(false);
  const [csrf, setCsrf] = useState("");

  const [setupToken, setSetupToken] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");

  const [householdName, setHouseholdName] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [timezone, setTimezone] = useState("America/New_York");

  const [m1, setM1] = useState<Mate>({ name: "", email: "", password: "" });
  const [m2, setM2] = useState<Mate>({ name: "", email: "", password: "" });
  const [ids, setIds] = useState<{ m1?: string; m2?: string; household?: string }>({});

  useEffect(() => {
    const saved = localStorage.getItem("homestead-theme");
    document.documentElement.dataset.theme = saved && isThemeId(saved) ? saved : "sage";
  }, []);

  async function api(path: string, body: unknown, withCsrf = false) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(withCsrf ? { "x-csrf-token": csrf } : {}) },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(res.status === 429 ? "Too many attempts — wait a few minutes and try again." : data.error ?? `Something went wrong (${res.status}).`);
    return data;
  }

  async function submitStep1() {
    if (bootstrapped) { setStep(2); return; }
    setBusy(true); setError("");
    try {
      await api("/api/auth/bootstrap", { setupToken, email: adminEmail, displayName: adminName, password: adminPassword });
      const session = await fetch("/api/session", { cache: "no-store" }).then((r) => r.json());
      setCsrf(session.csrfToken);
      setBootstrapped(true);
      setStep(2);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Setup failed"); }
    finally { setBusy(false); }
  }

  function submitStep2() {
    setError("");
    if (householdName.trim().length < 2) { setError("Give your household a name (at least 2 characters)."); return; }
    setStep(3);
  }

  async function submitStep3() {
    setBusy(true); setError("");
    try {
      let m1Id = ids.m1, m2Id = ids.m2, householdId = ids.household;
      if (!m1Id) { const r = await api("/api/admin/users", { email: m1.email, displayName: m1.name, password: m1.password, role: "member" }, true); m1Id = r.user.id; setIds((p) => ({ ...p, m1: m1Id })); }
      if (!m2Id) { const r = await api("/api/admin/users", { email: m2.email, displayName: m2.name, password: m2.password, role: "member" }, true); m2Id = r.user.id; setIds((p) => ({ ...p, m2: m2Id })); }
      if (!householdId) { const r = await api("/api/households", { name: householdName, currency, timezone, memberIds: [m1Id, m2Id] }, true); householdId = r.household.id; setIds((p) => ({ ...p, household: householdId })); }
      setStep(4);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create the household"); }
    finally { setBusy(false); }
  }

  function onContinue() {
    if (step === 1) return void submitStep1();
    if (step === 2) return submitStep2();
    if (step === 3) return void submitStep3();
    location.href = "/admin";
  }

  const canBack = step > 1 && !(step === 2 && bootstrapped) && step !== 4;
  const ctaLabel = busy ? "Please wait…" : step === 1 ? "Continue" : step === 2 ? "Continue" : step === 3 ? "Create household" : "Open the admin console";
  const tz = timezone.replace("_", " ").replace("/", " / ");

  return <main className="onb-shell"><div className="onb-card">
    <div className="onb-head">
      <BrandMark size={42} />
      <span className="onb-brand">Homestead</span>
      <span className="onb-eyebrow">First-run setup</span>
    </div>

    <div className="onb-prog" aria-hidden>
      {[1, 2, 3, 4].map((n) => <span key={n} className={`onb-seg${n < step ? " done" : n === step ? " active" : ""}`}><i /></span>)}
    </div>
    <p className="onb-steplabel"><b>Step {step} of 4</b> · {STEP_NAMES[step - 1]}</p>

    <div className="onb-stage">
      {step === 1 && <section className="onb-step">
        <h2>Let&apos;s set up your place</h2>
        <p className="onb-sub">Start by creating the administrator account. It manages logins and households, and keeps its hands off the money.</p>
        <label className="onb-field"><span>One-time setup token</span>
          <PasswordInput autoComplete="off" value={setupToken} onChange={(e) => setSetupToken(e.target.value)} required />
          <p className="onb-hint">The token set on your server (HOMESTEAD_SETUP_TOKEN).</p>
        </label>
        <label className="onb-field"><span>Your name</span><input autoComplete="name" value={adminName} onChange={(e) => setAdminName(e.target.value)} placeholder="e.g. Jordan" required /></label>
        <div className="onb-row2">
          <label className="onb-field"><span>Email</span><input type="email" autoComplete="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} required /></label>
          <label className="onb-field"><span>Password</span><PasswordInput autoComplete="new-password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} minLength={12} required /></label>
        </div>
        <p className="onb-hint">12+ characters, with an uppercase letter, a lowercase letter, and a number.</p>
      </section>}

      {step === 2 && <section className="onb-step">
        <h2>Name your household</h2>
        <p className="onb-sub">A household is the shared place you split. You can rename it or add more later.</p>
        <label className="onb-field"><span>Household name</span><input value={householdName} onChange={(e) => setHouseholdName(e.target.value)} placeholder="e.g. Maple Street" required /></label>
        <div className="onb-row2">
          <label className="onb-field"><span>Currency</span>
            <select value={currency} onChange={(e) => setCurrency(e.target.value)}>{CURRENCIES.map(([code, label]) => <option key={code} value={code}>{code} — {label}</option>)}</select>
          </label>
          <label className="onb-field"><span>Time zone</span>
            <select value={timezone} onChange={(e) => setTimezone(e.target.value)}>{ZONES.map((z) => <option key={z} value={z}>{z.replace("_", " ").replace("/", " / ")}</option>)}</select>
          </label>
        </div>
        <div className="onb-callout">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 8h.01M11 12h1v4h1" /></svg>
          <p>The time zone drives rent-day and lease reminders, so set it to where the place actually is.</p>
        </div>
      </section>}

      {step === 3 && <section className="onb-step">
        <h2>Add your two housemates</h2>
        <p className="onb-sub">Each person gets their own login with a starter password they can change after signing in.</p>
        {[[m1, setM1, "Housemate 1"], [m2, setM2, "Housemate 2"]].map(([mate, setMate, title], i) => {
          const person = mate as Mate; const set = setMate as (m: Mate) => void;
          return <div className="onb-mate" key={i}>
            <div className="onb-mate-top"><span className="onb-av">{initial(person.name)}</span><b>{title as string}</b></div>
            <div className="onb-row2">
              <label className="onb-field"><span>Name</span><input value={person.name} onChange={(e) => set({ ...person, name: e.target.value })} required /></label>
              <label className="onb-field"><span>Email</span><input type="email" value={person.email} onChange={(e) => set({ ...person, email: e.target.value })} required /></label>
            </div>
            <label className="onb-field onb-last"><span>Starter password</span><PasswordInput autoComplete="off" value={person.password} onChange={(e) => set({ ...person, password: e.target.value })} minLength={12} required /></label>
          </div>;
        })}
        <p className="onb-hint">Passwords need 12+ characters with an uppercase letter, a lowercase letter, and a number.</p>
      </section>}

      {step === 4 && <section className="onb-step">
        <div className="onb-done">
          <span className="onb-check" aria-hidden><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg></span>
          <h2>You&apos;re all set</h2>
          <p className="onb-sub onb-center">{householdName} is ready. Here&apos;s who can get in.</p>
        </div>
        <div className="onb-summary">
          <div className="onb-sum-row"><span className="onb-sum-ico"><BrandMark size={34} /></span><div><b>{householdName}</b><small>Household · {currency} · {tz}</small></div></div>
          {[m1, m2].map((mate, i) => <div className="onb-sum-row" key={i}><span className="onb-av">{initial(mate.name)}</span><div><b>{mate.name}</b><small>{mate.email}</small></div><span className="onb-tail">Password set</span></div>)}
        </div>
        <div className="onb-callout onb-mt">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          <p><b>Next:</b> {m1.name || "Your housemates"} and {m2.name || "the other"} sign in and set the lease dates, then add the first shared bill. Those live on their side of the app.</p>
        </div>
      </section>}
    </div>

    {error && <p className="onb-error" role="alert">{error}</p>}

    <div className="onb-foot">
      {canBack && <button className="onb-ghost" type="button" onClick={() => { setError(""); setStep(step - 1); }} disabled={busy}>‹ Back</button>}
      <button className={`onb-cta${step === 4 ? " full" : ""}`} type="button" onClick={onContinue} disabled={busy}>{ctaLabel}</button>
    </div>
  </div></main>;
}
