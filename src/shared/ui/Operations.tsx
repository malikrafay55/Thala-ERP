import { Seal, useEmergency } from "./License";
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import type { Session, PrintData, Location, Report } from "../api/generated";
import { Button } from "./button";
import { request, all } from "../api/client";
export type Access = Session["permissions"];
export const can = (p: Access, m: string) => !!p[m] && p[m] !== "none",
  edit = (p: Access, m: string) => ["edit", "full_void"].includes(p[m] ?? "");
export const groups = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"];
export function query(f: Record<string, string>) {
  return "?" + new URLSearchParams(Object.entries(f).filter(([, v]) => !!v));
}
export function useRows<T>(path: string, paged = false) {
  const [state, set] = useState<{ path: string; data?: T[]; error?: string }>(),
    [tick, bump] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    (paged ? all<T>(path) : request<T[]>(path).then((r) => r.data))
      .then((data) => {
        if (live) set({ path, data });
      })
      .catch((e) => {
        if (live) set({ path, error: e.message });
      });
    return () => {
      live = false;
    };
  }, [path, tick]);
  return {
    rows: state?.path === path ? (state.data ?? []) : [],
    error:
      state?.path === path && state.error ? (
        <p role="alert">{state.error}</p>
      ) : null,
    refresh: () => bump((n) => n + 1),
  };
}
export function Select({
  label,
  name,
  items,
  value,
  change,
  blank,
  initial,
}: {
  label: string;
  name: string;
  items: string[] | [string, string][];
  value?: string;
  change?: (v: string) => void;
  blank?: string;
  initial?: string;
}) {
  return (
    <label>
      {label}
      <select
        required={!blank}
        name={name}
        defaultValue={initial}
        value={value}
        onChange={(e) => change?.(e.target.value)}
      >
        {blank && <option value="">{blank}</option>}
        {items.map((i) => {
          const [id, text] =
            typeof i === "string" ? [i, i.replaceAll("_", " ")] : i;
          return (
            <option key={id} value={id}>
              {text}
            </option>
          );
        })}
      </select>
    </label>
  );
}
export type Region = {
  district_id: string;
  tehsil_id: string;
  village_id: string;
};
export const empty = { district_id: "", tehsil_id: "", village_id: "" };
export function Area({
  value,
  change,
  required = false,
}: {
  value: Region;
  change: (v: Region) => void;
  required?: boolean;
}) {
  const d = useRows<Location>("/districts", true),
    t = useRows<Location>("/tehsils", true),
    v = useRows<Location>("/villages", true);
  const opt = (x: Location): [string, string] => [x.id, x.name];
  return (
    <>
      {d.error || t.error || v.error}
      <Select
        name="district_id"
        label="District"
        value={value.district_id}
        blank={required ? "Select" : "All districts"}
        items={d.rows.map(opt)}
        change={(id) => change({ ...empty, district_id: id })}
      />
      <Select
        name="tehsil_id"
        label="Tehsil"
        value={value.tehsil_id}
        blank={required ? "Select" : "All tehsils"}
        items={t.rows
          .filter((x) => x.district_id === value.district_id)
          .map(opt)}
        change={(id) => change({ ...value, tehsil_id: id, village_id: "" })}
      />
      <Select
        name="village_id"
        label="Village"
        value={value.village_id}
        blank={required ? "Select" : "All villages"}
        items={v.rows.filter((x) => x.tehsil_id === value.tehsil_id).map(opt)}
        change={(id) => change({ ...value, village_id: id })}
      />
    </>
  );
}
export function Table({ r }: { r: Report }) {
  return (
    <div className="my-4 overflow-auto print:overflow-visible">
      <h2>{r.title}</h2>
      <table className="w-full text-left text-sm print:table-fixed">
        <thead>
          <tr>
            {r.columns.map((x) => (
              <th className="p-2 break-words" key={x}>
                {x}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {r.rows.map((line, i) => (
            <tr key={i}>
              {line.map((v, j) => (
                <td key={j} className="p-2 border-t break-words">
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {r.title==="Children by Area" && <tfoot><tr><th colSpan={3}>Total</th><th>{r.rows.reduce((sum,x)=>sum+Number(x[3]),0)}</th></tr></tfoot>}
      </table>
      {r.title.startsWith("Salary slip") && <div className="flex justify-between mt-16 mb-4"><span className="border-t pt-2">Employee Signature</span><span className="border-t pt-2">Authorized Signature</span></div>}
      {Object.entries(r.totals).map(([k, v]) => (
        <strong key={k}>
          {k==="Net pay"?"Net Pay: PKR "+(v??0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}):k+": "+v}{" "}
        </strong>
      ))}
    </div>
  );
}
export function Output({
  template,
  id,
  filters,
  label,
  text = false,
}: {
  template: string;
  id?: string;
  filters?: object;
  label: string;
  text?: boolean;
}) {
  const [result, set] = useState<PrintData>(),
    [message, tell] = useState("");
  if (useEmergency()) return null;
  async function run() {
    try {
      tell("");
      const r = (
        await request<PrintData>("/outputs/" + template, "POST", {
          id,
          filters,
          format: text ? "text" : "a4",
        })
      ).data;
      if (text && r.text) {
        try {
          await navigator.clipboard.writeText(r.text);
          tell("Copied");
        } catch {
          tell(r.text);
        }
      } else set(r);
    } catch (e) {
      tell((e as Error).message);
    }
  }
  return (
    <>
      <Button variant="outline" onClick={run}>
        {label}
      </Button>
      {message && (
        <span role="status" className="whitespace-pre-wrap select-text">
          {message}
        </span>
      )}
      {result &&
        createPortal(
          <div className="preview">
            <div className="flex gap-2 justify-center print:hidden">
              <Button onClick={() => set(undefined)}>Close preview</Button>
              <Button onClick={() => window.print()}>Print A4</Button>
            </div>
            <article className="paper">
              <header>
                <Seal />
                {result.branding}, {result.as_of}
              </header>
              {result.sections.map((r, i) => (
                <Table key={i} r={r} />
              ))}
            </article>
          </div>,
          document.querySelector("main")!,
        )}
    </>
  );
}
