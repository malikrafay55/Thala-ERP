import { useEffect, useState } from "react";
import { toast } from "sonner";
import { request } from "../../../shared/api/client";
import type {
  Branding,
  BrandingInput,
  ClinicSettings as Settings,
  ClinicSettingsInput,
} from "../../../shared/api/generated";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { Textarea } from "../../../shared/ui/textarea";
import { Checkbox } from "../../../shared/ui/checkbox";
import { Label } from "../../../shared/ui/label";
import { LoadingRows, ErrorState } from "../../../shared/ui/states";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { useBrand, Seal, useEmergency } from "../../../shared/ui/License";
import {
  FieldRow,
  NativeSelect,
  Note,
  PageHeader,
  Section,
} from "../components/bits";

const DAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];
const cap = (d: string) => d[0].toUpperCase() + d.slice(1);
/** Server limit for the slip reminder line (administration service). */
const SLIP_MAX = 200;

/**
 * Settings > Clinic settings. Each value is an owner decision that stays at its default until
 * a Super Admin sets it here: weekly off day (D5), registration slip reminder line (D8) and the
 * Hb reference line and typing check (D12), which are off until a clinician turns them on.
 */
export function ClinicSettings({ superAdmin }: { superAdmin: boolean }) {
  const emergency = useEmergency(),
    editable = superAdmin && !emergency;
  const [saved, setSaved] = useState<Settings>(),
    [error, setError] = useState(""),
    [tick, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    request<Settings>("/clinic-settings")
      .then((r) => live && setSaved(r.data))
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [tick]);
  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeader
        title="Clinic settings"
        description="Choices that apply to the whole clinic. Each change is kept in the audit log with its reason."
      />
      {superAdmin && <ClinicBrand editable={editable} />}
      {!editable && (
        <Note tone={emergency ? "warn" : "muted"}>
          {emergency
            ? "Read-only emergency mode. Settings are shown for reference."
            : "Only a Super Admin can change these settings."}
        </Note>
      )}
      {error ? (
        <ErrorState
          title="Settings could not be loaded"
          message={error}
          retry={() => refresh((n) => n + 1)}
        />
      ) : !saved ? (
        <LoadingRows rows={4} label="Loading settings" />
      ) : (
        <SettingsForm
          key={JSON.stringify(saved)}
          saved={saved}
          editable={editable}
          done={(next) => setSaved(next)}
        />
      )}
    </div>
  );
}

function ClinicBrand({ editable }: { editable: boolean }) {
  const brand = useBrand();
  const [editing, edit] = useState<Branding>();
  return (
    <section
      aria-label="Centre name and logo"
      className="flex flex-wrap items-center gap-3 rounded-lg border p-4"
    >
      <Seal />
      <div className="min-w-0 flex-1 break-words">
        <h2 className="font-semibold">Centre name and logo</h2>
        <p>{brand?.organization}</p>
        <p className="text-caption text-muted-foreground">
          Shown at sign-in, in the sidebar and on printed documents.
        </p>
      </div>
      {editable && (
        <Button
          type="button"
          variant="outline"
          disabled={!brand}
          onClick={() => edit(brand)}
        >
          Edit name and logo
        </Button>
      )}
      {editing && (
        <FormSheet
          title="Centre name and logo"
          close={() => edit(undefined)}
          submitLabel="Save branding"
          description="Use public organisation details only. Your signed licence stays unchanged."
          save={async (f) => {
            const file = f.get("logo");
            let logo_png: string | null = null;
            if (file instanceof File && file.name) {
              if (!file.size || file.size > 262144)
                throw Error("Choose a PNG up to 256 KB.");
              const bytes = new Uint8Array(await file.arrayBuffer());
              let binary = "";
              for (const byte of bytes) binary += String.fromCharCode(byte);
              logo_png = btoa(binary);
            }
            if (logo_png && f.has("remove"))
              throw Error("Choose a new logo or remove the current one.");
            const body: BrandingInput = {
              organization: String(f.get("organization") ?? "").trim(),
              logo_png,
              remove_logo: f.has("remove"),
              reason: String(f.get("reason") ?? "").trim(),
            };
            const { data } = await request<Branding>(
              "/branding",
              "PUT",
              body,
              editing.revision,
            );
            window.dispatchEvent(
              new CustomEvent("thalas-branding", { detail: data }),
            );
            edit(undefined);
            toast.success("Centre name and logo saved");
          }}
        >
          <label>
            Organisation name
            <Input
              name="organization"
              required
              maxLength={160}
              defaultValue={editing.organization}
            />
          </label>
          <label>
            Logo (PNG, up to 256 KB and 1024 × 1024 pixels)
            <Input name="logo" type="file" accept="image/png" />
          </label>
          {editing.logo_url && (
            <label>
              <input name="remove" type="checkbox" /> Remove current logo
            </label>
          )}
          <label>
            Reason for change
            <Input name="reason" required maxLength={200} />
          </label>
        </FormSheet>
      )}
    </section>
  );
}

function SettingsForm({
  saved,
  editable,
  done,
}: {
  saved: Settings;
  editable: boolean;
  done: (s: Settings) => void;
}) {
  const [weeklyOff, setWeeklyOff] = useState(saved.weekly_off ?? "sunday"),
    [slip, setSlip] = useState(saved.slip_reminder ?? ""),
    [refOn, setRefOn] = useState(!!saved.hb_reference_g_dl),
    [ref, setRef] = useState(saved.hb_reference_g_dl ?? ""),
    [checkOn, setCheckOn] = useState(
      !!(saved.hb_check_low_g_dl && saved.hb_check_high_g_dl),
    ),
    [low, setLow] = useState(saved.hb_check_low_g_dl ?? ""),
    [high, setHigh] = useState(saved.hb_check_high_g_dl ?? ""),
    [bandOn, setBandOn] = useState(
      !!(saved.hb_target_low_g_dl && saved.hb_target_high_g_dl),
    ),
    [bandLow, setBandLow] = useState(saved.hb_target_low_g_dl ?? ""),
    [bandHigh, setBandHigh] = useState(saved.hb_target_high_g_dl ?? ""),
    [ferritin, setFerritin] = useState(saved.ferritin_every_months ?? ""),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [problem, setProblem] = useState("");
  const next: Settings = {
    weekly_off: weeklyOff,
    slip_reminder: slip.trim(),
    hb_reference_g_dl: refOn ? ref.trim() : "",
    hb_check_low_g_dl: checkOn ? low.trim() : "",
    hb_check_high_g_dl: checkOn ? high.trim() : "",
    hb_target_low_g_dl: bandOn ? bandLow.trim() : "",
    hb_target_high_g_dl: bandOn ? bandHigh.trim() : "",
    ferritin_every_months: ferritin.trim(),
  };
  const norm = (v: string | null) => v ?? "";
  const changed =
    next.weekly_off !== (saved.weekly_off ?? "sunday") ||
    next.slip_reminder !== norm(saved.slip_reminder) ||
    next.hb_reference_g_dl !== norm(saved.hb_reference_g_dl) ||
    next.hb_check_low_g_dl !== norm(saved.hb_check_low_g_dl) ||
    next.hb_check_high_g_dl !== norm(saved.hb_check_high_g_dl) ||
    next.hb_target_low_g_dl !== norm(saved.hb_target_low_g_dl) ||
    next.hb_target_high_g_dl !== norm(saved.hb_target_high_g_dl) ||
    next.ferritin_every_months !== norm(saved.ferritin_every_months);

  function check(): string {
    const grams = (v: string) => {
      const n = Number(v);
      return v !== "" && Number.isFinite(n) && n >= 1 && n <= 25;
    };
    if (refOn && !grams(ref.trim()))
      return "Enter the Hb reference line as a number from 1 to 25 g/dL, or turn it off.";
    if (checkOn && (!grams(low.trim()) || !grams(high.trim())))
      return "Enter both ends of the Hb check as numbers from 1 to 25 g/dL, or turn the check off.";
    if (checkOn && Number(low) >= Number(high))
      return "The lowest Hb must be below the highest.";
    if (bandOn && (!grams(bandLow.trim()) || !grams(bandHigh.trim())))
      return "Enter both ends of the Hb target band as numbers from 1 to 25 g/dL, or turn the band off.";
    if (bandOn && Number(bandLow) >= Number(bandHigh))
      return "The low end of the Hb target band must be below the high end.";
    if (
      ferritin.trim() &&
      !(/^\d+$/.test(ferritin.trim()) && +ferritin >= 1 && +ferritin <= 24)
    )
      return "Enter the ferritin interval as whole months from 1 to 24, or leave it empty.";
    if (slip.trim().length > SLIP_MAX)
      return `Keep the reminder line to ${SLIP_MAX} characters.`;
    if (!reason.trim()) return "Write why these settings are changing.";
    return "";
  }

  async function submit() {
    const issue = check();
    setProblem(issue);
    if (issue) return;
    setBusy(true);
    try {
      const body: ClinicSettingsInput = {
        settings: next,
        reason: reason.trim(),
      };
      const r = await request<Settings>("/clinic-settings", "PUT", body);
      toast.success("Clinic settings saved");
      done(r.data);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="grid gap-6"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <fieldset disabled={!editable || busy} className="contents">
        <Section
          title="Weekly off day"
          id="weekly-off-title"
          description="Attendance fills this day as Off for everyone, and it is not counted as an absence."
        >
          <FieldRow id="weekly-off" label="Day off each week">
            <NativeSelect
              id="weekly-off"
              value={weeklyOff}
              onChange={(e) => setWeeklyOff(e.target.value)}
              className="max-w-56"
            >
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  {cap(d)}
                </option>
              ))}
              <option value="none">No weekly off day</option>
            </NativeSelect>
          </FieldRow>
        </Section>
        <Section
          title="Registration slip"
          id="slip-title"
          description="A short line printed at the foot of every registration slip, such as when to come back. Nothing is printed while it is empty."
        >
          <FieldRow
            id="slip-reminder"
            label="Reminder line"
            hint={`${slip.trim().length} of ${SLIP_MAX} characters`}
          >
            <Textarea
              id="slip-reminder"
              value={slip}
              onChange={(e) => setSlip(e.target.value)}
              rows={2}
              maxLength={SLIP_MAX}
              className="max-w-xl"
            />
          </FieldRow>
        </Section>
        <Section
          title="Hb guides"
          id="hb-title"
          description="Off until a clinician chooses the numbers. They only help staff read and type Hb; they do not change any record."
        >
          <div className="grid gap-3">
            <div className="flex items-center gap-2">
              <Checkbox
                id="hb-ref-on"
                checked={refOn}
                onCheckedChange={(v) => setRefOn(v === true)}
              />
              <Label htmlFor="hb-ref-on">
                Show a reference line on the Hb chart
              </Label>
            </div>
            {refOn && (
              <FieldRow
                id="hb-ref"
                label="Reference line (g/dL)"
                className="pl-6"
              >
                <Input
                  id="hb-ref"
                  inputMode="decimal"
                  value={ref}
                  onChange={(e) => setRef(e.target.value)}
                  className="max-w-32"
                />
              </FieldRow>
            )}
          </div>
          <div className="grid gap-3">
            <div className="flex items-center gap-2">
              <Checkbox
                id="hb-check-on"
                checked={checkOn}
                onCheckedChange={(v) => setCheckOn(v === true)}
              />
              <Label htmlFor="hb-check-on">
                Ask staff to check an Hb reading outside a range
              </Label>
            </div>
            {checkOn && (
              <div className="flex flex-wrap gap-4 pl-6">
                <FieldRow id="hb-low" label="Lowest (g/dL)">
                  <Input
                    id="hb-low"
                    inputMode="decimal"
                    value={low}
                    onChange={(e) => setLow(e.target.value)}
                    className="max-w-32"
                  />
                </FieldRow>
                <FieldRow id="hb-high" label="Highest (g/dL)">
                  <Input
                    id="hb-high"
                    inputMode="decimal"
                    value={high}
                    onChange={(e) => setHigh(e.target.value)}
                    className="max-w-32"
                  />
                </FieldRow>
              </div>
            )}
          </div>
          <div className="grid gap-3">
            <div className="flex items-center gap-2">
              <Checkbox
                id="hb-band-on"
                checked={bandOn}
                onCheckedChange={(v) => setBandOn(v === true)}
              />
              <Label htmlFor="hb-band-on">
                Shade the pre-transfusion Hb target band on charts and Home
              </Label>
            </div>
            {bandOn && (
              <div className="flex flex-wrap gap-4 pl-6">
                <FieldRow id="hb-band-low" label="Band from (g/dL)">
                  <Input
                    id="hb-band-low"
                    inputMode="decimal"
                    value={bandLow}
                    onChange={(e) => setBandLow(e.target.value)}
                    className="max-w-32"
                  />
                </FieldRow>
                <FieldRow id="hb-band-high" label="Band to (g/dL)">
                  <Input
                    id="hb-band-high"
                    inputMode="decimal"
                    value={bandHigh}
                    onChange={(e) => setBandHigh(e.target.value)}
                    className="max-w-32"
                  />
                </FieldRow>
              </div>
            )}
          </div>
        </Section>
        <Section
          title="Ferritin test"
          id="ferritin-title"
          description="Home lists a child for a ferritin test when this many months have passed since the last result, and none is ordered. Off while empty."
        >
          <FieldRow id="ferritin-every" label="Every (months)">
            <Input
              id="ferritin-every"
              inputMode="numeric"
              value={ferritin}
              onChange={(e) => setFerritin(e.target.value)}
              className="max-w-32"
            />
          </FieldRow>
        </Section>
        {editable && (
          <div className="grid gap-4 rounded-lg border bg-card p-5">
            <FieldRow
              id="settings-reason"
              label="Reason for the change"
              hint="Kept in the audit log."
            >
              <Input
                id="settings-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="max-w-xl"
              />
            </FieldRow>
            {problem && <Note tone="danger">{problem}</Note>}
            <div>
              <Button type="submit" disabled={!changed || busy}>
                {busy ? "Saving…" : "Save settings"}
              </Button>
            </div>
          </div>
        )}
      </fieldset>
    </form>
  );
}
