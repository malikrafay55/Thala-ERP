import { useEffect, useRef } from "react";

/** Alt+letter keys and what they do; a missing action means the key is off on this screen. */
export type Shortcuts = Partial<Record<string, (() => void) | undefined>>;

/** True while the user is typing, so a shortcut never eats a letter meant for a field. */
function typing(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
    !!target.closest("[role=dialog], [role=combobox], [role=listbox]")
  );
}

/**
 * Alt+letter shortcuts for the open screen (Alt avoids the browser keys WebView2 keeps, such as
 * F3, F5, Ctrl+F and Ctrl+P, and the sidebar's Ctrl+B). Keys work only while focus is not in a
 * field or a dialog. Letters are matched by the physical key, so they work in any layout.
 */
export function useShortcuts(keys: Shortcuts) {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat) return;
      const m = /^Key([A-Z])$/.exec(e.code);
      const run = m && latest.current[m[1]];
      if (!run || typing(e.target)) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
