import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { X } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "./sheet";
import { Button } from "./button";
import { ConfirmDialog } from "./ConfirmDialog";
import { FileDrop, type Uploaded } from "./FileDrop";
import { cn } from "./utils";

export type UploadPurpose =
  | "staff_photo"
  | "bill"
  | "aid_receipt"
  | "slip"
  | "prescription"
  | "lab_report";

const OWNER: Record<UploadPurpose, string> = {
  aid_receipt: "aid",
  bill: "voucher",
  staff_photo: "staff",
  slip: "transfusion",
  lab_report: "report",
  prescription: "consultation",
};
const UPLOAD_LABEL: Record<UploadPurpose, string> = {
  lab_report: "Report files (required)",
  slip: "Slip or receipt",
  aid_receipt: "Signed receipt (optional)",
  staff_photo: "Staff photo",
  bill: "Bill or receipt",
  prescription: "Prescription",
};

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** The words of the label a control sits in, without the control's own text. */
function labelOf(el: Control) {
  const label =
    el.closest("label") ??
    (el.id
      ? el.ownerDocument.querySelector<HTMLLabelElement>(
          `label[for="${CSS.escape(el.id)}"]`,
        )
      : null);
  const own = el.getAttribute("aria-label");
  let text = "";
  if (label)
    for (const node of Array.from(label.childNodes))
      if (node.nodeType === Node.TEXT_NODE) text += node.textContent;
  text = (text.trim() || own || "").replace(/\s*\((required|optional)\)$/i, "");
  return text;
}
/** "Date of Birth" to "date of birth"; short or capitalised words (Hb, CNIC, WhatsApp) stay. */
export function lower(text: string) {
  return text.replace(/[A-Za-z]+/g, (w) =>
    w.length > 2 && /^[A-Z][a-z]+$/.test(w) ? w.toLowerCase() : w,
  );
}

/** A plain sentence saying what is wrong with one field. */
export function fieldMessage(el: Control) {
  const v = el.validity;
  const label = labelOf(el);
  if (v.customError) return el.validationMessage;
  if (v.valueMissing) {
    if (el instanceof HTMLInputElement && el.type === "file")
      return "Add at least one file.";
    if (el instanceof HTMLInputElement && el.type === "checkbox")
      return "Tick this box to go on.";
    if (el instanceof HTMLSelectElement)
      return label ? `Choose ${lower(label)}.` : "Choose one.";
    return label ? `Enter ${lower(label)}.` : "Fill in this field.";
  }
  if (v.badInput) return "Enter a number.";
  if (el instanceof HTMLInputElement) {
    if (v.rangeUnderflow) return `Enter ${el.min} or more.`;
    if (v.rangeOverflow) return `Enter ${el.max} or less.`;
    if (v.stepMismatch) return "Enter a whole number.";
    if (v.tooShort) return `Use at least ${el.minLength} characters.`;
  }
  if (v.tooLong) return "This is too long.";
  if (v.typeMismatch || v.patternMismatch) return "Check what was typed here.";
  return "Check this field.";
}

export function clearError(el: Element) {
  const id = el.getAttribute("data-error-id");
  if (!id) return;
  el.ownerDocument.getElementById(id)?.remove();
  el.removeAttribute("aria-invalid");
  el.removeAttribute("data-error-id");
  const rest = (el.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter((x) => x && x !== id)
    .join(" ");
  if (rest) el.setAttribute("aria-describedby", rest);
  else el.removeAttribute("aria-describedby");
}
let errorSeq = 0;
export function showError(el: Control) {
  clearError(el);
  const id = "field-error-" + ++errorSeq;
  const note = el.ownerDocument.createElement("span");
  note.id = id;
  note.className = "field-error";
  note.textContent = fieldMessage(el);
  const holder = el.closest("[data-field]") ?? el.closest("label");
  if (holder) holder.appendChild(note);
  else el.insertAdjacentElement("afterend", note);
  el.setAttribute("aria-invalid", "true");
  el.setAttribute("data-error-id", id);
  el.setAttribute(
    "aria-describedby",
    [el.getAttribute("aria-describedby"), id].filter(Boolean).join(" "),
  );
}

/**
 * A form in a panel from the right (replaces the 0.1.6 Care drawer). Title and close at
 * the top, fields scroll, Save and Cancel stay pinned at the bottom so Save is always on
 * screen. Required and badly typed fields get a plain sentence under them; a server
 * refusal shows above the buttons. Closing with unsaved changes asks first.
 *
 * `save` receives the form data (with a `submission_id` for safe retries) and the IDs of
 * files uploaded through the optional upload area (`purpose`).
 */
export function FormSheet({
  submitLabel = "Save record",
  canSave = true,
  title,
  description,
  children,
  close,
  save,
  purpose,
  className,
  notice,
}: {
  submitLabel?: string;
  canSave?: boolean;
  title: string;
  description?: ReactNode;
  /** Stays pinned under the title while the fields scroll (for example an allergy notice). */
  notice?: ReactNode;
  children: ReactNode;
  close: () => void;
  save: (data: FormData, media: string[]) => Promise<void>;
  purpose?: UploadPurpose;
  className?: string;
}) {
  const dirty = useRef(false);
  const [submissionId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [docs, setDocs] = useState<Uploaded[]>([]);
  const [asking, setAskingState] = useState(false);
  // Read synchronously: the Escape that answers the confirm must not also ask again.
  const askingNow = useRef(false);
  const resume = useRef<Element | null>(null);
  const setAsking = (on: boolean) => {
    if (on) {
      askingNow.current = true;
      resume.current = document.activeElement;
      setAskingState(true);
    } else if (askingNow.current) {
      // Remove the confirmation and its focus trap before the next keystroke.
      // Radix otherwise waits for the exit animation and a later timer.
      flushSync(() => setAskingState(false));
      const back = resume.current;
      resume.current = null;
      if (back instanceof HTMLElement && back.isConnected)
        back.focus({ preventScroll: true });
      queueMicrotask(() => (askingNow.current = false));
    }
  };
  const opener = useRef<Element | null>(null);
  if (opener.current === null) opener.current = document.activeElement;

  // Focus goes back to whatever opened the sheet once it closes.
  useEffect(() => {
    const back = opener.current;
    return () => {
      setTimeout(() => {
        if (
          back instanceof HTMLElement &&
          back.isConnected &&
          (document.activeElement === document.body || !document.activeElement)
        )
          back.focus({ preventScroll: true });
      });
    };
  }, []);

  // Close and put focus back in one step: once the sheet and its focus traps have unmounted,
  // nothing pulls focus away again. The unmount effect above stays as a fallback.
  function finish() {
    const back = opener.current;
    flushSync(close);
    if (back instanceof HTMLElement && back.isConnected)
      back.focus({ preventScroll: true });
  }

  function requestClose() {
    if (busy || askingNow.current) return;
    if (dirty.current) setAsking(true);
    else finish();
  }

  // Set synchronously, so two presses in one frame submit once.
  const submitting = useRef(false);

  async function submit(form: HTMLFormElement) {
    // Enter, Ctrl+Enter and the Save button all land here; none may save while a file is still
    // uploading, or the record would be saved without it.
    if (!canSave || busy || uploading || submitting.current) return;
    const controls = Array.from(form.elements).filter(
      (el): el is Control =>
        (el instanceof HTMLInputElement ||
          el instanceof HTMLSelectElement ||
          el instanceof HTMLTextAreaElement) &&
        el.type !== "hidden",
    );
    controls.forEach(clearError);
    const bad = controls.filter((el) => !el.disabled && !el.validity.valid);
    if (bad.length) {
      bad.forEach(showError);
      bad[0].focus();
      return;
    }
    const f = new FormData(form);
    f.set("submission_id", submissionId);
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await save(f, purpose ? docs.map((d) => d.id) : []);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <Sheet open onOpenChange={(o) => !o && requestClose()}>
        <SheetContent
          side="right"
          showCloseButton={false}
          aria-describedby={undefined}
          data-form-sheet
          className={cn(
            "w-full max-w-full gap-0 p-0 sm:max-w-[480px]",
            className,
          )}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            const root = e.currentTarget as HTMLElement;
            const first = root.querySelector<HTMLElement>(
              "[data-sheet-body] :is(input:not([type=hidden]):not(.sr-only),select,textarea,button):not(:disabled)",
            );
            (first ?? root.querySelector<HTMLElement>("button"))?.focus();
          }}
        >
          <form
            noValidate
            className="flex h-full min-h-0 flex-col"
            onChange={() => {
              dirty.current = true;
            }}
            onInput={(e) => {
              dirty.current = true;
              clearError(e.target as Element);
            }}
            onSubmit={(e) => {
              e.preventDefault();
              void submit(e.currentTarget);
            }}
            onKeyDown={(e) => {
              // Ctrl+Enter saves from any field, as listed in Keyboard shortcuts.
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                e.currentTarget.requestSubmit();
              }
            }}
          >
            <SheetHeader className="flex-row items-start justify-between gap-3 border-b px-5 py-4">
              <div className="min-w-0">
                <SheetTitle className="text-title leading-tight">
                  {title}
                </SheetTitle>
                {description && (
                  <SheetDescription className="mt-1">
                    {description}
                  </SheetDescription>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close"
                disabled={busy}
                onClick={requestClose}
                className="-mt-1 -mr-2 shrink-0"
              >
                <X className="size-4" aria-hidden />
              </Button>
            </SheetHeader>
            {notice && <div className="border-b px-5 py-3">{notice}</div>}
            <div
              data-sheet-body
              className="[&_label]:text-sm [&_label]:font-medium min-h-0 flex-1 overflow-y-auto px-5 pt-2 pb-6"
            >
              <fieldset
                disabled={busy}
                className="m-0 grid min-w-0 gap-4 border-0 p-0"
              >
                {children}
                {purpose && (
                  <FileDrop
                    label={UPLOAD_LABEL[purpose]}
                    hint={
                      purpose === "staff_photo"
                        ? "Drag a photo here, or choose it. JPG or PNG, up to 16 MB."
                        : undefined
                    }
                    purpose={purpose}
                    ownerKind={OWNER[purpose]}
                    multiple={purpose !== "staff_photo"}
                    accept={
                      purpose === "staff_photo"
                        ? "image/jpeg,image/png"
                        : "image/jpeg,image/png,application/pdf"
                    }
                    required={purpose === "lab_report"}
                    value={docs}
                    onChange={(next) => {
                      dirty.current = true;
                      setDocs(next);
                    }}
                    onBusy={setUploading}
                  />
                )}
              </fieldset>
            </div>
            <SheetFooter className="mt-0 gap-3 border-t bg-card px-5 py-3">
              {error && (
                <p
                  role="alert"
                  className="rounded-md border border-danger-border bg-danger-surface px-3 py-2 text-sm text-danger"
                >
                  {error}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={!canSave || busy || uploading}>
                  {busy ? "Saving…" : submitLabel}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={requestClose}
                >
                  Cancel
                </Button>
              </div>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
      {asking && (
        <ConfirmDialog
          open
          onOpenChange={setAsking}
          title="Discard unsaved changes?"
          description="What you typed in this form will be lost."
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          destructive
          onCloseAutoFocus={(e) => e.preventDefault()}
          onConfirm={finish}
        />
      )}
    </>
  );
}
