import {
  AlertTriangle,
  Clock,
  CalendarDays,
  Bell,
  Package,
  HeartPulse,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../../shared/ui/button";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { field, today, val } from "../../../shared/ui/Care";
import { request, all } from "../../../shared/api/client";
import {
  type Access,
  can,
  edit,
  useRows,
  Output,
  Area,
  groups,
  query,
  Select,
} from "../../../shared/ui/Operations";
import { empty } from "../../../shared/ui/Operations";
import type { AlertRow } from "../../../shared/api/generated";
import { supportPackages } from "../../../shared/ui/vocab";
const queueTitles: Record<string, string> = {
  transfusion: "Transfusions",
  consultation: "Consultations",
  lab: "Lab Tests",
  stock: "Medicine Stock",
};
/** Bucket headers and their accent: red needs action now, amber soon, teal is on the horizon. */
const bucketTitles: Record<string, [title: string, tone: string]> = {
  overdue: ["Overdue", "red"],
  today: ["Due Today", "amber"],
  next_7: ["Next 7 Days", "teal"],
  expired: ["Expired", "red"],
  low: ["Low Stock", "amber"],
  expiring: ["Expiring Soon", "teal"],
};
/** A bucket a newer server adds still renders instead of breaking the screen. */
const bucket = (name: string) => bucketTitles[name] ?? ["Other", "teal"];
export function Queues({ p, target }: { p: Access; target?: string }) {
  const available = (
    [
      ["transfusion", "transfusions"],
      ["consultation", "consultations"],
      ["lab", "labs"],
      ["stock", "medicines"],
    ] as const
  ).filter(([, m]) => can(p, m));
  const [queue, select] = useState<string>(""),
    [area, set] = useState(empty),
    [support, filter] = useState(""),
    [row, choose] = useState<AlertRow>(),
    [mode, open] = useState("");
  const { rows, error, refresh } = useRows<AlertRow>(
    "/alerts" + query({ ...area, support }),
  );
  const [severity, pick] = useState(3);
  useEffect(() => {
    if (target && rows.length) {
      const el = document.getElementById(target);
      el?.focus();
      el?.scrollIntoView({ block: "center" });
    }
  }, [target, rows]);
  const icons = [AlertTriangle, Clock, CalendarDays, Bell];
  const levels = [
    ["overdue", "expired"],
    ["today", "low"],
    ["next_7", "expiring"],
  ];
  const titles = [
    "Critical / Overdue & Expired",
    "Due Today / Low Stock",
    "Upcoming (7d) / Expiring (60d)",
    "Total Active Alerts",
  ];
  const kind = (x: AlertRow) =>
    x.patient_id
      ? x.source.kind === "lab_order"
        ? "lab"
        : x.source.kind
      : "stock";
  const filtered = rows.filter((x) => !queue || kind(x) === queue);
  const other = [
    ...new Set(
      filtered
        .map((x) => x.bucket)
        .filter((name) => !levels.some((level) => level.includes(name))),
    ),
  ];
  if (other.length) levels.push(other);
  const source = (x: AlertRow) =>
    available.find(([q]) => q === kind(x))?.[1] ?? "";
  return (
    <>
      <h1>Alerts & Reminders</h1>
      <div className="metrics">
        {titles.map((t, i) => (
          <button key={t} aria-pressed={severity === i} onClick={() => pick(i)}>
            {icons.map((Icon, n) =>
              i === n ? <Icon key={n} size={19} /> : null,
            )}
            {t}
            <strong>
              {i === 3
                ? filtered.length
                : filtered.filter((x) => levels[i].includes(x.bucket)).length}
            </strong>
          </button>
        ))}
      </div>
      <div
        className="flex flex-wrap items-end gap-2 my-3"
        role="tablist"
        aria-label="Alert queues"
      >
        <Button
          role="tab"
          aria-selected={!queue}
          variant={queue ? "outline" : "default"}
          onClick={() => select("")}
        >
          All Alerts ({rows.length})
        </Button>
        {available.map(([q]) => (
          <Button
            key={q}
            role="tab"
            aria-selected={queue === q}
            variant={queue === q ? "default" : "outline"}
            onClick={() => select(q)}
          >
            {queueTitles[q]} ({rows.filter((x) => kind(x) === q).length})
          </Button>
        ))}
      </div>
      {queue !== "stock" && (
        <div className="flex flex-wrap gap-3">
          {can(p, "locations") && <Area value={area} change={set} />}
          <Select
            label="Support"
            name="support"
            items={supportPackages}
            value={support}
            change={filter}
            blank="All children"
          />
        </div>
      )}
      {error}
      {levels.map((level, i) =>
        severity !== 3 && severity !== i ? null : (
          <section
            className={"panel my-3 p-4 bucket bucket-" + bucket(level[0])[1]}
            key={i}
          >
            <h3>
              {i === 3 ? "Other alerts" : titles[i]}{" "}
              <span>
                ({filtered.filter((x) => level.includes(x.bucket)).length})
              </span>
            </h3>
            {!filtered.some((x) => level.includes(x.bucket)) && (
              <small>All clear</small>
            )}
            {filtered
              .filter((x) => level.includes(x.bucket))
              .map((x) => (
                <div
                  tabIndex={-1}
                  id={"alerts/" + kind(x) + "/" + x.source.id}
                  className={"event alert-row " + bucket(x.bucket)[1]}
                  key={x.source.id}
                >
                  {x.patient_id ? (
                    <HeartPulse size={18} />
                  ) : (
                    <Package size={18} />
                  )}
                  <span className="badge">
                    {bucket(x.bucket)[0]}{" "}
                    {x.due_on && x.bucket !== "today"
                      ? Math.abs(
                          (Date.parse(x.due_on) - Date.parse(today())) /
                            86400000,
                        ) + "d"
                      : ""}
                  </span>{" "}
                  {queueTitles[kind(x)]}: <strong>{x.summary}</strong>
                  {x.due_on && <p>Due {x.due_on}</p>}
                  {!x.patient_id && (
                    <>
                      <Button
                        variant="outline"
                        onClick={() =>
                          window.dispatchEvent(new CustomEvent("open-stock"))
                        }
                      >
                        View Stock
                      </Button>
                      {edit(p, "medicines") && (
                        <Button
                          onClick={() =>
                            window.dispatchEvent(
                              new CustomEvent("open-stock", {
                                detail: x.medicine_id,
                              }),
                            )
                          }
                        >
                          Receive Stock
                        </Button>
                      )}
                    </>
                  )}
                  {x.patient_id && can(p, "profile") && (
                    <Button
                      onClick={() =>
                        window.dispatchEvent(
                          new CustomEvent("open-patient", {
                            detail: x.patient_id,
                          }),
                        )
                      }
                    >
                      Open Profile
                    </Button>
                  )}
                  {x.patient_id && (
                    <>
                      <div className="flex gap-2 flex-wrap">
                        {edit(p, "alerts") &&
                          ["contact", "reschedule"].map((m) =>
                            m === "contact" || edit(p, source(x)) ? (
                              <Button
                                variant="outline"
                                key={m}
                                onClick={() => {
                                  choose(x);
                                  open(m);
                                }}
                              >
                                {m === "contact"
                                  ? "Parent contacted"
                                  : "Reschedule"}
                              </Button>
                            ) : null,
                          )}
                        <Output
                          template="reminder"
                          label="Copy WhatsApp"
                          id={x.source.id}
                          filters={{ queue: kind(x) }}
                          text
                        />
                      </div>
                      {x.contacts.map((r) => (
                        <p key={r.id}>
                          Contacted {new Date(r.contacted_at).toLocaleString()}:{" "}
                          {r.notes}
                        </p>
                      ))}
                    </>
                  )}
                </div>
              ))}
          </section>
        ),
      )}
      {row && (
        <FormSheet
          title={row.summary}
          close={() => choose(undefined)}
          save={async (f) => {
            await request(
              "/alerts/" + mode,
              "POST",
              {
                source: row.source,
                ...(mode === "contact"
                  ? { notes: val(f, "notes") }
                  : { due_on: val(f, "due_on"), reason: val(f, "reason") }),
              },
              row.updated_at,
              val(f, "submission_id"),
            );
            choose(undefined);
            refresh();
          }}
        >
          {mode === "contact" ? (
            field("notes", "Contact notes", "text", true)
          ) : (
            <>
              {field("due_on", "New date", "date", false, row.due_on)}
              {field("reason", "Reason")}
            </>
          )}
        </FormSheet>
      )}
    </>
  );
}
