import { useEffect, useState } from "react";
import { ArrowRight, ShieldCheck, LockKeyhole, UserRound } from "lucide-react";
import { Brand } from "../components/Brand";
import { Button } from "../../../shared/ui/button";
import { login, setupNeeded } from "../api";
import type { Session } from "../types";
export function Login({
  onLogin,
}: {
  onLogin: (s: Session, created: boolean) => void;
}) {
  const [setup, setSetup] = useState<boolean>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    setupNeeded()
      .then((r) => setSetup(r.data))
      .catch((e) => setError(e.message));
  }, []);
  return (
    <main className="welcome">
      <aside>
        <Brand />
        <div className="story">
          <h1>
            Care that stays
            <br />
            connected.
          </h1>
          <p>
            One place for patient support, blood coordination and daily NGO
            operations.
          </p>
        </div>
        <div className="art" aria-hidden>
          <svg viewBox="0 0 600 310">
            <g fill="none" stroke="#94d2c4" strokeWidth="1.2">
              {Array.from({ length: 20 }, (_, i) => (
                <path
                  key={i}
                  d={`M-20 ${100 + i * 9} C180 ${400 - i * 12} 330 ${-140 + i * 16} 640 ${100 + i * 9}`}
                />
              ))}
            </g>
            <circle cx="445" cy="89" r="44" fill="#f18469" />
            <path fill="#1d6862" d="M0 279Q330 160 640 255V340H0Z" />
          </svg>
        </div>
        <span className="offline">
          <ShieldCheck size={18} /> Offline desktop edition
        </span>
      </aside>
      <section>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            setBusy(true);
            setError("");
            try {
              onLogin(
                await login(
                  {
                    username: String(f.get("username")),
                    password: String(f.get("password")),
                  },
                  !!setup,
                ),
                !!setup,
              );
            } catch (err) {
              setError((err as Error).message);
              setupNeeded()
                .then((r) => setSetup(r.data))
                .catch(() => {});
            } finally {
              setBusy(false);
            }
          }}
        >
          <h2>
            {window.__CLINIC__?.review
              ? "Thalas Review"
              : setup
                ? "Set up Thalas"
                : "Welcome back"}
          </h2>
          {window.__CLINIC__?.review && (
            <p>
              Synthetic data only. This test workspace has separate accounts and
              records.
            </p>
          )}
          <p>
            {setup
              ? "Create the first Super Admin account on this computer."
              : "Sign in to your local workspace."}
          </p>
          <label>
            Username
            <div className="field">
              <UserRound />
              <input
                name="username"
                autoComplete="username"
                required
                minLength={3}
                pattern="[a-zA-Z0-9._\-]+"
                placeholder="Enter username"
              />
            </div>
          </label>
          <label>
            Password
            <div className="field">
              <LockKeyhole />
              <input
                name="password"
                type="password"
                required
                minLength={setup ? 12 : 1}
                maxLength={128}
                autoComplete={setup ? "new-password" : "current-password"}
                placeholder={
                  setup ? "At least 12 characters" : "Enter password"
                }
              />
            </div>
          </label>
          {error && <p role="alert">{error}</p>}
          <Button
            disabled={busy || setup === undefined}
            className="w-full mt-6 h-12"
          >
            {busy ? "Please wait…" : setup ? "Create account" : "Sign in"}{" "}
            <ArrowRight size={17} />
          </Button>
        </form>
      </section>
    </main>
  );
}
