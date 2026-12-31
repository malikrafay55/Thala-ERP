import { PasswordInput } from "../../../shared/ui/PasswordInput";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Copy, FileUp, HardDrive } from "lucide-react";
import { toast } from "sonner";
import { isPaused, request } from "../../../shared/api/client";
import type {
  License,
  Job,
  NativeSelection,
  RecoverySheet,
  BackupStatus,
  Consent,
  Diagnostics,
  Activation,
} from "../../../shared/api/generated";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../../shared/ui/collapsible";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../../shared/ui/table";
import { ConfirmDialog } from "../../../shared/ui/ConfirmDialog";
import { useEmergency } from "../../../shared/ui/License";
import { Leftovers, RecoveryInventory } from "./Leftovers";
import { RecoveryKeySheet } from "./RecoveryKeySheet";
import { cn } from "../../../shared/ui/utils";
import { formatDate, formatDateTime, plural } from "../../../shared/format";
import { FieldRow, Note, Section } from "./bits";

const PLACE: Record<string, string> = {
  local: "This computer",
  usb: "USB drive",
  cloud: "Cloud storage",
  sync_folder: "Sync folder",
};
const KIND: Record<string, string> = {
  manual: "Backup",
  daily: "Daily backup",
  safety: "Safety copy before a restore",
  migration: "Backup before an upgrade",
  restore: "Restore check",
};
const BACKUP_BUTTON: Record<string, string> = {
  local: "Back up to this computer",
  usb: "Back up to a USB drive",
  cloud: "Back up to cloud storage",
  sync_folder: "Back up to the sync folder",
};
function modeLabel(mode?: string) {
  if (!mode) return "";
  if (mode === "active") return "Active";
  if (mode === "emergency") return "Read-only emergency mode";
  const words = mode.replaceAll("_", " ");
  return words[0].toUpperCase() + words.slice(1);
}
function Result({ job }: { job: Job }) {
  const tries =
    job.retries > 0
      ? ", tried again " + plural(job.retries, "time", "times")
      : "";
  if (job.status === "verified" && job.error_code === "EDITION_UNKNOWN")
    return (
      <span className="font-medium text-warn">
        Verified. Made by an older version that did not record its edition
      </span>
    );
  if (job.status === "verified")
    return <span className="font-medium text-ok">Verified{tries}</span>;
  if (job.status === "failed" && job.error_code === "OTHER_EDITION")
    return (
      <span className="font-medium text-danger">
        Refused. Made by the other edition of Thalas
      </span>
    );
  if (job.status === "failed")
    return (
      <span className="font-medium text-danger">
        Failed. Check the destination or the archive{tries}
      </span>
    );
  if (job.status === "running")
    return <span className="text-muted-foreground">Running{tries}</span>;
  if (job.error_code)
    return (
      <span className="text-warn">
        Waiting to try again. Check the destination{tries}
      </span>
    );
  return <span className="text-muted-foreground">Waiting{tries}</span>;
}

/** A section that opens and closes, for settings used rarely. */
function Fold({
  title,
  description,
  children,
  id,
}: {
  title: string;
  description: string;
  children: ReactNode;
  id: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="rounded-lg border bg-card text-card-foreground"
    >
      <h2 className="text-lead font-semibold">
        <CollapsibleTrigger
          id={id}
          className="flex w-full items-start justify-between gap-4 rounded-lg p-5 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="min-w-0">
            <span className="block text-foreground">{title}</span>
            <span className="mt-1 block text-sm font-normal text-muted-foreground">
              {description}
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className={cn(
              "mt-1 size-4 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-180",
            )}
          />
        </CollapsibleTrigger>
      </h2>
      <CollapsibleContent className="grid gap-5 border-t p-5">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * Settings > Backups and licence: back up, see recent backups, print the recovery key,
 * restore, licence status, where backups go and the support diagnostics consent.
 */
export function Recovery({ admin, write }: { admin: boolean; write: boolean }) {
  const [info, set] = useState<License>(),
    [status, show] = useState<BackupStatus>(),
    [jobs, list] = useState<Job[]>([]),
    [code, activation] = useState(""),
    [message, tell] = useState(""),
    [busy, wait] = useState(false),
    [paper, sheet] = useState(""),
    [ready, verify] = useState(""),
    [reviewJob, setReviewJob] = useState(""),
    [consent, allow] = useState<Consent>(),
    [health, report] = useState<Diagnostics>(),
    [latest, last] = useState(""),
    [disconnect, askDisconnect] = useState<
      "disconnect_cloud" | "disconnect_sync"
    >(),
    [replace, confirmReplace] = useState(false);
  const licenceFile = useRef<HTMLInputElement>(null);
  const emergency = useEmergency();
  const review = window.__CLINIC__?.review;
  const unconfigured =
    emergency && window.__CLINIC__?.licenseConfigured === false;
  async function run(task: () => Promise<void>) {
    wait(true);
    tell("");
    try {
      await task();
    } catch (e) {
      tell((e as Error).message);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    let live = true;
    async function poll() {
      const status = await request<BackupStatus>("/backup/status");
      if (live) show(status.data);
      if (admin) {
        const rows = await request<Job[]>("/backups");
        if (live) list(rows.data);
      } else if (latest) {
        const j = await request<Job>("/backups/" + latest);
        if (live) list([j.data]);
      }
    }
    const tick = () => {
      if (!isPaused()) poll().catch((e) => tell(e.message));
    };
    void tick();
    const timer = setInterval(tick, 2500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [admin, latest]);
  useEffect(() => {
    void run(async () => {
      set((await request<License>("/license")).data);
      if (admin && !review && !unconfigured)
        activation(
          (await request<Activation>("/license/activation")).data.request_code,
        );
    });
  }, [admin, review, unconfigured]);
  useEffect(() => {
    if (!paper) return;
    const timer = setTimeout(() => sheet(""), 60000);
    return () => clearTimeout(timer);
  }, [paper]);
  const pick = async (kind: string) =>
    (await request<NativeSelection>("/backup/select", "POST", { kind })).data
      .selection_token;
  const selected = jobs.find((j) => j.id === ready && j.status === "verified");
  const canImport = !review && info?.activated && info.mode === "active";
  const importing = !!ready && reviewJob === ready;
  const refused = jobs.find(
    (j) =>
      j.id === ready &&
      j.status === "failed" &&
      j.error_code === "OTHER_EDITION",
  );
  const problems = status?.media_problems ?? 0;
  const backups = !emergency && write;
  const targets = [
    "local",
    "usb",
    ...(status?.cloud_configured ? ["cloud"] : []),
    ...(status?.sync_configured ? ["sync_folder"] : []),
  ];

  const licence = (
    <Section
      title={
        review
          ? "Thalas Review"
          : unconfigured
            ? "Activation unavailable"
            : "Licence"
      }
      id="licence-title"
      description={
        review
          ? "No activation is needed. Use synthetic data and test backups only."
          : unconfigured
            ? "This copy cannot check a licence. Ask your provider for a configured build, or use Thalas Review for testing."
            : undefined
      }
    >
      {!review && !unconfigured && (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Status</dt>
            <dd
              className={cn(
                "font-medium",
                info?.mode === "emergency" && "text-danger",
                info?.mode &&
                  !["active", "emergency"].includes(info.mode) &&
                  "text-warn",
              )}
            >
              {modeLabel(info?.mode)}
            </dd>
            <dt className="text-muted-foreground">Organisation</dt>
            <dd>{info?.organization}</dd>
            <dt className="text-muted-foreground">Offline days left</dt>
            <dd className="tabular-nums">{info?.grace_remaining_days}</dd>
            <dt className="text-muted-foreground">Renewal</dt>
            <dd>
              {info?.renewal_on ? formatDate(info.renewal_on) : "No date set"}
            </dd>
          </dl>
          {admin && (
            <div className="grid gap-4">
              <FieldRow
                id="activation-code"
                label="Activation request code"
                hint="Send this code to your provider to get a signed licence file."
              >
                <div className="flex flex-wrap items-center gap-2">
                  <code
                    id="activation-code"
                    className="max-w-full min-w-0 flex-1 rounded-md border bg-muted px-3 py-2 font-mono text-sm break-all select-all"
                  >
                    {code}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!code}
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(code)
                        .then(() =>
                          toast.success(
                            "Request code copied. Send it to your provider.",
                          ),
                        )
                        .catch(() =>
                          tell(
                            "Copy failed. Select the code and copy it by hand.",
                          ),
                        )
                    }
                  >
                    <Copy className="size-4" aria-hidden />
                    Copy request code
                  </Button>
                </div>
              </FieldRow>
              <div className="flex flex-wrap gap-2">
                <input
                  ref={licenceFile}
                  type="file"
                  accept=".lic"
                  className="sr-only"
                  tabIndex={-1}
                  aria-label="Licence file"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file)
                      void run(async () => {
                        const form = new FormData();
                        form.set("license", file);
                        await request("/license/import", "POST", form);
                        location.reload();
                      });
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => licenceFile.current?.click()}
                >
                  <FileUp className="size-4" aria-hidden />
                  Import licence file
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    run(async () => {
                      await request("/license/refresh", "POST");
                      location.reload();
                    })
                  }
                >
                  Check licence again
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </Section>
  );

  return (
    <div className={cn("grid min-w-0 gap-6", paper && "print-hide")}>
      <fieldset disabled={busy} className="contents">
        {message && <Note tone="danger">{message}</Note>}
        {!backups ? (
          <div className="max-w-2xl">{licence}</div>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <div className="grid min-w-0 gap-6">
              <Section
                title="Encrypted backups"
                id="backups-title"
                description="Each backup is locked with the clinic's recovery key. Keep the objects folder with each .thalas archive."
              >
                {problems > 0 && (
                  <Note tone="warn" className="font-medium">
                    {plural(problems, "attachment was", "attachments were")}{" "}
                    missing or damaged at the last check
                    {status?.media_checked_at
                      ? " on " + formatDateTime(status.media_checked_at)
                      : ""}
                    . {problems === 1 ? "It was" : "They were"} left out of the
                    backup; everything else was backed up. Attach the scan or
                    photo again from the original paper, or ask support to look
                    at the data folder.
                  </Note>
                )}
                <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">This computer</dt>
                  <dd className="tabular-nums">
                    {status?.local_at
                      ? formatDateTime(status.local_at)
                      : "Not backed up yet"}
                  </dd>
                  <dt className="text-muted-foreground">
                    Cloud or sync folder
                  </dt>
                  <dd className="tabular-nums">
                    {status?.cloud_at
                      ? formatDateTime(status.cloud_at)
                      : status?.cloud_configured || status?.sync_configured
                        ? "Not backed up yet"
                        : "Not set up"}
                  </dd>
                  <dt className="text-muted-foreground">Saved in</dt>
                  <dd>
                    {status?.secondary
                      ? "The folder chosen in Backup destinations"
                      : "The app data folder"}
                  </dd>
                </dl>
                <div className="flex flex-wrap gap-2">
                  {targets.map((target, i) => (
                    <Button
                      key={target}
                      variant={i === 0 ? "default" : "outline"}
                      onClick={() =>
                        run(async () => {
                          const r = await request<Job>("/backups", "POST", {
                            target,
                            selection_token:
                              target === "usb" ? await pick(target) : null,
                          });
                          last(r.data.id);
                          toast.success("Backup started");
                        })
                      }
                    >
                      {i === 0 && <HardDrive className="size-4" aria-hidden />}
                      {BACKUP_BUTTON[target]}
                    </Button>
                  ))}
                </div>
              </Section>
              <Section title="Recent backups" id="recent-title">
                {jobs.length ? (
                  <div className="overflow-x-auto">
                    <Table aria-labelledby="recent-title">
                      <TableHeader>
                        <TableRow>
                          <TableHead scope="col">Date and time</TableHead>
                          <TableHead scope="col">Where</TableHead>
                          <TableHead scope="col" className="max-sm:hidden">
                            Kind
                          </TableHead>
                          <TableHead scope="col">Result</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {jobs.slice(0, 8).map((j) => (
                          <TableRow key={j.id}>
                            <TableCell className="whitespace-nowrap tabular-nums">
                              {formatDateTime(j.created_at)}
                            </TableCell>
                            <TableCell>{PLACE[j.target] ?? j.target}</TableCell>
                            <TableCell className="max-sm:hidden">
                              {KIND[j.operation] ?? j.operation}
                            </TableCell>
                            <TableCell className="whitespace-normal">
                              <Result job={j} />
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {admin
                      ? "No backups yet. Back up to this computer to make the first one."
                      : "Backups you start here are listed while this screen is open."}
                  </p>
                )}
              </Section>
            </div>
            <div className="grid min-w-0 gap-6">
              {admin && (
                <Section
                  title="Recovery key"
                  id="recovery-title"
                  description="The key that opens every backup. Print it once, keep the sheet locked away apart from the backups, and never send it by message."
                >
                  <form
                    className="grid gap-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = e.currentTarget;
                      const password = String(
                        new FormData(form).get("password") ?? "",
                      );
                      form.reset();
                      void run(async () =>
                        sheet(
                          (
                            await request<RecoverySheet>(
                              "/backup/recovery",
                              "POST",
                              { password },
                            )
                          ).data.recovery_key,
                        ),
                      );
                    }}
                  >
                    <FieldRow id="recovery-password" label="Your password">
                      <PasswordInput
                        id="recovery-password"
                        name="password"
                        required
                        autoComplete="current-password"
                        className="max-w-xs"
                      />
                    </FieldRow>
                    <div>
                      <Button type="submit" variant="outline">
                        Print recovery sheet
                      </Button>
                    </div>
                  </form>
                </Section>
              )}
              {admin && (
                <Section
                  title="Restore from a backup"
                  id="restore-title"
                  description="Choose a .thalas archive and enter its recovery key. Thalas checks the archive first; applying it replaces this computer's records and files, after a safety copy."
                >
                  <form
                    className="grid gap-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = e.currentTarget;
                      const importReview =
                        (e.nativeEvent as SubmitEvent).submitter?.getAttribute(
                          "value",
                        ) === "review";
                      // Typed as printed: groups of four with spaces, any case.
                      const key = String(new FormData(form).get("key") ?? "")
                        .replace(/[\s-]+/g, "")
                        .toLowerCase();
                      form.reset();
                      void run(async () => {
                        verify("");
                        const j = await request<Job>(
                          "/restores/verify",
                          "POST",
                          {
                            recovery_key: key,
                            import_review: importReview,
                            selection_token: await pick("restore"),
                          },
                        );
                        setReviewJob(importReview ? j.data.id : "");
                        verify(j.data.id);
                        last(j.data.id);
                      });
                    }}
                  >
                    <FieldRow
                      id="restore-key"
                      label="Recovery key of the archive"
                    >
                      <Input
                        id="restore-key"
                        name="key"
                        type="password"
                        required
                        autoComplete="off"
                        className="max-w-md"
                      />
                    </FieldRow>
                    <div>
                      <Button type="submit" variant="outline">
                        Choose archive and check it
                      </Button>
                      {canImport && (
                        <Button type="submit" variant="outline" value="review">
                          Check a Thalas Review backup for import
                        </Button>
                      )}
                    </div>
                  </form>
                  {refused && (
                    <Note tone="danger" className="border-t pt-4">
                      {importing
                        ? "Choose a backup marked Thalas Review."
                        : canImport
                          ? "For synthetic Thalas Review records, enter the recovery key again and choose Check a Thalas Review backup for import."
                          : "This backup belongs to a different edition and cannot be restored here."}
                    </Note>
                  )}
                  {selected && (
                    <form
                      className="grid gap-3 border-t pt-4"
                      onSubmit={(e) => {
                        e.preventDefault();
                        confirmReplace(true);
                      }}
                    >
                      <Note tone="ok">
                        {importing
                          ? "Review backup verified. Import replaces records, files and user accounts. You will need the Review administrator login. Your Standard licence and recovery key stay on this computer."
                          : "The archive was checked and can be restored."}
                      </Note>
                      {selected.error_code === "EDITION_UNKNOWN" && (
                        <Note tone="warn">
                          This backup was made by an older version that did not
                          record whether it came from Thalas or Thalas Review.
                          Restore it only if it came from this clinic.
                        </Note>
                      )}
                      <div>
                        <Button type="submit" variant="danger">
                          {importing
                            ? "Import Review records"
                            : "Apply restore"}
                        </Button>
                      </div>
                    </form>
                  )}
                </Section>
              )}
              {licence}
            </div>
          </div>
        )}
        {backups && admin && (
          <Fold
            id="destinations-title"
            title="Backup destinations"
            description="Where backups are saved besides this computer: a folder of your choice, a sync folder, or cloud storage."
          >
            <div className="grid gap-3">
              <h3 className="text-sm font-semibold">Folders</h3>
              <p className="text-sm text-muted-foreground">
                A USB drive is chosen each time you back up to it. Cloud storage
                is {status?.cloud_configured ? "connected" : "not connected"}.
                The sync folder is{" "}
                {status?.sync_configured ? "connected" : "not connected"}.
              </p>
              <div className="flex flex-wrap gap-2">
                {(["local", "sync_folder"] as const).map((target) => (
                  <Button
                    key={target}
                    variant="outline"
                    onClick={() =>
                      run(async () => {
                        show(
                          (
                            await request<BackupStatus>(
                              "/backup/configure",
                              "POST",
                              { target, selection_token: await pick(target) },
                            )
                          ).data,
                        );
                        toast.success(
                          target === "local"
                            ? "Backup folder saved"
                            : "Sync folder saved",
                        );
                      })
                    }
                  >
                    {target === "local"
                      ? "Choose backup folder"
                      : "Choose sync folder"}
                  </Button>
                ))}
              </div>
            </div>
            <form
              className="grid gap-3 border-t pt-5"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const f = new FormData(form);
                void run(async () => {
                  await request("/backup/configure", "POST", {
                    target: "cloud",
                    ...Object.fromEntries(f),
                  });
                  form.reset();
                  toast.success("Cloud storage connected");
                });
              }}
            >
              <h3 className="text-sm font-semibold">Cloud storage (R2)</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <FieldRow id="r2-account" label="Account ID">
                  <Input
                    id="r2-account"
                    name="account"
                    required
                    className="max-w-xs"
                  />
                </FieldRow>
                <FieldRow id="r2-bucket" label="Bucket">
                  <Input
                    id="r2-bucket"
                    name="bucket"
                    required
                    className="max-w-xs"
                  />
                </FieldRow>
                <FieldRow id="r2-access" label="Access key">
                  <Input
                    id="r2-access"
                    name="access"
                    type="password"
                    required
                    autoComplete="off"
                    className="max-w-xs"
                  />
                </FieldRow>
                <FieldRow id="r2-secret" label="Secret key">
                  <Input
                    id="r2-secret"
                    name="secret"
                    type="password"
                    required
                    autoComplete="off"
                    className="max-w-xs"
                  />
                </FieldRow>
              </div>
              <div>
                <Button type="submit" variant="outline">
                  Save cloud storage details
                </Button>
              </div>
            </form>
            <div className="grid gap-3 border-t pt-5">
              <h3 className="text-sm font-semibold">Disconnect</h3>
              <p className="text-sm text-muted-foreground">
                Backups already saved there stay where they are.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="subtleDanger"
                  disabled={!status?.cloud_configured}
                  onClick={() => askDisconnect("disconnect_cloud")}
                >
                  Disconnect cloud backup
                </Button>
                <Button
                  variant="subtleDanger"
                  disabled={!status?.sync_configured}
                  onClick={() => askDisconnect("disconnect_sync")}
                >
                  Disconnect sync folder
                </Button>
              </div>
            </div>
          </Fold>
        )}
        {backups && admin && (
          <Fold
            id="leftovers-title"
            title="Copies kept after updates and restores"
            description="See and remove old copies of the records that updates and restores leave on this computer, and check the data folder."
          >
            <Leftovers busy={busy} />
            <div className="border-t pt-5">
              <RecoveryInventory busy={busy} />
            </div>
          </Fold>
        )}
        {!emergency && admin && (
          <Fold
            id="diagnostics-title"
            title="Support diagnostics"
            description="Let a support person see the app version, a health check and how many backups are waiting, for 15 minutes. It holds no patient, donor, staff or money records."
          >
            {!consent ? (
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void run(async () => {
                    const c = await request<Consent>(
                      "/support/sessions",
                      "POST",
                      {
                        consent_ref: String(f.get("consent_ref") ?? "").trim(),
                        operator: String(f.get("operator") ?? "").trim(),
                        scope: "diagnostics",
                        expires_at: new Date(Date.now() + 900000).toISOString(),
                      },
                    );
                    allow(c.data);
                    report(
                      (await request<Diagnostics>("/support/diagnostics")).data,
                    );
                  });
                }}
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <FieldRow
                    id="consent-ref"
                    label="Consent reference"
                    hint="For example the support ticket number."
                  >
                    <Input
                      id="consent-ref"
                      name="consent_ref"
                      required
                      className="max-w-xs"
                    />
                  </FieldRow>
                  <FieldRow
                    id="consent-operator"
                    label="Support person"
                    hint="Their name, as it should appear in the audit log."
                  >
                    <Input
                      id="consent-operator"
                      name="operator"
                      required
                      className="max-w-xs"
                    />
                  </FieldRow>
                </div>
                <div>
                  <Button type="submit" variant="outline">
                    Allow diagnostics for 15 minutes
                  </Button>
                </div>
              </form>
            ) : (
              <div className="grid gap-3">
                <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                  <dt className="text-muted-foreground">Version</dt>
                  <dd>{health?.version}</dd>
                  <dt className="text-muted-foreground">Health check</dt>
                  <dd>{health?.health}</dd>
                  <dt className="text-muted-foreground">Backups waiting</dt>
                  <dd className="tabular-nums">
                    {health?.backup_status.pending}
                  </dd>
                  <dt className="text-muted-foreground">Allowed until</dt>
                  <dd className="tabular-nums">
                    {formatDateTime(consent.expires_at)}
                  </dd>
                </dl>
                <div>
                  <Button
                    variant="outline"
                    onClick={() =>
                      run(async () => {
                        await request(
                          "/support/sessions/" + consent.id + "/end",
                          "POST",
                          { reason: "Operator ended support" },
                        );
                        allow(undefined);
                        report(undefined);
                      })
                    }
                  >
                    End diagnostics access
                  </Button>
                </div>
              </div>
            )}
          </Fold>
        )}
      </fieldset>
      <ConfirmDialog
        open={!!disconnect}
        onOpenChange={(o) => !o && askDisconnect(undefined)}
        destructive
        busy={busy}
        title={
          disconnect === "disconnect_cloud"
            ? "Disconnect cloud backup?"
            : "Disconnect the sync folder?"
        }
        description="New backups stop going there. Backups already saved there are not deleted."
        confirmLabel="Disconnect"
        onConfirm={() =>
          run(async () => {
            const target = disconnect;
            await request("/backup/configure", "POST", { target });
            askDisconnect(undefined);
            toast.success(
              target === "disconnect_cloud"
                ? "Cloud backup disconnected"
                : "Sync folder disconnected",
            );
          })
        }
      />
      <ConfirmDialog
        open={replace}
        onOpenChange={confirmReplace}
        destructive
        busy={busy}
        title={
          importing
            ? "Replace this clinic with Review test records?"
            : "Apply the restore now?"
        }
        description={
          importing
            ? "Use synthetic records only. After a safety copy, Thalas replaces all records, files and accounts, then restarts. Unsaved work will be lost. Sign in with the Review administrator account."
            : "Thalas makes a safety copy, replaces this computer's records and files with the checked archive, and restarts. Anyone signed in loses unsaved work."
        }
        confirmLabel={
          importing ? "Replace with Review records" : "Apply restore"
        }
        onConfirm={() =>
          run(async () => {
            if (!selected) return;
            await request(
              "/restores/" + selected.id + "/apply",
              "POST",
              { confirmation: true, import_review: importing },
              selected.updated_at,
            );
            confirmReplace(false);
            tell("Restarting after the safety copy.");
          })
        }
      />
      {paper && (
        <RecoveryKeySheet
          recoveryKey={paper}
          organisation={info?.organization ?? ""}
          close={() => sheet("")}
        />
      )}
    </div>
  );
}
