import { useEffect, useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { RotateCcw } from "lucide-react";
import { toast } from "sonner";
import type { DeletedRecord } from "../../../shared/api/generated";
import { Button } from "../../../shared/ui/button";
import { DataTable } from "../../../shared/ui/DataTable";
import { EmptyState } from "../../../shared/ui/states";
import { Tabs, TabsList, TabsTrigger } from "../../../shared/ui/tabs";
import { useEmergency } from "../../../shared/ui/License";
import { formatDateTime } from "../../../shared/format";
import { deletedRecords, restoreRecord } from "../api";
import { PageHeader } from "../components/bits";

const KINDS: [value: string, label: string, one: string][] = [
  ["", "All", "Record"],
  ["patient", "Children", "Child"],
  ["blood_donor", "Blood donors", "Blood donor"],
  ["financial_donor", "NGO donors", "NGO donor"],
];
const kindLabel = (k: string) => KINDS.find(([v]) => v === k)?.[2] ?? k;

/** Settings > Deleted records: archived children and donors, restorable by a Super Admin. */
export function DeletedRecords({ superAdmin }: { superAdmin: boolean }) {
  const emergency = useEmergency(),
    [rows, setRows] = useState<DeletedRecord[]>(),
    [kind, setKind] = useState(""),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [tick, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    deletedRecords()
      .then((r) => live && setRows(r.data))
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [tick]);
  const shown = useMemo(
    () => rows?.filter((r) => !kind || r.kind === kind),
    [rows, kind],
  );
  const columns = useMemo<ColumnDef<DeletedRecord, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Record",
        cell: ({ row: { original: r } }) => (
          <div className="min-w-0">
            <div className="font-semibold text-foreground">{r.name}</div>
            {r.detail && (
              <div className="text-sm text-muted-foreground">{r.detail}</div>
            )}
          </div>
        ),
      },
      {
        id: "kind",
        accessorFn: (r) => kindLabel(r.kind),
        header: "Type",
        meta: { className: "whitespace-nowrap" },
      },
      {
        id: "area",
        accessorFn: (r) => r.area ?? "",
        header: "Area",
        meta: { className: "max-lg:hidden" },
      },
      {
        accessorKey: "deleted_at",
        header: "Deleted",
        meta: { className: "whitespace-nowrap tabular-nums" },
        cell: ({ getValue }) => formatDateTime(getValue<string>()),
      },
      {
        id: "deleted_by",
        accessorFn: (r) => r.deleted_by ?? "",
        header: "Deleted by",
        meta: { className: "max-md:hidden" },
      },
      {
        id: "reason",
        accessorFn: (r) => r.reason ?? "",
        header: "Reason",
        enableSorting: false,
        meta: { className: "min-w-48 whitespace-normal" },
      },
      {
        id: "restore",
        enableSorting: false,
        header: () => <span className="sr-only">Restore</span>,
        meta: { className: "w-28 text-right" },
        cell: ({ row: { original: r } }) =>
          superAdmin && (
            <Button
              variant="outline"
              size="sm"
              disabled={!!busy || emergency}
              aria-label={"Restore " + r.name}
              title={
                emergency
                  ? "Unavailable in read-only emergency mode"
                  : undefined
              }
              onClick={async () => {
                setBusy(r.id);
                try {
                  await restoreRecord(r);
                  toast.success(`${r.name} was restored.`);
                  refresh((n) => n + 1);
                } catch (e) {
                  toast.error((e as Error).message);
                } finally {
                  setBusy("");
                }
              }}
            >
              <RotateCcw className="size-4" aria-hidden />
              {busy === r.id ? "Restoring…" : "Restore"}
            </Button>
          ),
      },
    ],
    [busy, emergency, superAdmin],
  );
  return (
    <div className="mx-auto grid max-w-6xl gap-5">
      <PageHeader
        title="Deleted records"
        description={
          "Children and donors removed with a reason. They no longer appear in lists, search, alerts, blood demand or the area map. Posted donations and vouchers are never changed." +
          (superAdmin
            ? " Restore puts a record back exactly as it was."
            : " Only a Super Admin can restore.")
        }
      />
      <Tabs value={kind} onValueChange={setKind}>
        <TabsList aria-label="Show">
          {KINDS.map(([value, label]) => (
            <TabsTrigger key={value || "all"} value={value} className="px-3">
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <DataTable
        label="Deleted records"
        columns={columns}
        data={shown}
        getRowId={(r) => r.kind + r.id}
        loading={!rows && !error}
        error={error || undefined}
        onRetry={() => refresh((n) => n + 1)}
        filtered={!!kind}
        initialSorting={[{ id: "deleted_at", desc: true }]}
        empty={
          <EmptyState title="Nothing has been deleted">
            Records removed with a reason appear here and can be restored.
          </EmptyState>
        }
        noResults={`No deleted ${KINDS.find(([v]) => v === kind)?.[1].toLowerCase() ?? "records"}.`}
      />
    </div>
  );
}
