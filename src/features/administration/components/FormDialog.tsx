import type { ReactNode } from "react";
import { Button } from "../../../shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../shared/ui/dialog";
import { Note } from "./bits";

/** A short form in a dialog: title, plain description, fields, a refusal line, Cancel and the action. */
export function FormDialog({
  title,
  description,
  submitLabel,
  busy,
  error,
  close,
  onSubmit,
  children,
  destructive = false,
  returnFocus,
}: {
  title: string;
  description?: string;
  submitLabel: string;
  busy: boolean;
  error: string;
  close: () => void;
  onSubmit: (form: HTMLFormElement) => void;
  children: ReactNode;
  /** Red action button for retiring or removing something. */
  destructive?: boolean;
  /** Where focus goes on close when what opened it is gone (a menu item). */
  returnFocus?: () => HTMLElement | null;
}) {
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent
        className="sm:max-w-md"
        onCloseAutoFocus={(e) => {
          const el = returnFocus?.();
          if (el?.isConnected) {
            e.preventDefault();
            el.focus({ preventScroll: true });
          }
        }}
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(e.currentTarget);
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription className={description ? "" : "sr-only"}>
              {description ?? title}
            </DialogDescription>
          </DialogHeader>
          {children}
          {error && <Note tone="danger">{error}</Note>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant={destructive ? "danger" : "default"}
              disabled={busy}
            >
              {busy ? "Saving…" : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
