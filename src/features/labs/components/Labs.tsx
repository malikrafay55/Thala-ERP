import { NativeSelect } from "@/shared/ui/native-select";
import { useState } from "react";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { field, today, val, num, type Props } from "../../../shared/ui/Care";
import { Button } from "../../../shared/ui/button";
import { ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { formatDate, labUnit } from "../../../shared/format";
import { SectionTitle, SimpleTable } from "../../profile/components/parts";
import { addRecord, request, revivedNote } from "../../../shared/api/client";
import { toast } from "sonner";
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
  return m ? m.name + " (" + labUnit(m.unit) + ")" : "";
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
        <div
          key={r.id}
          className="my-3 border-l-[3px] border-l-primary/30 px-3 py-1 text-sm wrap-anywhere"
        >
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
    else if (mode === "Add category") {
      const name = val(f, "name");
      const added = await addRecord<{ id: string }>("/lab-test-types", {
        name,
      });
      if (added.revived) toast.success(revivedNote(name));
    } else {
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
  const category = (id: string) => p.categories.find((c) => c.id === id)?.name;
  const metricOrder = (id: string) => p.metrics.findIndex((m) => m.id === id);
  const reports = [...(p.reports ?? [])].sort((a, b) =>
    b.test_date.localeCompare(a.test_date),
  );
  const openOrders = (p.orders ?? []).filter((o) => !o.report_id);
  const n = picked.length;
  async function compare() {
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
        "Choose 2 to 5 different dates of one test whose readings use the same units.",
      );
    }
  }
  return (
    <section aria-labelledby="lab-reports">
      <SectionTitle
        id="lab-reports"
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={n < 2 || n > 5}
              onClick={() => void compare()}
            >
              Compare 2–5 dates ({n} selected)
            </Button>
            {edit && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm">
                    Lab tests
                    <ChevronDown className="size-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  {["Order test", "Add metric", "Add category"].map((x) => (
                    <DropdownMenuItem key={x} onSelect={() => open(x)}>
                      {x}
                    </DropdownMenuItem>
                  ))}
                  {p.metrics.some((m) => !m.deleted_at) && (
                    <DropdownMenuItem onSelect={() => open("Manage metrics")}>
                      Edit or retire a metric
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        }
      >
        Lab reports
      </SectionTitle>
      {openOrders.length > 0 && (
        <ul className="mb-3 grid gap-1 text-body">
          {openOrders.map((o) => (
            <li key={o.id}>
              {category(o.test_type_id) ?? "Test"} ordered for{" "}
              {formatDate(o.due_on)},{" "}
              <span className="text-warn">not received yet</span>.
            </li>
          ))}
        </ul>
      )}
      <SimpleTable
        label="Lab reports"
        empty="No lab reports yet."
        head={["Compare", "Date", "Test", "Readings", "Files", ""]}
        rowKeys={reports.map((r) => r.id)}
        rows={reports.map((r) => [
          <input
            type="checkbox"
            className="size-4 accent-primary"
            aria-label={"Compare " + formatDate(r.test_date)}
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
          />,
          <span className="whitespace-nowrap">{formatDate(r.test_date)}</span>,
          <span>
            {category(r.test_type_id)}
            <span className="block text-sm text-muted-foreground">
              {r.lab_name}
            </span>
          </span>,
          r.values.length ? (
            <span>
              {[...r.values]
                .sort(
                  (a, b) => metricOrder(a.metric_id) - metricOrder(b.metric_id),
                )
                .map((v) => {
                  const m = p.metrics.find((x) => x.id === v.metric_id);
                  return (
                    (m ? m.name + " " : "") +
                    v.value +
                    (m ? " " + labUnit(m.unit) : "")
                  );
                })
                .join(", ")}
              {r.notes && (
                <span className="block text-sm text-muted-foreground">
                  {r.notes}
                </span>
              )}
            </span>
          ) : (
            <span className="text-muted-foreground">
              {r.notes || "File only, no readings typed"}
            </span>
          ),
          view(r.media_ids),
          edit ? (
            <Button
              variant="ghost"
              size="sm"
              className="whitespace-nowrap"
              onClick={() => {
                set(r);
                choose(r.test_type_id);
              }}
            >
              Edit readings
            </Button>
          ) : null,
        ])}
      />
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
      {rows && (
        <div className="mt-4">
          <h3 className="mb-2 font-semibold">Readings side by side</h3>
          {!rows.length ? (
            <p className="text-muted-foreground">
              No typed readings on these dates.
            </p>
          ) : (
            <SimpleTable
              label="Readings side by side"
              head={["Reading", ...dates.map((d) => formatDate(d))]}
              rows={p.metrics
                .filter((m) => rows.some((x) => x.metric_id === m.id))
                .map((m) => [
                  <span className="whitespace-nowrap">{metricName(m)}</span>,
                  ...dates.map((d) => {
                    const x = rows.find(
                      (x) => x.metric_id === m.id && x.date === d,
                    );
                    if (!x) return null;
                    return (
                      <span
                        className={
                          x.flag === "low" || x.flag === "high"
                            ? "font-semibold text-danger"
                            : undefined
                        }
                      >
                        {x.value}
                        {x.flag === "low"
                          ? " low"
                          : x.flag === "high"
                            ? " high"
                            : ""}
                      </span>
                    );
                  }),
                ])}
            />
          )}
        </div>
      )}
      {mode === "Manage metrics" && (
        <FormSheet
          title="Edit or retire a metric"
          submitLabel="Close"
          close={reset}
          save={async () => reset()}
        >
          {p.categories.map((c) => (
            <section key={c.id} className="grid gap-2">
              <h3 className="font-semibold">{c.name}</h3>
              {p.metrics
                .filter((m) => m.test_type_id === c.id && !m.deleted_at)
                .map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2"
                  >
                    <span>{metricName(m)}</span>
                    <span className="flex gap-2">
                      {["Edit", "Retire"].map((action) => (
                        <Button
                          key={action}
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={action + " " + metricName(m)}
                          onClick={() => {
                            selectMetric(m);
                            open(action + " metric");
                          }}
                        >
                          {action}
                        </Button>
                      ))}
                    </span>
                  </div>
                ))}
            </section>
          ))}
        </FormSheet>
      )}
      {(add || (mode && mode !== "Manage metrics") || row) && (
        <FormSheet
          title={mode || (row ? "Edit readings" : "External lab report")}
          close={reset}
          save={save}
          purpose={add ? "lab_report" : undefined}
        >
          {!selected && !row && mode !== "Add category" && (
            <label>
              Lab Category
              <NativeSelect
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
              </NativeSelect>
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
                    <NativeSelect name="order_id" key={type}>
                      <option value="">No order</option>
                      {p.orders
                        ?.filter((o) => o.test_type_id === type && !o.report_id)
                        .map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.due_on}
                          </option>
                        ))}
                    </NativeSelect>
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
    </section>
  );
}
