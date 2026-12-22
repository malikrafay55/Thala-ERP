import { useState } from "react";
import { FormSheet } from "../../../shared/ui/FormSheet";
import {
  field,
  Trend,
  today,
  val,
  num,
  type Props,
} from "../../../shared/ui/Care";
import { Button } from "../../../shared/ui/button";
import { request } from "../../../shared/api/client";
import type {
  Profile,
  Reading,
  LabReport,
  LabMetric,
  Comparison,
  LabReportInput,
  Values,
} from "../../../shared/api/generated";
import type { ReactNode } from "react";
function metricName(m?: LabMetric) {
  return m ? m.name + " (" + m.unit + ")" : "";
}
export function LabLog({
  p,
  controls,
}: {
  p: Profile;
  controls?: (r: LabReport) => ReactNode;
}) {
  const category = (id: string) => p.categories.find((c) => c.id === id)?.name;
  return (
    <>
      {p.orders?.map((o) => (
        <p key={o.id}>
          {category(o.test_type_id)} due {o.due_on} (
          {o.report_id ? "received" : "open"})
        </p>
      ))}
      {p.reports?.map((r) => (
        <div key={r.id} className="event">
          <strong>
            {r.test_date}: {category(r.test_type_id)} at {r.lab_name}
          </strong>
          <p>
            {r.notes ? r.notes + ". " : ""}
            {r.media_ids.length} {r.media_ids.length === 1 ? "file" : "files"}
          </p>
          {r.values.map((v) => (
            <p key={v.metric_id}>
              {metricName(p.metrics.find((m) => m.id === v.metric_id))}:{" "}
              {v.value}
              {v.reference_source &&
                " (reference " +
                  v.reference_low +
                  "–" +
                  v.reference_high +
                  ", " +
                  v.reference_source +
                  ")"}
            </p>
          ))}
          {controls?.(r)}
        </div>
      ))}
    </>
  );
}
export function Labs({
  p,
  add,
  close,
  saved,
  view,
}: { view: (ids: string[]) => ReactNode } & Props) {
  const [selected, selectMetric] = useState<LabMetric>(),
    [mode, open] = useState(""),
    [row, set] = useState<LabReport>(),
    [type, choose] = useState(p.categories[0]?.id),
    [picked, pick] = useState<string[]>([]),
    [rows, show] = useState<Comparison[]>(),
    [error, fail] = useState("");
  const edit = p.editable.includes("labs"),
    patient_id = p.patient.id,
    metrics = p.metrics.filter((m) => m.test_type_id === type && !m.deleted_at);
  const dates =
    p.reports
      ?.filter((x) => picked.includes(x.id))
      .map((x) => x.test_date)
      .sort() ?? [];
  const reset = () => {
    selectMetric(undefined);
    open("");
    set(undefined);
    close();
  };
  async function save(f: FormData, media_ids: string[]) {
    if (selected) {
      const retire = mode === "Retire metric";
      await request(
        "/lab-metrics/" + selected.id + (retire ? "/retire" : ""),
        retire ? "POST" : "PATCH",
        {
          reason: val(f, "reason"),
          ...(retire ? {} : { name: val(f, "name"), unit: val(f, "unit") }),
        },
        selected.updated_at,
      );
    } else if (mode === "Order test")
      await request("/lab-orders", "POST", {
        patient_id,
        test_type_id: type,
        due_on: val(f, "due_on"),
      });
    else if (mode === "Add metric")
      await request("/lab-metrics", "POST", {
        name: val(f, "name"),
        test_type_id: type,
        unit: val(f, "unit"),
      });
    else if (mode === "Add category")
      await request("/lab-test-types", "POST", { name: val(f, "name") });
    else {
      const values: Reading[] = [];
      for (const m of metrics) {
        const value = num(f, m.id),
          reference_low = num(f, "low" + m.id),
          reference_high = num(f, "high" + m.id),
          reference_source = val(f, "src" + m.id) || null;
        if (
          (reference_low !== null ||
            reference_high !== null ||
            reference_source) &&
          (value === null ||
            reference_low === null ||
            reference_high === null ||
            !reference_source ||
            reference_low > reference_high)
        )
          throw Error(
            "Supply a reading, both applicable limits and their source, or clear the range.",
          );
        if (value !== null)
          values.push({
            metric_id: m.id,
            value,
            reference_low,
            reference_high,
            reference_source,
          });
      }
      if (row)
        await request(
          "/lab-reports/" + row.id + "/values",
          "PUT",
          { values, reason: val(f, "reason") } satisfies Values,
          row.updated_at,
        );
      else
        await request("/lab-reports", "POST", {
          patient_id,
          test_type_id: type,
          media_ids,
          values,
          test_date: val(f, "test_date"),
          lab_name: val(f, "lab_name"),
          notes: val(f, "notes") || null,
          order_id: val(f, "order_id") || null,
          extra_data: null,
        } satisfies LabReportInput);
    }
    reset();
    show(undefined);
    await saved();
  }
  return (
    <>
      <h2>Lab reports</h2>
      {edit && (
        <div className="flex gap-2 flex-wrap my-3">
          {["Order test", "Add metric", "Add category"].map((x) => (
            <Button key={x} variant="outline" onClick={() => open(x)}>
              {x}
            </Button>
          ))}
        </div>
      )}
      {edit && (
        <details>
          <summary>Manage metrics</summary>
          {p.categories.map((c) => (
            <section key={c.id}>
              <h3>{c.name}</h3>
              {p.metrics
                .filter((m) => m.test_type_id === c.id && !m.deleted_at)
                .map((m) => (
                  <div key={m.id} className="line">
                    <strong>{metricName(m)}</strong>
                    {["Edit", "Retire"].map((action) => (
                      <Button
                        key={action}
                        variant="outline"
                        onClick={() => {
                          selectMetric(m);
                          open(action + " metric");
                        }}
                      >
                        {action}
                      </Button>
                    ))}
                  </div>
                ))}
            </section>
          ))}
        </details>
      )}
      <LabLog
        p={p}
        controls={(r) => (
          <>
            <div className="flex flex-wrap gap-2 items-center">
              <label className="flex gap-1">
                <input
                  className="w-auto!"
                  type="checkbox"
                  checked={picked.includes(r.id)}
                  onChange={(e) => {
                    show(undefined);
                    fail("");
                    pick(
                      e.target.checked
                        ? [...picked, r.id]
                        : picked.filter((x) => x !== r.id),
                    );
                  }}
                />
                Compare {r.test_date}
              </label>
              {edit && (
                <Button
                  variant="outline"
                  onClick={() => {
                    set(r);
                    choose(r.test_type_id);
                  }}
                >
                  Edit readings
                </Button>
              )}
            </div>
            {view(r.media_ids)}
          </>
        )}
      />
      <Button
        disabled={picked.length < 2 || picked.length > 5}
        onClick={async () => {
          try {
            fail("");
            show(
              (
                await request<Comparison[]>(
                  "/patients/" +
                    patient_id +
                    "/lab-comparison?report_ids=" +
                    picked.join(","),
                )
              ).data,
            );
          } catch {
            fail(
              "Select 2–5 distinct dates for one category with matching units.",
            );
          }
        }}
      >
        Compare 2–5 dates
      </Button>
      {error && <p role="alert">{error}</p>}
      {rows && (
        <div className="overflow-auto">
          <table className="w-full text-left">
            <thead>
              <tr>
                <th>Metric</th>
                {dates.map((d) => (
                  <th className="p-2 whitespace-nowrap" key={d}>
                    {d}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {p.metrics
                .filter((m) => rows.some((x) => x.metric_id === m.id))
                .map((m) => (
                  <tr key={m.id}>
                    <th>{metricName(m)}</th>
                    {dates.map((d) => {
                      const x = rows.find(
                        (x) => x.metric_id === m.id && x.date === d,
                      );
                      return (
                        <td
                          className={
                            x?.flag && x.flag !== "within"
                              ? "warning p-2"
                              : "p-2"
                          }
                          key={d}
                        >
                          {x?.value} {x?.flag}
                        </td>
                      );
                    })}
                  </tr>
                ))}
            </tbody>
          </table>
          {!rows.length && <p>No typed readings.</p>}
          {p.metrics.map((m) => (
            <Trend
              key={m.id}
              title={metricName(m)}
              points={rows
                .filter((x) => x.metric_id === m.id)
                .map((x) => [x.date, x.value])}
            />
          ))}
        </div>
      )}
      {(add || mode || row) && (
        <FormSheet
          title={mode || (row ? "Edit readings" : "External lab report")}
          close={reset}
          save={save}
          purpose={add ? "lab_report" : undefined}
        >
          {!selected && !row && mode !== "Add category" && (
            <label>
              Lab Category
              <select
                required
                value={type ?? ""}
                onChange={(e) => choose(e.target.value)}
              >
                <option value="" disabled>
                  {p.categories.length
                    ? "Select a category"
                    : "Add a category first"}
                </option>
                {p.categories.map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {selected ? (
            <>
              <strong>{metricName(selected)}</strong>
              {mode === "Edit metric" && (
                <>
                  {field("name", "Metric", "text", false, selected.name)}
                  {field("unit", "Unit", "text", false, selected.unit)}
                </>
              )}
              {field("reason", "Reason")}
            </>
          ) : mode === "Order test" ? (
            field("due_on", "Due date", "date", false, today())
          ) : mode ? (
            <>
              {field(
                "name",
                mode === "Add category"
                  ? "Category name"
                  : "Metric (Hb, WBC, Platelets, MCV, Ferritin…)",
              )}
              {mode === "Add metric" && field("unit", "Unit on report")}
            </>
          ) : (
            <>
              {row ? (
                field("reason", "Reason for edit")
              ) : (
                <>
                  {field("test_date", "Test date", "date", false, today())}
                  {field("lab_name", "External lab")}
                  {field("notes", "Notes", "text", true)}
                  <label>
                    Link order
                    <select name="order_id" key={type}>
                      <option value="">No order</option>
                      {p.orders
                        ?.filter((o) => o.test_type_id === type && !o.report_id)
                        .map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.due_on}
                          </option>
                        ))}
                    </select>
                  </label>
                </>
              )}
              <details key={type} open={!!row || !!metrics.length}>
                <summary>Optional readings</summary>
                <p>
                  Only enter pediatric ranges confirmed applicable to this child
                  on the external report. Leave limits and source blank
                  otherwise.
                </p>
                {!metrics.length && (
                  <p>
                    Use Add metric in Lab reports to define names and units
                    before typing values. Files can be saved now.
                  </p>
                )}
                {metrics.map((m) => {
                  const v = row?.values.find((x) => x.metric_id === m.id);
                  return (
                    <div
                      key={m.id}
                      className="grid grid-cols-[1fr_auto] gap-2 items-center my-2"
                    >
                      {field(m.id, metricName(m), "number", true, v?.value)}
                      <details
                        open={
                          v?.reference_low != null || v?.reference_high != null
                        }
                      >
                        <summary className="text-sm">+ Range</summary>
                        <div className="grid grid-cols-2 gap-2">
                          {field(
                            "low" + m.id,
                            "Low",
                            "number",
                            true,
                            v?.reference_low,
                          )}
                          {field(
                            "high" + m.id,
                            "High",
                            "number",
                            true,
                            v?.reference_high,
                          )}
                        </div>
                        {field(
                          "src" + m.id,
                          "Applicable range source",
                          "text",
                          true,
                          v?.reference_source,
                        )}
                      </details>
                    </div>
                  );
                })}
              </details>
            </>
          )}
        </FormSheet>
      )}
    </>
  );
}
