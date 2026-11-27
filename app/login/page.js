"use client";
import { useState } from "react";

export default function LoginPage() {
  const [mode, setMode] = useState("signin"); // "signin" | "signup" (first account only)
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const switchMode = (m) => { setMode(m); setError(null); };

  const signIn = async (who, pw) => {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ login: who, password: pw }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setError(body.error || "Something went wrong."); return false; }
    // Full page load so every page sees the new session cookie.
    window.location.assign("/");
    return true;
  };

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    if (mode === "signup") {
      if (password !== confirm) { setError("Passwords don't match."); setBusy(false); return; }
      const res = await fetch("/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: login, password, displayName }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) { setError(body.error || "Something went wrong."); setBusy(false); return; }
    }
    const ok = await signIn(login, password);
    if (!ok) setBusy(false);
  };

  return (
    <div className="cc-body" style={{ maxWidth: 400, paddingTop: 80 }}>
      <h1 className="cc-title">The Cover Club</h1>
      <p className="cc-sub">
        {mode === "signin"
          ? "Sign in with the login name and password your commissioner gave you."
          : "Create the first account for a brand-new league. You'll be its commissioner."}
      </p>
      <form onSubmit={submit}>
        <div className="cc-field">
          <label>Login name</label>
          <input required autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
            value={login} onChange={(e) => setLogin(e.target.value)} placeholder="e.g. diane" />
        </div>
        {mode === "signup" && (
          <div className="cc-field">
            <label>Display name (shown to the league)</label>
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Optional" />
          </div>
        )}
        <div className="cc-field">
          <label>Password</label>
          <input type="password" required minLength={mode === "signup" ? 6 : undefined}
            autoComplete={mode === "signup" ? "new-password" : "current-password"}
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {mode === "signup" && (
          <div className="cc-field">
            <label>Confirm password</label>
            <input type="password" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            <div className="cc-hiddennote" style={{ marginTop: 6 }}>At least 6 characters.</div>
          </div>
        )}
        {error && <div className="cc-warning">{error}</div>}
        <button className="cc-savebtn" type="submit" disabled={busy}>
          {busy ? "One moment…" : mode === "signin" ? "Sign in" : "Create account"}
        </button>
      </form>

      <p className="cc-hiddennote" style={{ marginTop: 20 }}>
        {mode === "signin" ? (
          <>
            Forgot your password? Ask the commissioner to reset it.
            <br />
            <button type="button" className="cc-namelink" onClick={() => switchMode("signup")}>Starting a brand-new league?</button>
          </>
        ) : (
          <button type="button" className="cc-namelink" onClick={() => switchMode("signin")}>Back to sign in</button>
        )}
      </p>
    </div>
  );
}
