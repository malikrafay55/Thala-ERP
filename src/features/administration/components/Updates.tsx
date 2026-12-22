import { useEffect, useState } from "react";
import { Button } from "../../../shared/ui/button";
import { Checkbox } from "../../../shared/ui/checkbox";
import { Label } from "../../../shared/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../shared/ui/dialog";
import { formatDate } from "../../../shared/format";
import { Note, Section } from "./bits";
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
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="sm:max-w-lg" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>Thalas {update.version} is ready to install</DialogTitle>
          <DialogDescription>
            You are using version {update.current}.
            {update.published &&
              ` This version was published on ${formatDate(update.published)}.`}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <h3 className="text-sm font-semibold">What changes</h3>
          <div className="max-h-64 overflow-auto rounded-md border p-3 text-sm whitespace-pre-wrap">
            {update.notes?.trim() ||
              "No release notes were published for this version."}
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          Before installing, Thalas saves a verified backup on this computer.
          The installer then closes Thalas, replaces the program files and opens
          it again. Your records stay where they are. Keep the computer on until
          Thalas reopens.
        </p>
        {busy && (
          <Note>
            Downloading and checking the update, then saving the backup. This
            can take a few minutes.
          </Note>
        )}
        {message && <Note tone="danger">{message}</Note>}
        <DialogFooter>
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
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Software updates section on Settings > Backups and licence (Super Admin only). */
export function Updates() {
  const state = useUpdates(),
    [startup, setStartup] = useState(checkAtStartup),
    [open, setOpen] = useState(false);
  if (!desktop())
    return (
      <Section
        title="Software updates"
        id="updates-title"
        description="Updates are available in the installed desktop app."
      />
    );
  const result = state.phase === "done" ? state.result : undefined;
  return (
    <Section
      title="Software updates"
      id="updates-title"
      description={
        window.__CLINIC__?.review
          ? "Thalas Review only. Updates keep your test records on this computer."
          : result
            ? "Installed version " + result.current + "."
            : undefined
      }
    >
      {state.phase === "checking" && <Note>Checking for updates…</Note>}
      {state.phase === "offline" && (
        <Note>
          You appear to be offline. Updates can be checked once this computer is
          connected to the internet.
        </Note>
      )}
      {state.phase === "failed" && <Note tone="danger">{state.message}</Note>}
      {result?.status === "current" && (
        <Note tone="ok">Thalas is up to date.</Note>
      )}
      {result?.status === "disabled" && (
        <Note>This edition does not install updates from inside the app.</Note>
      )}
      {result?.status === "available" && (
        <Note tone="warn">Version {result.version} is available.</Note>
      )}
      <div className="flex flex-wrap items-center gap-2">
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
      <div className="flex items-center gap-2">
        <Checkbox
          id="update-startup"
          checked={startup}
          onCheckedChange={(v) => {
            setCheckAtStartup(v === true);
            setStartup(v === true);
          }}
        />
        <Label htmlFor="update-startup">
          Check for updates after signing in, when the computer is online
        </Label>
      </div>
      {open && result?.status === "available" && (
        <Review update={result} close={() => setOpen(false)} />
      )}
    </Section>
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
      className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-2 text-sm"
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
