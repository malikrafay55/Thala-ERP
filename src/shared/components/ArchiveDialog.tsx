import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/button";

/**
 * Confirmation for a safe delete. The record is archived, not erased: it disappears from lists,
 * search, alerts and the map, and a Super Admin can restore it from Deleted Records.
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
  const ref = useRef<HTMLDialogElement>(null),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="panel dialog confirm"
      aria-labelledby="archive-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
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
        <h2 id="archive-title">{title}</h2>
        <p>
          <strong>{subject}</strong> will be removed from every list, search,
          alert and the area map. Nothing is erased: a Super Admin can restore
          it from Administration → Deleted Records.
        </p>
        {warning && <div className="caution">{warning}</div>}
        <label>
          Reason for deleting (required)
          <textarea
            autoFocus
            required
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Duplicate registration of REG-2026-0004"
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <footer>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={close}
          >
            Cancel
          </Button>
          <Button variant="danger" disabled={busy || !reason.trim()}>
            {busy ? "Deleting…" : "Delete record"}
          </Button>
        </footer>
      </form>
    </dialog>
  );
}
