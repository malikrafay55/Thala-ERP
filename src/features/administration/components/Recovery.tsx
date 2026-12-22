import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { request } from "../../../shared/api/client";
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
import { Copy } from "lucide-react";
import { field, val } from "../../../shared/ui/Care";
import { Seal, useEmergency } from "../../../shared/ui/License";
import { Preview } from "../../../shared/ui/Operations";
export function Recovery({ admin, write }: { admin: boolean; write: boolean }) {
  const [info, set] = useState<License>(),
    [status, show] = useState<BackupStatus>(),
    [jobs, list] = useState<Job[]>([]),
    [code, activation] = useState(""),
    [message, tell] = useState(""),
    [busy, wait] = useState(false),
    [paper, sheet] = useState(""),
    [ready, verify] = useState(""),
    [consent, allow] = useState<Consent>(),
    [health, report] = useState<Diagnostics>(),
    [latest, last] = useState("");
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
    const tick = () => poll().catch((e) => tell(e.message));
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
  return (
    <fieldset disabled={busy} className="grid gap-4 min-w-0">
      {message && <p role="status">{message}</p>}
      {review || unconfigured ? (
        <div className="panel p-4">
          <h2>{review ? "Thalas Review" : "Activation unavailable"}</h2>
          <p>
            {review
              ? "No activation is needed. Use synthetic data and test backups only."
              : "This copy cannot verify a license. Ask your provider for a configured build or use Thalas Review for testing."}
          </p>
        </div>
      ) : (
        <div className="panel p-4">
          <h2>License: {info?.mode?.replaceAll("_", " ")}</h2>
          <p>
            {info?.organization}. {info?.grace_remaining_days} days offline
            remaining.{" "}
            {info?.renewal_on
              ? "Renewal on " + info.renewal_on + "."
              : "No renewal date set."}
          </p>
          {admin && (
            <>
              <div className="request-code" id="activation">
                <label htmlFor="activation-code">Activation request code</label>
                <div>
                  <code id="activation-code" className="select-all break-all">
                    {code || "—"}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!code}
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(code)
                        .then(() =>
                          tell(
                            "Request code copied. Send it to your provider.",
                          ),
                        )
                        .catch(() =>
                          tell(
                            "Copy failed. Select the code and copy it manually.",
                          ),
                        )
                    }
                  >
                    <Copy size={15} aria-hidden />
                    Copy Request Code
                  </Button>
                </div>
              </div>
              <label>
                Import signed license
                <input
                  type="file"
                  accept=".lic"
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
              </label>
              <Button
                onClick={() =>
                  run(async () => {
                    await request("/license/refresh", "POST");
                    location.reload();
                  })
                }
              >
                Refresh license
              </Button>
            </>
          )}
        </div>
      )}
      {!emergency && write && (
        <div className="recovery-grid">
          <section className="panel p-4">
            <h2>Encrypted backups</h2>
            <p>
              Last local backup:{" "}
              {status?.local_at
                ? new Date(status.local_at).toLocaleString()
                : "None"}
              <br />
              Last cloud backup:{" "}
              {status?.cloud_at
                ? new Date(status.cloud_at).toLocaleString()
                : "None"}
            </p>
            <p>
              {status?.secondary
                ? "Selected local folder."
                : "App data folder."}{" "}
              Keep the objects folder with each .thalas archive.
            </p>
            <div className="flex flex-wrap gap-3 my-4">
              {[
                "local",
                "usb",
                ...(status?.cloud_configured ? ["cloud"] : []),
                ...(status?.sync_configured ? ["sync_folder"] : []),
              ].map((target) => (
                <Button
                  key={target}
                  onClick={() =>
                    run(async () => {
                      const r = await request<Job>("/backups", "POST", {
                        target,
                        selection_token:
                          target === "usb" ? await pick(target) : null,
                      });
                      last(r.data.id);
                      tell("Backup queued");
                    })
                  }
                >
                  ↓ Back up to{" "}
                  {target === "usb"
                    ? "USB"
                    : target === "local"
                      ? "Local"
                      : target.replace("_", " ")}
                </Button>
              ))}
            </div>
            {admin && (
              <details>
                <summary>Backup destinations</summary>
                <p>
                  USB folder chosen at backup time. Cloud R2{" "}
                  {status?.cloud_configured ? "connected" : "not configured"}
                </p>
                {["local", "sync_folder"].map((target) => (
                  <Button
                    key={target}
                    onClick={() =>
                      run(async () =>
                        show(
                          (
                            await request<BackupStatus>(
                              "/backup/configure",
                              "POST",
                              { target, selection_token: await pick(target) },
                            )
                          ).data,
                        ),
                      )
                    }
                  >
                    {target === "local"
                      ? "Choose local folder"
                      : "Choose sync folder"}
                  </Button>
                ))}
                <form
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
                      tell("R2 configured");
                    });
                  }}
                >
                  {field("account", "R2 account ID")}
                  {field("bucket", "Bucket")}
                  {field("access", "Access key", "password")}
                  {field("secret", "Secret key", "password")}
                  <Button>Save R2 credentials</Button>
                </form>
                {["disconnect_cloud", "disconnect_sync"].map((target) => (
                  <Button
                    key={target}
                    onClick={() =>
                      run(async () => {
                        await request("/backup/configure", "POST", { target });
                        tell("Disconnected");
                      })
                    }
                  >
                    {target.replace("_", " ")}
                  </Button>
                ))}
              </details>
            )}
            <h3>Recent Backups</h3>
            <div className="scroll-table">
              <table>
                <thead>
                  <tr>
                    <th>Date & Time</th>
                    <th>Destination</th>
                    <th>Operation</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((j) => (
                    <tr key={j.id}>
                      <td>{new Date(j.created_at).toLocaleString()}</td>
                      <td className="capitalize">
                        {j.target.replaceAll("_", " ")}
                      </td>
                      <td className="capitalize">
                        {j.operation.replaceAll("_", " ")}
                      </td>
                      <td>
                        <span className="badge capitalize">{j.status}</span>
                        {j.error_code && " Check destination or archive"}
                        {j.retries > 0 && " Retries " + j.retries}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          {admin && (
            <div className="grid gap-4">
              <section className="panel p-4">
                <h2>Encryption Recovery Key</h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    e.currentTarget.reset();
                    void run(async () =>
                      sheet(
                        (
                          await request<RecoverySheet>(
                            "/backup/recovery",
                            "POST",
                            { password: val(f, "password") },
                          )
                        ).data.recovery_key,
                      ),
                    );
                  }}
                >
                  {field(
                    "password",
                    "Confirm password to print recovery key",
                    "password",
                  )}
                  <Button>Print Recovery Sheet</Button>
                </form>
                {paper &&
                  createPortal(
                    <Preview label="Recovery key sheet" close={() => sheet("")}>
                      <div className="print:hidden">
                        <Button onClick={() => window.print()}>
                          Print recovery key
                        </Button>
                        <Button onClick={() => sheet("")}>Close sheet</Button>
                      </div>
                      <article className="paper">
                        <header>
                          <Seal />
                          {info?.organization}
                        </header>
                        <h2>Backup recovery key</h2>
                        <p className="break-all font-mono">{paper}</p>Keep this
                        sheet locked away separately from your backups. Anyone
                        with this key and the archive can read its contents.
                      </article>
                    </Preview>,
                    document.querySelector("main")!,
                  )}
              </section>
              <section className="panel p-4">
                <h2>Restore from Backup — Super Admin Only</h2>
                <p className="notice">
                  After verification, applying a restore replaces the current
                  database and media.
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    e.currentTarget.reset();
                    void run(async () => {
                      verify("");
                      const j = await request<Job>("/restores/verify", "POST", {
                        recovery_key: val(f, "key"),
                        selection_token: await pick("restore"),
                      });
                      verify(j.data.id);
                      last(j.data.id);
                    });
                  }}
                >
                  {field("key", "Recovery key for restore", "password")}
                  <Button>Choose archive and verify</Button>
                </form>
                {selected && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        await request(
                          "/restores/" + selected.id + "/apply",
                          "POST",
                          { confirmation: true },
                          selected.updated_at,
                        );
                        tell("Restarting after safety backup");
                      });
                    }}
                  >
                    <label>
                      <input type="checkbox" required /> Replace this database
                      and media with the verified copy and restart.
                    </label>
                    <Button variant="danger">Apply restore</Button>
                  </form>
                )}
              </section>
            </div>
          )}
        </div>
      )}
      {!emergency && admin && (
        <details className="panel p-4">
          <summary>Support diagnostics</summary>
          {!consent ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void run(async () => {
                  const c = await request<Consent>(
                    "/support/sessions",
                    "POST",
                    {
                      consent_ref: val(f, "consent_ref"),
                      operator: val(f, "operator"),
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
              {field("consent_ref", "Consent reference")}
              {field("operator", "Operator")}
              <Button>Allow local diagnostics for 15 minutes</Button>
            </form>
          ) : (
            <>
              <p>
                Version {health?.version}, {health?.health}. Pending backups:{" "}
                {health?.backup_status.pending}
              </p>
              <Button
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
                End consent
              </Button>
            </>
          )}
        </details>
      )}
    </fieldset>
  );
}
