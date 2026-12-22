import { FundWarning } from "../../../shared/ui/FundWarning";
import { useEffect, useState } from "react";
import { Button } from "../../../shared/ui/button";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { field, today, val, type Props } from "../../../shared/ui/Care";
import type {
  Stock,
  Medicine,
  MedicineInput,
  BatchInput,
  Profile,
  IssueInput,
  Repeat,
} from "../../../shared/api/generated";
import { request } from "../../../shared/api/client";
import { inventory } from "../api";
import { formatDate, formatMonth, plural } from "../../../shared/format";
import { SectionTitle, SimpleTable } from "../../profile/components/parts";
type Item = Medicine & Stock;
const label = (m: Medicine) =>
  [m.name, m.strength.trim().toUpperCase() === "N/A" ? "" : m.strength]
    .filter(Boolean)
    .join(" ") + (m.unit ? " (" + m.unit + ")" : "");
const source = (s: string) =>
  s === "in_kind"
    ? "Donated in-kind"
    : s === "purchased"
      ? "Purchased"
      : s === "general"
        ? "General"
        : "Zakat";
function whole(
  name: string,
  title: string,
  value?: number,
  min = 1,
  max = 2147483647,
) {
  return (
    <label>
      {title}
      <input
        name={name}
        defaultValue={value}
        required
        type="number"
        step={1}
        min={min}
        max={max}
      />
    </label>
  );
}
function useItems() {
  const [rows, set] = useState<Item[]>(),
    [error, fail] = useState(""),
    [version, bump] = useState(0);
  useEffect(() => {
    let alive = true;
    fail("");
    inventory()
      .then((r) => {
        if (alive) set(r);
      })
      .catch((e) => {
        if (alive) fail(e.message);
      });
    return () => {
      alive = false;
    };
  }, [version]);
  return { rows, error, refresh: () => bump((n) => n + 1) };
}
export function Inventory({
  edit,
  receive,
}: {
  edit: boolean;
  receive?: string;
}) {
  const { rows, error, refresh } = useItems(),
    [mode, open] = useState(""),
    [current, choose] = useState<Item>(),
    [q, search] = useState(""),
    [filter, select] = useState("all");
  const [pending, clear] = useState(receive);
  useEffect(() => {
    const item = rows?.find((m) => m.id === pending);
    if (edit && item) {
      start("Receive stock", item);
      clear(undefined);
    }
  }, [rows, pending, edit]);
  function start(action: string, item?: Item) {
    choose(item);
    open(action);
  }
  async function save(f: FormData) {
    if (mode === "Receive stock") {
      const input: BatchInput = {
        medicine_id: val(f, "medicine_id"),
        batch_no: val(f, "batch_no"),
        source: val(f, "source"),
        received: Number(val(f, "received")),
        received_on: val(f, "received_on"),
        expires_on: val(f, "expires_on"),
      };
      await request(
        "/stock-batches",
        "POST",
        input,
        undefined,
        val(f, "submission_id"),
      );
    } else if (mode === "Retire item" && current) {
      await request(
        "/medicines/" + current.id + "/retire",
        "POST",
        { reason: val(f, "reason") },
        current.updated_at,
      );
    } else {
      const input: MedicineInput = {
        name: val(f, "name"),
        strength: val(f, "strength"),
        unit: val(f, "unit"),
        low_threshold: Number(val(f, "low_threshold")),
      };
      if (current)
        await request(
          "/medicines/" + current.id,
          "PATCH",
          { ...input, reason: val(f, "reason") },
          current.updated_at,
        );
      else
        await request(
          "/medicines",
          "POST",
          input,
          undefined,
          val(f, "submission_id"),
        );
    }
    open("");
    refresh();
  }
  const shown = rows?.filter(
    (m) =>
      (label(m) + " " + m.batches.map((b) => b.batch_no).join(" "))
        .toLowerCase()
        .includes(q.toLowerCase()) &&
      (filter === "all" ||
        (filter === "low"
          ? m.low
          : filter === "expired"
            ? m.expired_ids.length
            : m.expiring_ids.length)),
  );
  return (
    <section className="panel p-5 my-4">
      <h2>Medicine & consumable stock</h2>
      <div className="metrics inventory">
        {[
          "Catalog Items",
          "Low Stock",
          "Expiring ≤ 60 Days",
          "Expired Batches",
        ].map((x, i) => (
          <button
            key={x}
            onClick={() => select(["all", "low", "expiring", "expired"][i])}
          >
            {x}
            <strong>
              {[
                rows?.length,
                rows?.filter((m) => m.low).length,
                rows?.flatMap((m) => m.expiring_ids).length,
                rows?.flatMap((m) => m.expired_ids).length,
              ][i] ?? 0}
            </strong>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2 items-end my-3">
        <label>
          Find medicine, strength or batch
          <input value={q} onChange={(e) => search(e.target.value)} />
        </label>
        <label>
          Show
          <select value={filter} onChange={(e) => select(e.target.value)}>
            <option value="all">All items</option>
            <option value="low">Low stock</option>
            <option value="expiring">Expiring within 60 days</option>
            <option value="expired">Expired</option>
          </select>
        </label>
        {edit && (
          <>
            <Button onClick={() => start("Add item")}>Add item</Button>
            <Button
              disabled={!rows?.length}
              onClick={() => start("Receive stock")}
            >
              Receive stock
            </Button>
          </>
        )}
        <Button variant="outline" onClick={refresh}>
          Refresh
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {shown?.length === 0 && <p>No matching items.</p>}
      <div className="scroll-table">
        <table>
          <thead>
            <tr>
              {[
                "Medicine / Consumable",
                "Available vs. Threshold",
                "Next Expiry & Batches",
                "Status",
                "Actions",
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown?.map((m) => {
              const active = m.batches
                .filter((b) => b.remaining > 0)
                .sort((a, b) => a.expires_on.localeCompare(b.expires_on));
              const next = active[0]?.expires_on;
              const days = (Date.parse(next) - Date.parse(today())) / 86400000;
              return (
                <tr key={m.id}>
                  <td>
                    <strong>{m.name}</strong>{" "}
                    {m.strength.trim() &&
                      m.strength.trim().toUpperCase() !== "N/A" && (
                        <span className="badge">{m.strength}</span>
                      )}
                    <br />
                    {m.unit}
                  </td>
                  <td>
                    <b>{m.remaining}</b> / {m.low_threshold} threshold
                    <progress
                      className="block"
                      style={{
                        accentColor: !m.remaining
                          ? "var(--danger-text)"
                          : m.low
                            ? "var(--warn-text)"
                            : "var(--ok-text)",
                      }}
                      value={m.remaining}
                      max={Math.max(1, m.remaining, m.low_threshold * 2)}
                    />
                  </td>
                  <td>
                    {next ?? ""}{" "}
                    {days <= 60 && (
                      <span className="badge">
                        {days < 0 ? "Expired" : "Expires in " + days + "d"}
                      </span>
                    )}
                    <details>
                      <summary>
                        {active.length} active of {m.batches.length} batches
                      </summary>
                      {m.batches.map((b) => (
                        <p key={b.id}>
                          Batch {b.batch_no} ({source(b.source)}), received{" "}
                          {b.received_on}, {b.remaining} of {b.received} left,
                          expires {b.expires_on}{" "}
                          {m.expired_ids.includes(b.id) ? (
                            <span className="badge warning">
                              Expired, excluded
                            </span>
                          ) : m.expiring_ids.includes(b.id) ? (
                            <span className="badge bg-amber-100! text-amber-950!">
                              Expires within 60 days
                            </span>
                          ) : null}
                        </p>
                      ))}
                    </details>
                  </td>
                  <td>
                    <span
                      className={
                        "badge " +
                        (!m.remaining
                          ? "critical"
                          : m.low || m.expiring_ids.length
                            ? "watch"
                            : "healthy")
                      }
                    >
                      {!m.remaining
                        ? "Out of Stock"
                        : m.low
                          ? "Low Stock"
                          : m.expiring_ids.length
                            ? "Expiring Soon"
                            : "In Stock"}
                    </span>
                  </td>
                  <td>
                    {edit && (
                      <>
                        <Button
                          variant="outline"
                          onClick={() => start("Receive stock", m)}
                        >
                          + Receive
                        </Button>
                        <Button
                          variant="ghost"
                          onClick={() => start("Edit item", m)}
                        >
                          Edit item
                        </Button>
                        {!m.batches.some((b) => b.remaining) && (
                          <Button
                            variant="ghost"
                            onClick={() => start("Retire item", m)}
                          >
                            Retire item
                          </Button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {mode && (
        <FormSheet title={mode} close={() => open("")} save={save}>
          {mode === "Receive stock" ? (
            <>
              <label>
                Catalog item
                <select name="medicine_id" defaultValue={current?.id} required>
                  {rows?.map((m) => (
                    <option key={m.id} value={m.id}>
                      {label(m)}
                    </option>
                  ))}
                </select>
              </label>
              {field("batch_no", "Batch number")}
              {whole("received", "Units received")}
              {field("received_on", "Received on", "date", false, today())}
              {field("expires_on", "Expiry date", "date")}
              <label>
                Source
                <select name="source">
                  <option value="purchased">Purchased</option>
                  <option value="in_kind">Donated in-kind</option>
                </select>
              </label>
            </>
          ) : (
            <>
              {mode !== "Retire item" ? (
                <>
                  <fieldset className="grid gap-3">
                    {(["name", "strength", "unit"] as const).map((k, i) => (
                      <label key={k}>
                        {
                          [
                            "Medicine or consumable",
                            "Strength or size (N/A if none)",
                            "Dispensing unit",
                          ][i]
                        }
                        <input
                          required
                          name={k}
                          readOnly={!!current?.batches.length}
                          defaultValue={current?.[k]}
                        />
                      </label>
                    ))}
                  </fieldset>
                  {whole(
                    "low_threshold",
                    "Low stock at or below",
                    current?.low_threshold ?? 0,
                    0,
                  )}
                </>
              ) : (
                current && label(current)
              )}
              {current && field("reason", "Reason for change")}
            </>
          )}
        </FormSheet>
      )}
    </section>
  );
}
export function IssueLog({ p }: { p: Profile }) {
  return (
    <>
      {p.issues?.map((r) => (
        <div className="event" key={r.id}>
          <strong>
            {r.issued_on}: {r.name} {r.strength}
          </strong>
          <p>
            {r.quantity} {r.unit} from batch {r.batch_no}, {r.dosage} for{" "}
            {r.duration_days} days
          </p>
          <p>
            {source(r.funding)}, issued by {r.issuer}
          </p>
        </div>
      ))}
    </>
  );
}
function Line({
  profile,
  remove,
  rows,
  item,
  i,
}: {
  profile: Profile;
  remove?: import("react").ReactNode;
  rows: Item[];
  item?: IssueInput;
  i: number;
}) {
  const [fund, setFund] = useState(
    item?.funding === "zakat" ? "zakat" : "general",
  );
  const [med, set] = useState(
      rows.find((m) => m.batches.some((b) => b.id === item?.batch_id))?.id ??
        (item ? "" : rows[0]?.id),
    ),
    [id, pick] = useState(item?.batch_id ?? "");
  const m = rows.find((m) => m.id === med);
  const options =
    m?.batches.filter((b) => b.remaining > 0 && b.expires_on >= today()) ?? [];
  const batch = options.find((b) => b.id === id) ?? options[0],
    donated = batch?.source === "in_kind";
  return (
    <div className="grid gap-3 border-t pt-3">
      {item ? (
        <div className="flex justify-between items-center gap-3">
          <strong>
            {m ? label(m) : "Original item retired or unavailable"}
          </strong>
          {remove}
        </div>
      ) : (
        <label>
          Catalog item
          <select
            required
            value={med}
            onChange={(e) => {
              set(e.target.value);
              pick("");
            }}
          >
            {rows.map((x) => (
              <option key={x.id} value={x.id}>
                {label(x)}
              </option>
            ))}
          </select>
        </label>
      )}
      {item && !options.some((x) => x.id === item.batch_id) && (
        <p role="alert">
          Prior batch unavailable. Review the replacement batch.
        </p>
      )}
      <label>
        Batch
        <select
          required
          name={"batch" + i}
          value={batch?.id ?? ""}
          onChange={(e) => pick(e.target.value)}
        >
          {!batch && <option value="">No usable stock</option>}
          {options.map((x) => (
            <option key={x.id} value={x.id}>
              {x.batch_no} ({source(x.source)}), {x.remaining} left, expires{" "}
              {x.expires_on}
            </option>
          ))}
        </select>
      </label>
      {field("dosage" + i, "Dosage as recorded", "text", false, item?.dosage)}
      {whole("quantity" + i, "Quantity", item?.quantity, 1, batch?.remaining)}
      {whole("duration" + i, "Duration (days)", item?.duration_days)}
      <label>
        Funding
        <select
          key={batch?.id}
          name={"funding" + i}
          value={donated ? "in_kind" : fund}
          onChange={(e) => setFund(e.target.value)}
        >
          {donated ? (
            <option value="in_kind">Donated in-kind</option>
          ) : (
            <>
              <option value="general">General</option>
              <option value="zakat">Zakat</option>
            </>
          )}
        </select>
      </label>
      {!donated && <FundWarning profile={profile} fund={fund} />}
    </div>
  );
}
export function Medicines({ p, add, close, saved }: Props) {
  const [preview, set] = useState<(IssueInput & { lineId: string })[]>(),
    [error, fail] = useState(""),
    [month, period] = useState(today().slice(0, 7));
  const { rows, error: problem, refresh } = useItems();
  const patient_id = p.patient.id,
    path = "/patients/" + patient_id + "/repeat";
  const list = preview ?? [undefined];
  async function save(f: FormData) {
    if (!rows?.length || !list.length) throw Error("No items available.");
    const items: IssueInput[] = list.map((_, i) => ({
      patient_id,
      issued_on: val(f, "issued_on"),
      batch_id: val(f, "batch" + i),
      quantity: Number(val(f, "quantity" + i)),
      duration_days: Number(val(f, "duration" + i)),
      dosage: val(f, "dosage" + i),
      funding: val(f, "funding" + i),
    }));
    if (preview)
      await request(
        path,
        "POST",
        { month, items } satisfies Repeat,
        undefined,
        val(f, "submission_id"),
      );
    else
      await request(
        "/issues",
        "POST",
        items[0],
        undefined,
        val(f, "submission_id"),
      );
    set(undefined);
    refresh();
    await saved();
  }
  const issued = [...(p.issues ?? [])].sort((a, b) =>
    b.issued_on.localeCompare(a.issued_on),
  );
  return (
    <section aria-labelledby="medicines-given">
      <SectionTitle
        id="medicines-given"
        aside={
          p.editable.includes("medicines") && (
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  fail("");
                  refresh();
                  const target = today().slice(0, 7);
                  period(target);
                  const items = (
                    await request<IssueInput[]>(
                      path + "-preview?month=" + target,
                    )
                  ).data;
                  if (!items.length)
                    fail("No medicines issued last calendar month.");
                  else
                    set(
                      items.map((item) => ({
                        ...item,
                        lineId: crypto.randomUUID(),
                      })),
                    );
                } catch (e) {
                  fail((e as Error).message);
                }
              }}
            >
              Repeat last month's medicines
            </Button>
          )
        }
      >
        Medicines given
      </SectionTitle>
      {(error || problem) && (
        <p role="alert" className="mb-3 text-sm text-danger">
          {error || problem}
        </p>
      )}
      <SimpleTable
        label="Medicines given"
        empty="No medicines given yet."
        head={[
          "Medicine",
          "Dose",
          "Given on",
          "Amount given",
          "Lasts",
          "Paid from",
        ]}
        rowKeys={issued.map((r) => r.id)}
        rows={issued.map((r) => [
          <span>
            {r.name} {r.strength}
            <span className="block text-sm text-muted-foreground">
              Batch {r.batch_no}, given by {r.issuer}
            </span>
          </span>,
          r.dosage,
          <span className="whitespace-nowrap">{formatDate(r.issued_on)}</span>,
          r.quantity + " " + r.unit,
          plural(r.duration_days, "day", "days"),
          source(r.funding),
        ])}
      />
      {(add || preview) && (
        <FormSheet
          title={
            preview
              ? "Repeat medicines for " + formatMonth(month)
              : "Give medicine"
          }
          close={() => {
            set(undefined);
            close();
          }}
          save={save}
        >
          {problem && <p role="alert">{problem}</p>}
          {field("issued_on", "Issue date", "date", false, today())}
          {!rows ? (
            <p>Loading stock…</p>
          ) : !rows.length ? (
            <p>Add items and receive batches in Medicine stock first.</p>
          ) : (
            list.map((x, i) => (
              <div key={x?.lineId ?? "new"}>
                <Line
                  profile={p}
                  rows={rows}
                  item={x}
                  i={i}
                  remove={
                    preview && (
                      <Button
                        type="button"
                        variant="subtleDanger"
                        className="whitespace-nowrap"
                        onClick={() => set(preview.filter((_, j) => j !== i))}
                        disabled={preview.length === 1}
                      >
                        Remove from repeat
                      </Button>
                    )
                  }
                />
              </div>
            ))
          )}
        </FormSheet>
      )}
    </section>
  );
}
