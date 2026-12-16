import { useEffect, useState } from "react";
import { Button } from "../../../shared/ui/button";
import { Drawer, field, today, val } from "../../../shared/ui/Care";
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
export function Queues({ p }: { p: Access }) {
  const available = (
    [
      ["transfusion", "transfusions"],
      ["consultation", "consultations"],
      ["lab", "labs"],
      ["stock", "medicines"],
    ] as const
  ).filter(([, m]) => can(p, m));
  const [queue, select] = useState<string>(available[0]?.[0] ?? ""),
    [area, set] = useState(empty),
    [support, filter] = useState(""),
    [row, choose] = useState<AlertRow>(),
    [mode, open] = useState("");
  const { rows, error, refresh } = useRows<AlertRow>(
    "/alerts" + query({ queue, ...area, support }),
  );
  const source = available.find(([x]) => x === queue)?.[1];
  return (
    <>
      <h1>Alerts & reminders</h1>
      <div className="flex flex-wrap items-end gap-2 my-3">
        {available.map(([q]) => (
          <Button
            key={q}
            variant={queue === q ? "default" : "outline"}
            onClick={() => select(q)}
          >
            {q}
          </Button>
        ))}
      </div>
      {queue !== "stock" && (
        <div className="flex flex-wrap gap-3">
          {can(p, "locations") && <Area value={area} change={set} />}
          <Select
            label="Support"
            name="support"
            items={[
              "free_medicines",
              "free_lab_tests",
              "blood_transfusion_support",
              "financial_assistance",
            ]}
            value={support}
            change={filter}
            blank="All children"
          />
        </div>
      )}
      {error}
      {(queue === "stock"
        ? ["low", "expired", "expiring"]
        : ["overdue", "today", "next_7"]
      ).map((k) => (
        <section className="panel my-3 p-4" key={k}>
          <h3>
            {k.replace("_", " ")} · {rows.filter((x) => x.bucket === k).length}
          </h3>
          {rows
            .filter((x) => x.bucket === k)
            .map((x) => (
              <div className="event" key={x.source.id}>
                <strong>
                  {x.summary} · {x.due_on}
                </strong>
                {x.patient_id && (
                  <>
                    <div className="flex gap-2 flex-wrap">
                      {edit(p, "alerts") &&
                        ["contact", "reschedule"].map((m) =>
                          m === "contact" || (source && edit(p, source)) ? (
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
                        label="Copy reminder"
                        id={x.source.id}
                        filters={{ queue }}
                        text
                      />
                    </div>
                    {x.contacts.map((r) => (
                      <p key={r.id}>
                        Contacted {new Date(r.contacted_at).toLocaleString()} ·{" "}
                        {r.notes}
                      </p>
                    ))}
                  </>
                )}
              </div>
            ))}
        </section>
      ))}
      {row && (
        <Drawer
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
        </Drawer>
      )}
    </>
  );
}
