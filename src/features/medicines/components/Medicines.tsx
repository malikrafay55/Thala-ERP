import { FundWarning } from "../../../shared/ui/FundWarning";
import { useEffect, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { MoreHorizontal, Package, Search } from "lucide-react";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { DataTable } from "../../../shared/ui/DataTable";
import { EmptyState } from "../../../shared/ui/states";
import { FilterSelect, PageHeader } from "../../../shared/ui/Filters";
import { useEmergency } from "../../../shared/ui/License";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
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
import { addRecord, request, revivedNote } from "../../../shared/api/client";
import { toast } from "sonner";
import { inventory } from "../api";
import { formatDate, formatMonth, plural } from "../../../shared/format";
import { SectionTitle, SimpleTable } from "../../profile/components/parts";
type Item = Medicine & Stock;
const strength = (m: Medicine) =>
  m.strength.trim().toUpperCase() === "N/A" ? "" : m.strength.trim();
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
/** Stock level in words and colour, never a badge. */
function Level({ m }: { m: Item }) {
  if (!m.remaining)
    return <span className="font-semibold text-danger">Out of stock</span>;
  if (m.low) return <span className="font-semibold text-warn">Low stock</span>;
  return <span className="text-ok">Enough stock</span>;
}
export function Inventory({
  edit,
  receive,
  show,
  batch,
}: {
  edit: boolean;
  /** Item whose Receive stock form opens at once. */
  receive?: string;
  /** Item to show with its batches open. */
  show?: string;
  /** Batch to point at (View batch from Today or Alerts). */
  batch?: string;
}) {
  const emergency = useEmergency(),
    write = edit && !emergency;
  const { rows, error, refresh } = useItems(),
    [mode, open] = useState(""),
    [current, choose] = useState<Item>(),
    [q, search] = useState(""),
    [filter, select] = useState("all"),
    [opened, setOpened] = useState<string[]>([]);
  const [pending, clear] = useState(receive);
  const [pointed, setPointed] = useState(batch);
  useEffect(() => {
    const item = rows?.find((m) => m.id === pending);
    if (write && item) {
      start("Receive stock", item);
      clear(undefined);
    }
  }, [rows, pending, write]);
  // View batch: open the item's batches and bring the batch into view.
  useEffect(() => {
    if (!rows) return;
    const item = rows.find(
      (m) => m.id === show || m.batches.some((b) => b.id === pointed),
    );
    if (!item) return;
    setOpened((o) => (o.includes(item.id) ? o : [...o, item.id]));
    const id = pointed ? "batch-" + pointed : "item-" + item.id;
    const t = setTimeout(() => {
      const el = document.getElementById(id);
      el?.scrollIntoView({ block: "center" });
      el?.focus();
    });
    return () => clearTimeout(t);
  }, [rows, show, pointed]);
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
      setOpened((o) =>
        o.includes(input.medicine_id) ? o : [...o, input.medicine_id],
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
      else {
        const added = await addRecord<{ id: string }>(
          "/medicines",
          input,
          val(f, "submission_id"),
        );
        if (added.revived) toast.success(revivedNote(input.name));
      }
    }
    open("");
    refresh();
  }
  const shown = rows?.filter(
    (m) =>
      (label(m) + " " + m.batches.map((b) => b.batch_no).join(" "))
        .toLowerCase()
        .includes(q.trim().toLowerCase()) &&
      (filter === "all" ||
        (filter === "low"
          ? m.low
          : filter === "expired"
            ? m.expired_ids.length
            : m.expiring_ids.length)),
  );
  const todayIso = today();
  const columns: ColumnDef<Item, unknown>[] = [
    {
      id: "name",
      accessorFn: (m) => label(m),
      header: "Item",
      cell: ({ row: { original: m } }) => (
        <div id={"item-" + m.id} tabIndex={-1} className="min-w-0 outline-none">
          <div className="font-semibold text-foreground">
            {m.name}
            {strength(m) && <span className="font-normal"> {strength(m)}</span>}
          </div>
          <div className="text-sm text-muted-foreground">{m.unit}</div>
        </div>
      ),
    },
    {
      id: "stock",
      accessorFn: (m) => m.remaining,
      header: "Stock level",
      cell: ({ row: { original: m } }) => (
        <div className="leading-tight whitespace-nowrap">
          <div className="tabular-nums">
            {m.remaining.toLocaleString("en-PK")} available
          </div>
          <div className="text-sm">
            <Level m={m} />
            <span className="text-muted-foreground">
              , low at {m.low_threshold}
            </span>
          </div>
        </div>
      ),
    },
    {
      id: "batches",
      enableSorting: false,
      header: "Batches and expiry",
      cell: ({ row: { original: m } }) => {
        const active = m.batches
          .filter((b) => b.remaining > 0)
          .sort((a, b) => a.expires_on.localeCompare(b.expires_on));
        const next = active[0]?.expires_on;
        const days = next
          ? Math.round((Date.parse(next) - Date.parse(todayIso)) / 86400000)
          : 0;
        const isOpen = opened.includes(m.id);
        return (
          <div className="min-w-0 text-sm" onClick={(e) => e.stopPropagation()}>
            {next && (
              <div>
                Next expiry {formatDate(next)}
                {days < 0 ? (
                  <span className="font-semibold text-danger">, expired</span>
                ) : days <= 60 ? (
                  <span className="font-semibold text-warn">
                    , in {plural(days, "day", "days")}
                  </span>
                ) : null}
              </div>
            )}
            {m.batches.length > 0 ? (
              <details
                open={isOpen}
                onToggle={(e) => {
                  const on = (e.currentTarget as HTMLDetailsElement).open;
                  setOpened((o) =>
                    on
                      ? o.includes(m.id)
                        ? o
                        : [...o, m.id]
                      : o.filter((x) => x !== m.id),
                  );
                }}
              >
                <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                  {plural(active.length, "active batch", "active batches")}
                  {m.batches.length > active.length &&
                    ", " +
                      plural(
                        m.batches.length - active.length,
                        "used up",
                        "used up",
                      )}
                </summary>
                <ul className="mt-1 grid gap-1">
                  {[...m.batches]
                    .sort((a, b) => a.expires_on.localeCompare(b.expires_on))
                    .map((b) => (
                      <li
                        key={b.id}
                        id={"batch-" + b.id}
                        tabIndex={-1}
                        className={
                          "rounded px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring " +
                          (b.id === pointed ? "bg-accent" : "")
                        }
                      >
                        Batch {b.batch_no} ({source(b.source).toLowerCase()}),
                        received {formatDate(b.received_on)}, {b.remaining} of{" "}
                        {b.received} left, expires {formatDate(b.expires_on)}
                        {m.expired_ids.includes(b.id) ? (
                          <span className="font-semibold text-danger">
                            . Expired, not used
                          </span>
                        ) : m.expiring_ids.includes(b.id) ? (
                          <span className="font-semibold text-warn">
                            . Expires within 60 days
                          </span>
                        ) : null}
                      </li>
                    ))}
                </ul>
              </details>
            ) : (
              <span className="text-muted-foreground">No batches yet</span>
            )}
          </div>
        );
      },
    },
    {
      id: "actions",
      enableSorting: false,
      header: () => <span className="block text-right">Actions</span>,
      meta: { className: "w-px whitespace-nowrap text-right" },
      cell: ({ row: { original: m } }) =>
        write ? (
          <div
            className="flex items-center justify-end gap-1"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <Button
              variant="outline"
              size="sm"
              onClick={() => start("Receive stock", m)}
            >
              Receive
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={"More for " + label(m)}
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem onSelect={() => start("Edit item", m)}>
                  Edit item
                </DropdownMenuItem>
                {!m.batches.some((b) => b.remaining) && (
                  <DropdownMenuItem onSelect={() => start("Retire item", m)}>
                    Retire item
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ) : null,
    },
  ];
  return (
    <div className="mx-auto grid max-w-6xl gap-4">
      <PageHeader
        title="Medicine stock"
        description="Medicines and supplies on hand, batch by batch. Expired batches are never issued."
        actions={
          write && (
            <>
              <Button variant="outline" onClick={() => start("Add item")}>
                Add item
              </Button>
              <Button
                disabled={!rows?.length}
                onClick={() => start("Receive stock")}
              >
                Receive stock
              </Button>
            </>
          )
        }
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid w-full min-w-0 gap-1.5 sm:w-96">
          <label
            htmlFor="stock-search"
            className="text-sm text-muted-foreground"
          >
            Find medicine, strength or batch
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="stock-search"
              type="search"
              value={q}
              onChange={(e) => {
                search(e.target.value);
                setPointed(undefined);
              }}
              className="h-9 pl-9"
            />
          </div>
        </div>
        <FilterSelect
          label="Show"
          name="show"
          value={filter}
          onChange={select}
          items={[
            ["all", "All items"],
            ["low", "Low stock"],
            ["expiring", "Expiring within 60 days"],
            ["expired", "Expired batches"],
          ]}
        />
      </div>
      <DataTable
        label="Medicine stock"
        columns={columns}
        data={shown}
        getRowId={(m) => m.id}
        loading={!rows && !error}
        error={error || undefined}
        onRetry={refresh}
        filtered={!!q.trim() || filter !== "all"}
        empty={
          <EmptyState icon={Package} title="No stock items yet">
            Add each medicine or supply once, then receive its batches.
          </EmptyState>
        }
        noResults="No items match. Check the spelling or choose All items."
      />
      {mode && (
        <FormSheet title={mode} close={() => open("")} save={save}>
          {mode === "Receive stock" ? (
            <>
              <label>
                Item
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
                            "Medicine or supply",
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
    </div>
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
      {!donated && (
        <FundWarning profile={profile} fund={fund} name={"zakat_reason" + i} />
      )}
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
      zakat_reason:
        val(f, "funding" + i) === "zakat"
          ? val(f, "zakat_reason" + i) || null
          : null,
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
