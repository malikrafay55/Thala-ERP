import { useId, useState } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";

/**
 * Confirmation for a safe delete. The record is archived, not erased: it disappears from lists,
 * search, alerts and the map, and a Super Admin can restore it from Deleted records.
 * A reason is required; Delete record stays disabled until one is typed.
 */
export function ArchiveDialog({
  title,
  subject,
  warning,
  close,
  confirm,
}: {
  title: string;
  /** What is being deleted, e.g. "Ayan Malik (REG-2026-0001)". */
  subject: string;
  /** Extra caution shown above the reason, e.g. linked donations. */
  warning?: React.ReactNode;
  close: () => void;
  confirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const id = useId();
  return (
    <AlertDialog open onOpenChange={(o) => !o && !busy && close()}>
      <AlertDialogContent>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!reason.trim()) return;
            setBusy(true);
            setError("");
            try {
              await confirm(reason.trim());
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>
              <strong className="font-semibold text-foreground">
                {subject}
              </strong>{" "}
              will be removed from every list, search, alert and the area map.
              Nothing is erased: a Super Admin can restore it from Deleted
              records in Settings.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {warning && (
            <div className="rounded-md border border-warn-border bg-warn-surface px-3 py-2 text-sm text-foreground">
              {warning}
            </div>
          )}
          <div className="grid gap-2">
            <Label htmlFor={id}>Reason for deleting (required)</Label>
            <Textarea
              id={id}
              autoFocus
              required
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: duplicate registration of REG-2026-0004"
            />
          </div>
          {error && (
            <p
              role="alert"
              className="rounded-md border border-danger-border bg-danger-surface px-3 py-2 text-sm text-danger"
            >
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              disabled={busy || !reason.trim()}
            >
              {busy ? "Deleting…" : "Delete record"}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
