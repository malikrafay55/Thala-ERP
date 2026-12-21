import { useEffect, useRef, useState } from "react";
import type {
  AreaSummary,
  Location,
  MergeResult,
} from "../../../shared/api/generated";
import { request } from "../../../shared/api/client";
import { Button } from "../../../shared/ui/button";

const normal = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

function Dialog({
  title,
  children,
  close,
  submit,
  busy,
  error,
  action,
  danger = false,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
  submit: () => void;
  busy: boolean;
  error: string;
  action: string;
  danger?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="panel dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <h2>{title}</h2>
        {children}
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
          <Button variant={danger ? "danger" : "default"} disabled={busy}>
            {busy ? "Saving…" : action}
          </Button>
        </footer>
      </form>
    </dialog>
  );
}

/** Add a village to a tehsil, or rename one, with its optional Union Council qualifier. */
export function VillageDialog({
  tehsil,
  village,
  existing,
  close,
  saved,
}: {
  tehsil: AreaSummary;
  village?: Location;
  existing: AreaSummary[];
  close: () => void;
  saved: () => void;
}) {
  const [name, setName] = useState(village?.name ?? ""),
    [sub, setSub] = useState(village?.sub_area ?? ""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const sameName = existing.filter(
    (v) => v.id !== village?.id && normal(v.name) === normal(name),
  );
  return (
    <Dialog
      title={
        village ? `Rename ${village.name}` : `Add village to ${tehsil.name}`
      }
      close={close}
      busy={busy}
      error={error}
      action={village ? "Save" : "Add village"}
      submit={async () => {
        setBusy(true);
        setError("");
        try {
          if (village)
            await request(
              "/villages/" + village.id,
              "PATCH",
              { name: name.trim(), sub_area: sub.trim() || null },
              village.updated_at,
            );
          else
            await request("/villages", "POST", {
              name: name.trim(),
              tehsil_id: tehsil.id,
              district_id: null,
              sub_area: sub.trim() || null,
            });
          saved();
        } catch (e) {
          setError((e as Error).message);
          setBusy(false);
        }
      }}
    >
      <label>
        Village name
        <input
          autoFocus
          required
          maxLength={120}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label>
        Union Council / Post Office / Mohalla
        <input
          maxLength={120}
          value={sub}
          required={sameName.length > 0}
          placeholder={
            sameName.length ? "Required to tell the villages apart" : "Optional"
          }
          onChange={(e) => setSub(e.target.value)}
        />
      </label>
      {sameName.length > 0 && (
        <p className="caution">
          {tehsil.name} already has{" "}
          {sameName
            .map((v) => (v.sub_area ? `${v.name} (${v.sub_area})` : v.name))
            .join(", ")}
          . Add a qualifier so staff can tell them apart, or cancel and select
          the existing village.
        </p>
      )}
    </Dialog>
  );
}

/** Super Admin: move every record from a duplicate village into the one that stays. */
export function MergeDialog({
  source,
  options,
  close,
  saved,
}: {
  source: AreaSummary;
  options: AreaSummary[];
  close: () => void;
  saved: (r: MergeResult) => void;
}) {
  const label = (v: AreaSummary) =>
    v.sub_area ? `${v.name} (${v.sub_area})` : v.name;
  const [target, setTarget] = useState(
      options.find((v) => normal(v.name) === normal(source.name))?.id ?? "",
    ),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <Dialog
      title={`Merge ${label(source)}`}
      close={close}
      busy={busy}
      error={error}
      danger
      action="Merge villages"
      submit={async () => {
        setBusy(true);
        setError("");
        try {
          const r = await request<MergeResult>(
            "/locations/villages/merge",
            "POST",
            {
              source_village_id: source.id,
              target_village_id: target,
              reason: reason.trim(),
            },
          );
          saved(r.data);
        } catch (e) {
          setError((e as Error).message);
          setBusy(false);
        }
      }}
    >
      <p>
        Every child, blood donor and NGO donor recorded in{" "}
        <strong>{label(source)}</strong> moves to the village you keep.{" "}
        {label(source)} is then retired. This is recorded in the audit log.
      </p>
      <label>
        Keep this village
        <select
          required
          value={target}
          onChange={(e) => setTarget(e.target.value)}
        >
          <option value="" disabled>
            Select the correct village
          </option>
          {options.map((v) => (
            <option key={v.id} value={v.id}>
              {label(v)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Reason (required)
        <input
          required
          maxLength={300}
          value={reason}
          placeholder="e.g. Same village entered twice with different spelling"
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
    </Dialog>
  );
}
