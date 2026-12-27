import { toast } from "@/shared/ui/toast";

/** How long a toast for a saved record stays, so its action can still be pressed. */
export const RECORD_TOAST_MS = 6000;

/**
 * The toast after a record is saved: a short title, the record in words and, when the
 * screen has one, an action that opens the record ("Open") or edits it again ("Change").
 */
export function recordToast(
  title: string,
  description: string,
  action?: { label: "Open" | "Change"; run: () => void },
) {
  return toast.success(title, {
    // An empty description is left out, so a title that already names the record stands alone.
    description: description || undefined,
    duration: RECORD_TOAST_MS,
    action: action && { label: action.label, onClick: action.run },
  });
}
