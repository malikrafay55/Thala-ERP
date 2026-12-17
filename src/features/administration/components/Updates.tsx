import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../../shared/ui/button";
import {
  checkAtStartup,
  checkForUpdate,
  desktop,
  hasUnsavedWork,
  installUpdate,
  setCheckAtStartup,
  useUpdates,
  type UpdateCheck,
} from "../updates";

type Available = Extract<UpdateCheck, { status: "available" }>;

const SIX_HOURS = 6 * 60 * 60 * 1000;

function day(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString(undefined, {
        day: "numeric",
        month: "long",
        year: "numeric",
      });
}

/** Review dialog. Nothing is downloaded or installed until the administrator confirms. */
function Review({ update, close }: { update: Available; close: () => void }) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function install() {
    setMessage("");
    if (hasUnsavedWork()) {
      setMessage(
        "A form on screen has unsaved changes. Save or cancel it first, then install the update.",
      );
      return;
    }
    setBusy(true);
    try {
      await installUpdate(update.version);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return createPortal(
    <div className="overlay">
      <section
        className="panel dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-title"
      >
        <h2 id="update-title">Thalas {update.version} is ready to install</h2>
        <p>
          You are using version {update.current}.
          {update.published &&
            ` This version was published on ${day(update.published)}.`}
        </p>
        <h3 className="mt-4 font-semibold">What changes</h3>
        <div className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 p-3 text-sm">
          {update.notes?.trim() ||
            "No release notes were published for this version."}
        </div>
        <p className="mt-4 text-sm">
          Before installing, Thalas saves a verified backup on this computer.
          The installer then closes Thalas, replaces the program files and opens
          it again. Your records stay where they are. Keep the computer on until
          Thalas reopens.
        </p>
        {busy && (
          <p role="status" className="mt-3">
            Downloading and checking the update, then saving the backup. This
            can take a few minutes.
          </p>
        )}
        {message && (
          <p role="alert" className="mt-3">
            {message}
          </p>
        )}
        <footer>
          <Button
            type="button"
            variant="outline"
            onClick={close}
            disabled={busy}
          >
            Later
          </Button>
          <Button type="button" onClick={() => void install()} disabled={busy}>
            {busy ? "Installing…" : "Install and restart"}
          </Button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}

/** Settings panel under Administration, Backups & license. */
export function Updates() {
  const state = useUpdates(),
    [startup, setStartup] = useState(checkAtStartup),
    [open, setOpen] = useState(false);
  if (!desktop())
    return (
      <section className="panel mt-5 p-5">
        <h2>Software updates</h2>
        <p>Updates are available in the installed desktop app.</p>
      </section>
    );
  const result = state.phase === "done" ? state.result : undefined;
  return (
    <section className="panel mt-5 p-5">
      <h2>Software updates</h2>
      {window.__CLINIC__?.review && (
        <p>Thalas Review only. Updates keep your test records on this computer.</p>
      )}
      {result && <p>Installed version {result.current}.</p>}
      {state.phase === "checking" && <p role="status">Checking for updates…</p>}
      {state.phase === "offline" && (
        <p role="status">
          You appear to be offline. Updates can be checked once this computer is
          connected to the internet.
        </p>
      )}
      {state.phase === "failed" && <p role="alert">{state.message}</p>}
      {result?.status === "current" && (
        <p role="status">Thalas is up to date.</p>
      )}
      {result?.status === "disabled" && (
        <p>This edition does not install updates from inside the app.</p>
      )}
      {result?.status === "available" && (
        <p role="status">Version {result.version} is available.</p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={state.phase === "checking"}
          onClick={() => void checkForUpdate()}
        >
          Check for updates
        </Button>
        {result?.status === "available" && (
          <Button type="button" onClick={() => setOpen(true)}>
            Review update
          </Button>
        )}
      </div>
      <label className="mt-4 flex items-center gap-2">
        <input
          type="checkbox"
          checked={startup}
          onChange={(e) => {
            setCheckAtStartup(e.target.checked);
            setStartup(e.target.checked);
          }}
        />
        Check for updates after signing in, when the computer is online
      </label>
      {open && result?.status === "available" && (
        <Review update={result} close={() => setOpen(false)} />
      )}
    </section>
  );
}

/**
 * Quiet background check for super administrators: once shortly after
 * sign-in and every six hours while online. Shows a single line only when a
 * newer version exists; it never installs anything by itself.
 */
export function UpdateNotice() {
  const state = useUpdates(),
    [dismissed, setDismissed] = useState(""),
    [open, setOpen] = useState(false);
  useEffect(() => {
    if (!desktop() || !checkAtStartup()) return;
    const quiet = () => {
      if (checkAtStartup()) void checkForUpdate(true);
    };
    const first = setTimeout(quiet, 5000);
    const timer = setInterval(quiet, SIX_HOURS);
    window.addEventListener("online", quiet);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener("online", quiet);
    };
  }, []);
  if (state.phase !== "done" || state.result.status !== "available")
    return null;
  const update = state.result;
  if (dismissed === update.version) return null;
  return (
    <div
      className="panel mb-3 flex flex-wrap items-center gap-3 p-3"
      role="status"
    >
      <span>Thalas {update.version} is available.</span>
      <Button type="button" variant="ghost" onClick={() => setOpen(true)}>
        Review update
      </Button>
      <Button
        type="button"
        variant="ghost"
        onClick={() => setDismissed(update.version)}
      >
        Not now
      </Button>
      {open && <Review update={update} close={() => setOpen(false)} />}
    </div>
  );
}
