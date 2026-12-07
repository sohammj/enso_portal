"use client";
import { useState } from "react";
import Brand from "../brand";
export default function Login() {
  const [step, setStep] = useState("login"),
    [factorId, setFactorId] = useState(""),
    [qr, setQr] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <main className="gate">
      <Brand />
      <div className="eyebrow" style={{ marginTop: 40 }}>
        Private therapist workspace
      </div>
      <h1>
        {step === "login"
          ? "A space for your practice."
          : step === "enroll"
            ? "Set up your authenticator"
            : "Verify your sign-in"}
      </h1>
      <p>
        No public registration. Use the therapist account provisioned by the
        account owner.
      </p>
      {step === "enroll" && qr && (
        <img
          src={qr.startsWith("data:image/svg+xml") ? qr : undefined}
          width="200"
          height="200"
          alt="Authenticator enrollment QR code"
        />
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            const values = Object.fromEntries(new FormData(e.currentTarget));
            const res = await fetch("/api/auth", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(
                step === "login"
                  ? { action: "login", ...values }
                  : { action: "verify", factorId, ...values },
              ),
            });
            const body = await res.json();
            if (!res.ok)
              throw Error(
                "Sign-in could not be completed. Check your details or try again later.",
              );
            if (body.ok) {
              location.href = "/workspace";
              return;
            }
            setStep(body.step);
            setFactorId(body.factorId);
            setQr(body.qr || "");
          } catch (e) {
            setError(e instanceof Error ? e.message : "Sign-in failed");
          } finally {
            setBusy(false);
          }
        }}
        style={{ display: "grid", gap: 18 }}
      >
        {step === "login" ? (
          <>
            <label className="field">
              Email
              <input
                type="email"
                name="email"
                autoComplete="username"
                required
                maxLength={254}
              />
            </label>
            <label className="field">
              Password
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                required
                maxLength={256}
              />
            </label>
          </>
        ) : (
          <label className="field">
            Six-digit authenticator code
            <input
              name="code"
              required
              inputMode="numeric"
              pattern="[0-9]{6}"
              autoComplete="one-time-code"
              maxLength={6}
            />
          </label>
        )}
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        <button className="btn" disabled={busy}>
          {busy
            ? "Verifying…"
            : step === "login"
              ? "Continue securely"
              : "Verify authenticator"}
        </button>
      </form>
      <p className="subtle" style={{ marginTop: 25 }}>
        Production remains unavailable until all required server settings are
        configured. The local demo has no connection to this account.
      </p>
    </main>
  );
}
