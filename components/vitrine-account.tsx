"use client";

import { useState, type FormEvent } from "react";
import { maximumPasswordLength, minimumPasswordLength } from "../lib/vitrine-auth-input";
import { submitJson } from "./vitrine-forms";

export type WorkspaceAccount = { admin: boolean };
type Mode = "login" | "register" | "activate";

export function AccountForm({ mode, returnTo, adminEntry = false }: { mode: Mode; returnTo?: string; adminEntry?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const choosing = mode !== "login";
  const label = { login: "Sign in", register: "Create account", activate: "Save password" }[mode];
  const alternate = new URLSearchParams();
  if (mode === "login") alternate.set("mode", "register");
  if (returnTo) alternate.set("return_to", returnTo);
  const alternateUrl = alternate.size ? "/login?" + alternate : "/login";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    if (choosing && form.get("confirm") !== password) {
      setError("The two passwords don’t match.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const result = await submitJson<{ next: string }>("/api/auth", {
        action: mode, email: form.get("email"), password, returnTo, setupCode: form.get("setupCode"),
      });
      window.location.assign(result.next);
    } catch (problem) {
      setError((problem as Error).message);
      setBusy(false);
    }
  }

  return <form method="post" action="/api/auth" onSubmit={submit} className="account-form">
    <label>Email<input name="email" type="email" autoComplete="username" maxLength={254} required/></label>
    {mode === "activate" && <label>Admin setup code<input name="setupCode" type="password" autoComplete="off" maxLength={100} required/></label>}
    <label>Password<input name="password" type="password" autoComplete={choosing ? "new-password" : "current-password"} minLength={choosing ? minimumPasswordLength : undefined} maxLength={maximumPasswordLength} aria-describedby={choosing ? "password-guide" : undefined} required/></label>
    {choosing && <><p id="password-guide" className="form-help">Use at least {minimumPasswordLength} characters.</p><label>Confirm password<input name="confirm" type="password" autoComplete="new-password" minLength={minimumPasswordLength} maxLength={maximumPasswordLength} required/></label></>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <button className="button button-primary" disabled={busy}>{busy ? "Working…" : label}</button>
    {mode !== "activate" && !adminEntry && <p className="account-alternate">{mode === "login" ? "New to Vitrine?" : "Already have an account?"} <a href={alternateUrl}>{mode === "login" ? "Create an account" : "Sign in"}</a></p>}
  </form>;
}

export function WorkspaceAccountLinks({ admin }: WorkspaceAccount) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <div className="account-links">
    {admin && <a className="workspace-signout" href="/admin">Admin</a>}
    <button className="text-button workspace-signout" type="button" disabled={busy} onClick={async () => {
      setBusy(true);
      setError("");
      try {
        await submitJson("/api/auth", { action: "logout" });
        window.location.assign("/");
      } catch (problem) {
        setError((problem as Error).message);
        setBusy(false);
      }
    }}>Sign out</button>
    {error && <span className="form-error" role="alert">{error}</span>}
  </div>;
}
