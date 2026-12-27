import { useEffect, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./alert-dialog";
import { Button } from "./button";

export type ConfirmOptions = {
  title: string;
  description?: ReactNode;
  /** Label of the button that goes ahead, e.g. "Discard" or "Leave". */
  confirmLabel?: string;
  /** Label of the button that keeps things as they are. */
  cancelLabel?: string;
  /** Red confirm button for actions that lose work or remove a record. */
  destructive?: boolean;
};

/**
 * A question that must be answered before going on (replaces window.confirm).
 * Escape and Cancel answer no; focus returns to where it was.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  onConfirm,
  title,
  description,
  confirmLabel = "Continue",
  cancelLabel = "Cancel",
  destructive = false,
  busy = false,
  ready = true,
  children,
  onCloseAutoFocus,
}: ConfirmOptions & {
  /** False keeps the confirm button disabled (for example until a reason is typed). */
  ready?: boolean;
  /** Where focus goes when the dialog closes (default: back to what opened it). */
  onCloseAutoFocus?: (event: Event) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void | Promise<void>;
  busy?: boolean;
  children?: ReactNode;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <AlertDialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        onKeyDown={(e) => {
          // Radix listens for Escape only after the new layer re-renders as the top one. A key
          // pressed in that gap (focus is already on Keep editing) went to the layer below or
          // nowhere and was lost. Escape inside the dialog always answers no; a second close
          // from Radix in the usual case changes nothing.
          if (e.key === "Escape" && !busy) onOpenChange(false);
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? (
            <AlertDialogDescription>{description}</AlertDialogDescription>
          ) : (
            <AlertDialogDescription className="sr-only">
              {title}
            </AlertDialogDescription>
          )}
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{cancelLabel}</AlertDialogCancel>
          <Button
            variant={destructive ? "danger" : "default"}
            disabled={busy || !ready}
            onClick={() => void onConfirm()}
          >
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

type Pending = ConfirmOptions & { resolve: (yes: boolean) => void };
let show: ((p: Pending) => void) | undefined;

/** Ask a yes or no question from anywhere; resolves true when the person goes ahead. */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (!show) {
      resolve(false);
      return;
    }
    show({ ...options, resolve });
  });
}

/** Mount once near the root so confirmAction can show its dialog. */
export function ConfirmHost() {
  const [pending, setPending] = useState<Pending>();
  useEffect(() => {
    show = (p) =>
      setPending((cur) => {
        cur?.resolve(false);
        return p;
      });
    return () => {
      show = undefined;
    };
  }, []);
  const answer = (yes: boolean) => {
    pending?.resolve(yes);
    setPending(undefined);
  };
  return (
    <ConfirmDialog
      open={!!pending}
      title={pending?.title ?? ""}
      description={pending?.description}
      confirmLabel={pending?.confirmLabel}
      cancelLabel={pending?.cancelLabel}
      destructive={pending?.destructive}
      onOpenChange={(o) => !o && answer(false)}
      onConfirm={() => answer(true)}
    />
  );
}
