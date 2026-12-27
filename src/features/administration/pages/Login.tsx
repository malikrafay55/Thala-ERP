import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { Brand } from "../components/Brand";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { Label } from "../../../shared/ui/label";
import { PasswordInput } from "../../../shared/ui/PasswordInput";
import { ApiError } from "../../../shared/api/client";
import { cn } from "../../../shared/ui/utils";
import { login, recover, setupNeeded } from "../api";
import type { Session } from "../types";

/** The recovery key as the server reads it: 64 hexadecimal characters, any case, spaces or dashes. */
export function recoveryKey(typed: string) {
  const key = typed.replace(/[\s-]+/g, "").toLowerCase();
  return /^[0-9a-f]{64}$/.test(key) ? key : undefined;
}

/** Plain words for a failed password recovery. */
function recoverError(e: unknown) {
  const code = e instanceof ApiError ? e.code : undefined;
  if (code === "UNAUTHENTICATED")
    return "The username or the recovery key is not right. Only a Super Admin can use the recovery key. Check the key against the printed recovery sheet.";
  if (code === "NOT_CONFIGURED")
    return "Backups were never set up on this computer, so there is no recovery key yet. Ask another Super Admin to set a new password for you.";
  if (code === "INVALID_INPUT")
    return "The new password must be 12 to 128 characters.";
  return (e as Error).message;
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && (
        <p className="text-caption text-muted-foreground" id={id + "-hint"}>
          {hint}
        </p>
      )}
    </div>
  );
}

type View = "sign-in" | "recover";

export function Login({
  onLogin,
}: {
  onLogin: (s: Session, created: boolean) => void;
}) {
  const [setup, setSetup] = useState<boolean>(),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [view, setView] = useState<View>("sign-in"),
    [username, setUsername] = useState("");
  const review = !!window.__CLINIC__?.review;
  const edition = review ? "Thalas Review" : "Thalas";
  useEffect(() => {
    setupNeeded()
      .then((r) => setSetup(r.data))
      .catch((e) => setError(e.message));
  }, []);
  const open = (next: View) => {
    setError("");
    setNotice("");
    setView(next);
  };

  // Distinct keys: the two forms never share elements, so the button that switches views
  // is never turned into the other form's submit button in the middle of its click.
  const signIn = (
    <form
      key="sign-in"
      className="grid gap-5"
      aria-labelledby="login-title"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true);
        setError("");
        setNotice("");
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
      <Field id="login-username" label="Username">
        <Input
          id="login-username"
          name="username"
          autoComplete="username"
          required
          minLength={3}
          pattern="[a-zA-Z0-9._\-]+"
          placeholder="Enter username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="h-11"
        />
      </Field>
      <Field
        id="login-password"
        label="Password"
        hint={setup ? "At least 12 characters." : undefined}
      >
        <PasswordInput
          id="login-password"
          name="password"
          required
          minLength={setup ? 12 : 1}
          maxLength={128}
          autoComplete={setup ? "new-password" : "current-password"}
          placeholder={setup ? "At least 12 characters" : "Enter password"}
          aria-describedby={setup ? "login-password-hint" : undefined}
          inputClassName="h-11"
        />
      </Field>
      {notice && (
        <p
          role="status"
          className="rounded-md border border-info-border bg-info-surface px-3 py-2 text-sm text-info"
        >
          {notice}
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-md border border-danger-border bg-danger-surface px-3 py-2 text-sm text-danger"
        >
          {error}
        </p>
      )}
      <Button
        disabled={busy || setup === undefined}
        className="mt-1 h-11 w-full"
      >
        {busy ? "Please wait…" : setup ? "Create account" : "Sign in"}
        <ArrowRight className="size-4" aria-hidden />
      </Button>
      {setup === false && (
        <Button
          type="button"
          variant="link"
          className="h-auto justify-self-start p-0"
          onClick={() => open("recover")}
        >
          Forgot password?
        </Button>
      )}
    </form>
  );

  const recoverForm = (
    <form
      key="recover"
      className="grid gap-4"
      aria-labelledby="login-title"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const name = String(f.get("username")).trim();
        const key = recoveryKey(String(f.get("recovery_key")));
        const next = String(f.get("new_password"));
        setError("");
        if (!key) {
          setError(
            "The recovery key is 64 letters and numbers (0 to 9 and a to f). Spaces and dashes are fine. Check it against the printed recovery sheet.",
          );
          return;
        }
        if (next !== String(f.get("again"))) {
          setError("The two new passwords are different. Type them again.");
          return;
        }
        setBusy(true);
        try {
          await recover({
            username: name,
            recovery_key: key,
            new_password: next,
          });
          form.reset();
          setUsername(name);
          setView("sign-in");
          setNotice(
            "Password changed. Sign in with the new password. Every other place this account was signed in has been signed out.",
          );
        } catch (err) {
          setError(recoverError(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field id="recover-username" label="Username">
        <Input
          id="recover-username"
          name="username"
          autoComplete="username"
          required
          minLength={3}
          defaultValue={username}
          className="h-11"
        />
      </Field>
      <Field
        id="recover-key"
        label="Recovery key"
        hint="From the printed recovery sheet. Type it with or without spaces."
      >
        <Input
          id="recover-key"
          name="recovery_key"
          required
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-describedby="recover-key-hint"
          className="h-11 font-mono"
        />
      </Field>
      <Field
        id="recover-new"
        label="New password"
        hint="At least 12 characters."
      >
        <PasswordInput
          id="recover-new"
          name="new_password"
          required
          minLength={12}
          maxLength={128}
          autoComplete="new-password"
          aria-describedby="recover-new-hint"
          inputClassName="h-11"
        />
      </Field>
      <Field id="recover-again" label="New password again">
        <PasswordInput
          id="recover-again"
          name="again"
          required
          minLength={12}
          maxLength={128}
          autoComplete="new-password"
          inputClassName="h-11"
        />
      </Field>
      {error && (
        <p
          role="alert"
          className="rounded-md border border-danger-border bg-danger-surface px-3 py-2 text-sm text-danger"
        >
          {error}
        </p>
      )}
      {/* Side by side so the whole card fits a 768 px high window. */}
      <div className="mt-1 grid grid-cols-2 gap-3">
        <Button disabled={busy} className="h-11 w-full">
          {busy ? "Please wait…" : "Set new password"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11 w-full"
          onClick={() => open("sign-in")}
        >
          Back to sign in
        </Button>
      </div>
    </form>
  );

  const heading =
    view === "recover"
      ? "Reset a forgotten password"
      : setup
        ? "Set up " + edition
        : "Sign in to " + edition;
  const lead =
    view === "recover"
      ? "For a Super Admin who forgot their password. You need the recovery key printed from Settings, Backups and licence."
      : setup
        ? "Create the first Super Admin account on this computer."
        : "Use your own username and password for this computer.";

  return (
    <main className="flex min-h-dvh flex-col items-center bg-background px-6 py-6 text-foreground">
      <div
        className={cn(
          "my-auto grid w-full gap-5",
          view === "recover" ? "max-w-md" : "max-w-sm",
        )}
      >
        <div className="flex justify-center">
          <Brand />
        </div>
        <div className="rounded-lg border bg-card p-6 text-card-foreground shadow-sm sm:p-8">
          <p className="text-sm font-medium text-muted-foreground" data-edition>
            {review ? (
              <>
                <span className="text-info">Thalas Review</span>, synthetic test
                data only
              </>
            ) : (
              "Thalas, live clinic records"
            )}
          </p>
          <h1
            id="login-title"
            className="mt-2 text-display leading-tight font-semibold"
          >
            {heading}
          </h1>
          <p className="mt-2 mb-6 text-body text-muted-foreground">{lead}</p>
          {view === "recover" ? recoverForm : signIn}
        </div>
      </div>
    </main>
  );
}
