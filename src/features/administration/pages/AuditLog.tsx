import { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Search } from "lucide-react";
import { Input } from "../../../shared/ui/input";
import { Label } from "../../../shared/ui/label";
import { DataTable } from "../../../shared/ui/DataTable";
import { EmptyState } from "../../../shared/ui/states";
import { formatDateTime } from "../../../shared/format";
import { audit } from "../api";
import type { AuditLog as Entry } from "../types";
import { NativeSelect, PageHeader } from "../components/bits";

/** Audit areas offered by the server's `area` filter (core/audit AREAS), in its order. */
export const AUDIT_AREAS: [value: string, label: string][] = [
  ["patients", "Patients"],
  ["blood_bank", "Blood bank"],
  ["medicines", "Medicine stock"],
  ["accounting", "Accounting"],
  ["donations", "Financial donors"],
  ["staff", "Staff"],
  ["administration", "Administration"],
  ["sign_in", "Sign-in"],
];
const areaLabel = (a: string) =>
  AUDIT_AREAS.find(([v]) => v === a)?.[1] ?? "Administration";

/** Plain names for the stored action codes, also used for the Action filter. */
export const AUDIT_ACTIONS: [code: string, label: string][] = [
  ["CREATE", "Added"],
  ["UPDATE", "Changed"],
  ["STATUS_CHANGE", "Status changed"],
  ["VOID", "Cancelled"],
  ["SOFT_DELETE", "Deleted"],
  ["RESTORE", "Restored"],
  ["MERGE", "Merged"],
  ["VENDOR_SUPPORT", "Support access"],
];
function actionLabel(e: Entry) {
  if (e.area === "sign_in")
    return e.action === "CREATE"
      ? "Signed in"
      : e.action === "STATUS_CHANGE"
        ? "Signed out"
        : "Sign-in renewed";
  return AUDIT_ACTIONS.find(([c]) => c === e.action)?.[1] ?? "Recorded";
}

const PAGE = 50;

/** Settings > Audit log: every change, newest first, in plain words. */
export function AuditLog() {
  const [area, setArea] = useState(""),
    [action, setAction] = useState(""),
    [q, setQ] = useState(""),
    [query, setQuery] = useState(""),
    [rows, setRows] = useState<Entry[]>(),
    [next, setNext] = useState<string | null>(null),
    [error, setError] = useState(""),
    [tick, refresh] = useState(0);
  // Typing settles for a moment before the search runs.
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const filters = useMemo(() => {
    const p = new URLSearchParams({ limit: String(PAGE) });
    if (area) p.set("area", area);
    if (action) p.set("action", action);
    if (query) p.set("q", query);
    return "&" + p.toString();
  }, [area, action, query]);
  useEffect(() => {
    let live = true;
    setRows(undefined);
    setError("");
    audit(undefined, filters)
      .then((r) => {
        if (!live) return;
        setRows(r.data);
        setNext(r.meta.next_cursor);
      })
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [filters, tick]);
  async function loadMore() {
    if (!next) return;
    const r = await audit(next, filters);
    setRows((prev) => [...(prev ?? []), ...r.data]);
    setNext(r.meta.next_cursor);
  }
  const columns = useMemo<ColumnDef<Entry, unknown>[]>(
    () => [
      {
        accessorKey: "created_at",
        header: "Date and time",
        enableSorting: false,
        meta: { className: "whitespace-nowrap tabular-nums" },
        cell: ({ getValue }) => formatDateTime(getValue<string>()),
      },
      {
        id: "action",
        header: "Action",
        enableSorting: false,
        meta: { className: "whitespace-nowrap" },
        cell: ({ row }) => actionLabel(row.original),
      },
      {
        id: "area",
        header: "Area",
        enableSorting: false,
        meta: { className: "whitespace-nowrap max-md:hidden" },
        cell: ({ row }) => areaLabel(row.original.area),
      },
      {
        id: "by",
        header: "By",
        enableSorting: false,
        meta: { className: "whitespace-nowrap" },
        cell: ({ row }) => row.original.actor_label,
      },
      {
        id: "details",
        header: "Details",
        enableSorting: false,
        meta: { className: "min-w-64 whitespace-normal" },
        cell: ({ row }) => (
          <span className="break-words">{row.original.description}</span>
        ),
      },
    ],
    [],
  );
  const filtered = !!(area || action || query);
  return (
    <div className="mx-auto grid max-w-6xl gap-5">
      <PageHeader
        title="Audit log"
        description="Every change made in Thalas, newest first: what happened, where, and who did it. Entries cannot be edited or removed."
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="audit-area">Area</Label>
          <NativeSelect
            id="audit-area"
            value={area}
            onChange={(e) => setArea(e.target.value)}
            className="w-52"
          >
            <option value="">All areas</option>
            {AUDIT_AREAS.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="audit-action">Action</Label>
          <NativeSelect
            id="audit-action"
            value={action}
            onChange={(e) => setAction(e.target.value)}
            className="w-48"
          >
            <option value="">All actions</option>
            {AUDIT_ACTIONS.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid w-full max-w-sm gap-1.5">
          <Label htmlFor="audit-search">Search</Label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="audit-search"
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Person, record or reason"
              className="h-9 pl-9"
            />
          </div>
        </div>
      </div>
      <DataTable
        label="Audit log"
        columns={columns}
        data={rows}
        getRowId={(e) => e.id}
        loading={!rows && !error}
        error={error || undefined}
        onRetry={() => refresh((n) => n + 1)}
        filtered={filtered}
        pageSize={PAGE}
        hasMore={!!next}
        onLoadMore={loadMore}
        empty={
          <EmptyState title="No changes recorded yet">
            Changes appear here as soon as anyone saves something.
          </EmptyState>
        }
        noResults="No entries match these filters. Choose All areas or clear the search."
      />
    </div>
  );
}
