import { Input } from "@/shared/ui/input";
import { NativeSelect } from "@/shared/ui/native-select";
import {
  Dialog as Modal,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from "@/shared/ui/dialog";
import { useState } from "react";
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
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        showCloseButton={false}
        className="max-h-[90dvh] overflow-y-auto [&_form]:grid [&_form]:gap-5 [&_label]:grid [&_label]:gap-2 [&_p]:text-muted-foreground"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <DialogTitle>{title}</DialogTitle>
          {children}
          {error && <p role="alert">{error}</p>}
          <DialogFooter>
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
          </DialogFooter>
        </form>
      </DialogContent>
    </Modal>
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
        <Input
          autoFocus
          required
          maxLength={120}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label>
        Union Council / Post Office / Mohalla
        <Input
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
        <p className="text-warn">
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
        <NativeSelect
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
        </NativeSelect>
      </label>
      <label>
        Reason (required)
        <Input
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
