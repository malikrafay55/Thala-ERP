/**
 * Leaving a screen with unsaved work. A form that wants to ask first listens for
 * "leave-form", calls preventDefault, asks, and calls `retry` when the person goes on.
 */
export type LeaveDetail = { retry: () => void };

export function leaveThen(go: () => void) {
  const ok = window.dispatchEvent(
    new CustomEvent<LeaveDetail>("leave-form", {
      cancelable: true,
      detail: { retry: go },
    }),
  );
  if (ok) go();
}
