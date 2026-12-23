// In-app updates. The desktop shell checks the signed GitHub release feed and
// installs only after a super administrator reviews the release. Everything
// here is a desktop concern: business data still goes through the loopback API.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { bearer } from "../../shared/api/client";

export type UpdateCheck =
  | { status: "disabled"; current: string }
  | { status: "current"; current: string }
  | {
      status: "available";
      current: string;
      version: string;
      notes: string | null;
      published: string | null;
    };

export type UpdateState =
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "offline" }
  | { phase: "failed"; message: string }
  | { phase: "done"; result: UpdateCheck; checkedAt: number };

const messages: Record<string, string> = {
  UPDATE_OFFLINE:
    "Thalas could not reach the update server. Check the internet connection and try again.",
  UPDATE_CHECK_FAILED:
    "The update server did not answer as expected. Try again later.",
  UPDATE_NOT_CONFIGURED: "This build is not set up to receive updates.",
  UPDATE_DISABLED: "This edition does not install updates from inside the app.",
  UPDATE_CHANGED:
    "The available update changed since it was reviewed. Check for updates again.",
  UPDATE_SIGNATURE_INVALID:
    "The downloaded update failed its signature check and was discarded. Nothing was installed.",
  UPDATE_BACKUP_FAILED:
    "The safety backup could not be completed, so the update was not installed. Check the backup folder in Backups & license, then try again.",
  UPDATE_INSTALL_FAILED:
    "The installer could not start. Thalas is still running the current version.",
  UNAUTHENTICATED:
    "Your session has ended. Sign in again to install the update.",
  FORBIDDEN: "Only a super administrator can install updates.",
  RESTARTING: "Thalas is already restarting.",
};

export function updateMessage(code: unknown) {
  return (
    messages[String(code)] ??
    "The update could not be completed. Thalas is still running the current version."
  );
}

/** True only inside the installed desktop app, never in a browser preview. */
export const desktop = () => isTauri();

const STARTUP_KEY = "thalas.updates.check-at-startup";
export const checkAtStartup = () => localStorage.getItem(STARTUP_KEY) !== "off";
export const setCheckAtStartup = (on: boolean) =>
  localStorage.setItem(STARTUP_KEY, on ? "on" : "off");

let state: UpdateState = { phase: "idle" };
const listeners = new Set<() => void>();
function publish(next: UpdateState) {
  state = next;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
/** Shared result of the latest check, used by the notice and the settings panel. */
export const useUpdates = () => useSyncExternalStore(subscribe, () => state);

/**
 * Checks the release feed. A quiet check (startup, background) never reports
 * being offline or a failed check; it only surfaces an available update.
 */
export async function checkForUpdate(quiet = false) {
  if (!desktop() || state.phase === "checking") return;
  if (!navigator.onLine) {
    if (!quiet) publish({ phase: "offline" });
    return;
  }
  const previous = state;
  publish({ phase: "checking" });
  try {
    const result = await invoke<UpdateCheck>("check_for_update", {
      token: bearer(),
    });
    publish({ phase: "done", result, checkedAt: Date.now() });
  } catch (code) {
    if (quiet) publish(previous);
    else if (code === "UPDATE_OFFLINE") publish({ phase: "offline" });
    else publish({ phase: "failed", message: updateMessage(code) });
  }
}

/**
 * Downloads, verifies and installs the reviewed release. The desktop shell
 * takes a verified local backup first and the installer reopens Thalas.
 * Resolves only if installation could not start; rejects with a message.
 */
export async function installUpdate(version: string) {
  try {
    await invoke("install_update", { token: bearer(), version });
  } catch (code) {
    throw Error(updateMessage(code));
  }
}

// Unsaved work detection. A form counts as unsaved once the user has typed or
// chosen something in it, for as long as it is still on screen and still
// holds entered values. Search boxes do not count.
const touched = new Set<HTMLFormElement>();
const ignoredTypes = new Set([
  "hidden",
  "submit",
  "button",
  "reset",
  "search",
  "checkbox",
  "radio",
  "file",
]);
if (typeof document !== "undefined") {
  document.addEventListener(
    "input",
    (e) => {
      const field = e.target as HTMLInputElement | null;
      const form = field?.closest?.("form");
      if (!form || form.getAttribute("role") === "search") return;
      if (field?.type === "search") return;
      touched.add(form);
    },
    true,
  );
}
function holdsEntry(form: HTMLFormElement) {
  return Array.from(form.elements).some((el) => {
    if (el instanceof HTMLTextAreaElement) return el.value.trim() !== "";
    if (el instanceof HTMLSelectElement)
      return Array.from(el.options).some(
        (o) => o.selected !== o.defaultSelected,
      );
    if (!(el instanceof HTMLInputElement)) return false;
    if (el.type === "file") return (el.files?.length ?? 0) > 0;
    if (el.type === "checkbox" || el.type === "radio")
      return el.checked !== el.defaultChecked;
    return !ignoredTypes.has(el.type) && el.value.trim() !== "";
  });
}
/** True while any form on screen holds work the user has not saved. */
export function hasUnsavedWork() {
  // Editors that are not forms (the attendance grid) mark themselves while they hold changes.
  if (document.querySelector('[data-unsaved="true"]')) return true;
  for (const form of touched) {
    if (!form.isConnected) touched.delete(form);
    else if (holdsEntry(form)) return true;
  }
  return false;
}
