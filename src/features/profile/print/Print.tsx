import { Seal, useEmergency } from "../../../shared/ui/License";
import { genders, labelOf, lifecycles } from "../../../shared/ui/vocab";
import { IssueLog } from "../../medicines";
import { AidLog } from "../../aid";
import { LabLog } from "../../labs";
import { VisitLog } from "../../consultations";
import { BloodLog } from "../../transfusions";
import { useEffect, useRef, useState } from "react";
import { request } from "../../../shared/api/client";
import type { Output } from "../../../shared/api/generated";
import { Button } from "../../../shared/ui/button";
import { Preview } from "../../../shared/ui/Operations";
import { documentLabel } from "../../../shared/ui/Gallery";
import { formatCnic, badges, Details, History } from "../components/Details";
/** A print asked for from elsewhere (the profile's More menu); `n` changes per request. */
export type PrintRun = {
  kind: "file" | "log" | "slip";
  from?: string;
  to?: string;
  n: number;
};
export function Print({
  id,
  photo,
  slip,
  blood,
  run,
  inline = true,
}: {
  id: string;
  photo?: string;
  slip: boolean;
  blood: boolean;
  /** When set, the inline print panel is hidden and each new run opens its preview. */
  run?: PrintRun;
  /** False when a menu starts every print, so the inline date panel never shows. */
  inline?: boolean;
}) {
  const [from, a] = useState(""),
    [to, b] = useState(""),
    [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [job, set] = useState<{ result: Output; short: boolean; log: boolean }>(),
    trigger = useRef<Element | null>(null);
  const emergency = useEmergency();
  useEffect(() => {
    if (run && !emergency)
      void print(run.kind === "slip", run.kind === "log", run);
  }, [run?.n]);
  if (emergency) return null;
  async function print(
    short: boolean,
    log = false,
    range?: { from?: string; to?: string },
  ) {
    const start = range ? range.from || "" : from,
      end = range ? range.to || "" : to;
    // The button is disabled while loading, which drops focus; remember it.
    trigger.current = document.activeElement;
    wait(true);
    fail("");
    try {
      const r = await request<Output>(
        "/outputs/" +
          (log
            ? "transfusion-log"
            : short
              ? "registration-slip"
              : "patient-file"),
        "POST",
        {
          id,
          format: "a4",
          from: short ? null : start || null,
          to: short ? null : end || null,
        },
      );
      set({ result: r.data, short, log });
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const p = job?.result.sections,
    c = p?.patient;
  const dates = [
    ...(p?.activity.map((x) => x.date) ?? []),
    ...(p?.history.map((x) => x.effective_on) ?? []),
    ...(p?.documents.map((x) => x.created_at.slice(0, 10)) ?? []),
    ...(p?.transfusions?.map((x) => x.performed_on ?? x.due_on ?? "") ?? []),
  ]
    .filter(Boolean)
    .sort();
  return (
    <>
      {run && error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
      {inline && !run && (
        <details className="panel p-4 my-4">
          <summary className="cursor-pointer font-semibold">
            Print / Save PDF
          </summary>
          <p>Dates filter the file history. Current details remain visible.</p>
          <div className="flex gap-3 items-end flex-wrap">
            <label>
              From
              <input
                type="date"
                value={from}
                onChange={(e) => a(e.target.value)}
              />
            </label>
            <label>
              Through
              <input
                type="date"
                value={to}
                min={from}
                onChange={(e) => b(e.target.value)}
              />
            </label>
            <Button disabled={busy} onClick={() => print(false)}>
              Complete file
            </Button>
            {blood && (
              <Button disabled={busy} onClick={() => print(false, true)}>
                Transfusion log
              </Button>
            )}
            {slip && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => print(true)}
              >
                Registration slip
              </Button>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
        </details>
      )}
      {job && p && c && (
        <Preview
          label={
            (job.log
              ? "Transfusion log"
              : job.short
                ? "Registration slip"
                : "Complete file") + " preview"
          }
          close={() => set(undefined)}
          opener={trigger.current}
        >
          <div className="flex gap-2 justify-center mb-4 print:hidden">
            <Button variant="outline" onClick={() => set(undefined)}>
              Back to profile
            </Button>
            <Button onClick={() => window.print()}>Print A4</Button>
          </div>
          <article className="paper">
            <table className="w-full table-fixed">
              <thead>
                <tr>
                  <td>
                    <header>
                      <strong>
                        <Seal />
                        {job.result.branding}, {c.reg_no}
                      </strong>
                      <span>{job.result.as_of}</span>
                    </header>
                  </td>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <h2>
                      {job.log
                        ? "Transfusion log"
                        : job.short
                          ? "Registration slip"
                          : "Complete patient file"}
                    </h2>
                    {!job.short && (
                      <p>
                        History:{" "}
                        {dates.length
                          ? dates[0] + " – " + dates.at(-1)
                          : "No records in this period"}
                      </p>
                    )}
                    {photo && (
                      <img
                        src={photo}
                        alt="Child"
                        className="float-right w-24 h-28 object-cover"
                      />
                    )}
                    <h3>
                      {c.full_name} ({c.reg_no})
                    </h3>
                    <p>
                      Born {c.dob}, {labelOf(genders, c.gender)}, blood group{" "}
                      {c.blood_group}, {labelOf(lifecycles, c.lifecycle_status)}
                    </p>
                    {job.log ? (
                      <BloodLog p={p} />
                    ) : (
                      <>
                        <p>
                          {c.phone}. {c.address}, {p.area}
                        </p>
                        {job.short && (
                          <p>
                            Father’s Name:{" "}
                            {job.result.father_name ?? "Not recorded"}
                            <br />
                            CNIC: {formatCnic(job.result.father_cnic)}
                            <br />
                            B-Form: {c.b_form ?? "Not recorded"}
                          </p>
                        )}
                        <p>{c.diagnosis}</p>
                        <strong>
                          {badges(p.support).join(", ") ||
                            "No current entitlements"}
                        </strong>
                        {p.warnings.map((w) => (
                          <p key={w}>{w}</p>
                        ))}
                        {job.short ? (
                          <footer className="mt-20 border-t pt-3">
                            Authorized signature ____________________
                          </footer>
                        ) : (
                          <>
                            <h3>Child and medical history</h3>
                            <Details record={c} />
                            {p.family && (
                              <>
                                <h3>Household</h3>
                                <Details record={p.family} />
                                <p>
                                  <strong>Linked Siblings</strong>
                                  <br />
                                  {p.siblings
                                    .map((x) => x.reg_no + " " + x.full_name)
                                    .join(", ")}
                                </p>
                              </>
                            )}
                            <h3>Support history</h3>
                            <History items={p.history} />
                            <h3>Activity</h3>
                            {p.activity.map((x, i) => (
                              <p key={i}>
                                {x.date}: {x.event} by {x.actor}
                              </p>
                            ))}
                            <h3>Document index</h3>
                            {!p.documents.length && (
                              <p>No documents in this period.</p>
                            )}
                            {p.documents.map((x) => (
                              <p key={x.id}>
                                {x.original_name || documentLabel(x)}:{" "}
                                {documentLabel(x)},{" "}
                                {new Date(x.created_at).toLocaleDateString()},{" "}
                                {x.mime
                                  .split("/")
                                  .pop()
                                  ?.toUpperCase()
                                  .replace("JPEG", "JPG")}
                              </p>
                            ))}
                          </>
                        )}
                        {!job.short && (
                          <>
                            {p.transfusions && (
                              <>
                                <h3>Transfusions</h3>
                                <BloodLog p={p} />
                                {!p.transfusions.length && (
                                  <p>No transfusions in this period.</p>
                                )}
                              </>
                            )}
                            {p.reports && (
                              <>
                                <h3>Lab reports</h3>
                                <LabLog p={p} />
                                {!p.reports.length && (
                                  <p>No lab reports in this period.</p>
                                )}
                              </>
                            )}
                            {p.issues && (
                              <>
                                <h3>Medicines</h3>
                                <IssueLog p={p} />
                                {!p.issues.length && (
                                  <p>No medicines in this period.</p>
                                )}
                              </>
                            )}
                            {p.assistance && (
                              <>
                                <h3>Financial assistance</h3>
                                <AidLog p={p} />
                                {!p.assistance.length && (
                                  <p>No financial assistance in this period.</p>
                                )}
                              </>
                            )}
                            {p.consultations && (
                              <>
                                <h3>Checkups</h3>
                                <VisitLog p={p} />
                                {!p.consultations.length && (
                                  <p>No checkups in this period.</p>
                                )}
                              </>
                            )}
                          </>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </article>
        </Preview>
      )}
    </>
  );
}
