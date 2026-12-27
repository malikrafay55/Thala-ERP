import { File } from "../components/File";
import { useEffect, useMemo, useRef, useState } from "react";
import { MoreHorizontal, Search, UserPlus } from "lucide-react";
import type { ColumnDef } from "@tanstack/react-table";
import { toast } from "@/shared/ui/toast";
import type { Profile, PatientHit } from "../types";
import { archive, directory, DIRECTORY_QUERY_MAX, profile } from "../api";
import { ApiError } from "../../../shared/api/client";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { Tabs, TabsList, TabsTrigger } from "../../../shared/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { DataTable } from "../../../shared/ui/DataTable";
import { EmptyState } from "../../../shared/ui/states";
import { PersonAvatar } from "../../../shared/ui/PersonAvatar";
import { ArchiveDialog } from "../../../shared/components/ArchiveDialog";
import { useEmergency } from "../../../shared/ui/License";
import {
  formatDate,
  groupText,
  isoToday,
  plural,
} from "../../../shared/format";

/** Status filter: the four lifecycle choices staff ask for (M1 `lifecycle` filter). */
const STATUS_TABS: [value: string, label: string][] = [
  ["", "All"],
  ["active", "Active"],
  ["transferred", "Transferred"],
  ["deceased", "Deceased"],
];
const STATUS_TEXT: Record<string, string> = {
  transferred: "Transferred",
  completed_bmt: "Treatment completed (BMT)",
  deceased: "Deceased",
};
const DAY = 86_400_000;

/** Next transfusion in words: overdue in red, today in bold, stopped children muted. */
function NextDue({ row, today }: { row: PatientHit; today: string }) {
  if (row.stopped)
    return <span className="text-muted-foreground">Stopped</span>;
  if (!row.next_due) return null;
  const days = Math.round((Date.parse(row.next_due) - Date.parse(today)) / DAY);
  if (days < 0)
    return (
      <div className="leading-tight">
        <div className="font-semibold text-danger">
          Overdue {plural(-days, "day", "days")}
        </div>
        <div className="text-sm text-muted-foreground">
          Was due {formatDate(row.next_due)}
        </div>
      </div>
    );
  if (days === 0)
    return (
      <div className="leading-tight">
        <div className="font-semibold">Due today</div>
        <div className="text-sm text-muted-foreground">
          {formatDate(row.next_due)}
        </div>
      </div>
    );
  return (
    <div className="leading-tight">
      <div>{formatDate(row.next_due)}</div>
      <div className="text-sm text-muted-foreground">
        In {plural(days, "day", "days")}
      </div>
    </div>
  );
}

/** Patients: the directory (landing screen) or one child's unified profile. */
export function PatientCare({
  id,
  select,
  edit,
  record = false,
  visit = false,
  book = false,
  remove,
  start,
  title,
  village,
}: {
  id: string;
  select: (v: string, visit?: boolean) => void;
  edit: boolean;
  /** May record a transfusion (row menu Record visit). */
  record?: boolean;
  /** Open the profile on the new transfusion form. */
  visit?: boolean;
  /** Open the profile on Schedule transfusion (a child just registered). */
  book?: boolean;
  /** Full void on registration or Super Admin: may delete (archive) a child. */
  remove: boolean;
  start: (family?: string) => void;
  title: (t: string) => void;
  /** A village picked on the area map narrows the list until cleared. */
  village?: { village_id: string; name: string };
}) {
  const generation = useRef(0);
  const emergency = useEmergency(),
    [p, set] = useState<Profile>(),
    [rows, list] = useState<PatientHit[]>(),
    [next, setNext] = useState<string | null>(null),
    [q, setQ] = useState(""),
    [status, setStatus] = useState(""),
    [error, fail] = useState(""),
    [target, setTarget] = useState<PatientHit>(),
    [tick, refresh] = useState(0),
    [place, setPlace] = useState(village);
  const today = isoToday();
  useEffect(() => {
    if (!id) return;
    let active = true;
    set(undefined);
    fail("");
    profile(id)
      .then((r) => {
        if (!active) return;
        set(r.data);
        title(`${r.data.patient.full_name} (${r.data.patient.reg_no})`);
      })
      .catch((e) => active && fail(e.message));
    return () => {
      active = false;
    };
  }, [id]);
  useEffect(() => {
    generation.current++;
    setNext(null);
    if (id) return;
    let active = true;
    fail("");
    list(undefined);
    // A newer query or leaving the list cancels the lookup still in flight.
    const lookup = new AbortController();
    const timer = setTimeout(
      () =>
        directory(
          q.trim(),
          null,
          lookup.signal,
          status || undefined,
          place?.village_id,
        )
          .then((r) => {
            if (!active) return;
            list(r.data);
            setNext(r.meta.next_cursor);
          })
          .catch((e) => active && fail(e.message)),
      q ? 250 : 0,
    );
    return () => {
      active = false;
      generation.current++;
      clearTimeout(timer);
      lookup.abort();
    };
  }, [id, q, status, tick, place]);

  async function loadMore() {
    if (!next) return;
    const page = ++generation.current;
    try {
      const r = await directory(
        q.trim(),
        next,
        undefined,
        status || undefined,
        place?.village_id,
      );
      if (page !== generation.current) return;
      list((prev) => [...(prev ?? []), ...r.data]);
      setNext(r.meta.next_cursor);
    } catch (e) {
      if (page !== generation.current) return;
      // A cursor from before a restart: reload the first page.
      if (e instanceof ApiError && e.code === "STALE_CURSOR")
        refresh((n) => n + 1);
      else fail((e as Error).message);
    }
  }

  const canDelete = remove && !emergency;
  const canRecord = record && !emergency;
  // Last Hb is an optional column; the choice is kept on this computer.
  const [showHb, setShowHb] = useState(() => {
    try {
      return localStorage.getItem("patients.lastHb") === "1";
    } catch {
      return false;
    }
  });
  const toggleHb = (on: boolean) => {
    setShowHb(on);
    try {
      localStorage.setItem("patients.lastHb", on ? "1" : "0");
    } catch {
      /* Session only. */
    }
  };
  const columns = useMemo<ColumnDef<PatientHit, unknown>[]>(
    () => [
      {
        id: "name",
        accessorFn: (r) => r.full_name,
        header: "Name",
        cell: ({ row: { original: r } }) => (
          <div className="flex min-w-0 items-center gap-3">
            <PersonAvatar
              name={r.full_name}
              mediaId={r.photo_id}
              size="md"
              lazy
              className="max-sm:hidden"
            />
            <div className="min-w-0">
              <div className="font-semibold text-foreground">{r.full_name}</div>
              <div className="text-sm text-muted-foreground">
                Father {r.father_name}
              </div>
              {r.lifecycle_status !== "active" && (
                <div className="text-sm font-medium text-warn">
                  {STATUS_TEXT[r.lifecycle_status] ?? r.lifecycle_status}
                </div>
              )}
              <div className="text-sm text-muted-foreground tabular-nums sm:hidden">
                {r.reg_no}
              </div>
            </div>
          </div>
        ),
      },
      {
        id: "reg_no",
        accessorFn: (r) => r.reg_no,
        header: "Reg no",
        meta: { className: "max-sm:hidden whitespace-nowrap" },
        cell: ({ getValue }) => (
          <span className="tabular-nums">{getValue<string>()}</span>
        ),
      },
      {
        id: "area",
        header: "Village",
        enableSorting: false,
        meta: { className: "max-md:hidden" },
        cell: ({ row: { original: r } }) => {
          const [village, ...rest] = r.area.split(", ");
          return (
            <div className="min-w-0">
              <div>{village}</div>
              {rest.length > 0 && (
                <div className="text-sm text-muted-foreground">
                  {rest.join(", ")}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "blood_group",
        accessorFn: (r) => groupText(r.blood_group),
        header: "Blood group",
        enableSorting: false,
        meta: { className: "max-lg:hidden whitespace-nowrap" },
      },
      ...(showHb
        ? [
            {
              id: "last_hb",
              accessorFn: (r: PatientHit) => r.last_hb ?? undefined,
              sortUndefined: "last" as const,
              header: "Last Hb",
              meta: { numeric: true, className: "whitespace-nowrap" },
              cell: ({ row: { original: r } }) =>
                r.last_hb != null ? (
                  <div className="leading-tight">
                    <div className="tabular-nums">{r.last_hb}</div>
                    {r.last_hb_on && (
                      <div className="text-sm text-muted-foreground">
                        {formatDate(r.last_hb_on)}
                      </div>
                    )}
                  </div>
                ) : (
                  <span className="text-muted-foreground">Not recorded</span>
                ),
            } satisfies ColumnDef<PatientHit, unknown>,
          ]
        : []),
      {
        id: "next_due",
        // Stopped and unbooked children sort after every real date.
        accessorFn: (r) => (r.stopped ? undefined : (r.next_due ?? undefined)),
        sortUndefined: "last",
        sortDescFirst: false,
        header: "Next transfusion",
        meta: { className: "whitespace-nowrap" },
        cell: ({ row }) => <NextDue row={row.original} today={today} />,
      },
      {
        id: "actions",
        enableSorting: false,
        header: () => <span className="sr-only">More</span>,
        meta: { className: "w-12 text-right" },
        cell: ({ row: { original: r } }) => (
          <div
            className="flex justify-end"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={"More for " + r.full_name}
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem onSelect={() => select(r.id)}>
                  Open
                </DropdownMenuItem>
                {canRecord && !r.stopped && (
                  <DropdownMenuItem onSelect={() => select(r.id, true)}>
                    Record visit
                  </DropdownMenuItem>
                )}
                {canDelete && <DropdownMenuSeparator />}
                {canDelete && (
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setTarget(r)}
                  >
                    Delete
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [canDelete, canRecord, select, today, showHb],
  );

  if (id) {
    if (error)
      return (
        <p role="alert" className="text-danger">
          {error}
        </p>
      );
    if (!p) return <p role="status">Loading profile…</p>;
    return (
      <File
        initial={p}
        edit={edit}
        remove={remove && !emergency}
        start={start}
        select={select}
        removed={() => select("")}
        visit={visit}
        book={book}
      />
    );
  }
  const filtered = !!q.trim() || !!status || !!place;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-display font-semibold tracking-tight text-foreground">
            Patients
          </h1>
          <p className="mt-1 text-body text-muted-foreground">
            Every registered child. Search by registration number, name, father,
            phone or village.
          </p>
        </div>
        {edit && !emergency && (
          <Button onClick={() => start()}>
            <UserPlus className="size-4" aria-hidden />
            Register child
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-sm">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Filter patient list"
            value={q}
            placeholder="Name, father, reg no, phone or village"
            maxLength={DIRECTORY_QUERY_MAX}
            onChange={(e) => setQ(e.target.value)}
            className="h-9 pl-9"
          />
        </div>
        <Tabs value={status} onValueChange={setStatus}>
          <TabsList aria-label="Status">
            {STATUS_TABS.map(([value, label]) => (
              <TabsTrigger key={value || "all"} value={value} className="px-3">
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={showHb}
            onChange={(e) => toggleHb(e.target.checked)}
          />
          Show last Hb
        </label>
        {place && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            Children from {place.name}
            <Button
              variant="link"
              size="sm"
              onClick={() => setPlace(undefined)}
            >
              Show all villages
            </Button>
          </p>
        )}
      </div>
      <DataTable
        label="Patients"
        columns={columns}
        data={rows}
        getRowId={(r) => r.id}
        loading={!rows && !error}
        error={error || undefined}
        onRetry={() => refresh((n) => n + 1)}
        filtered={filtered}
        onRowClick={(r) => select(r.id)}
        rowLabel={(r) => `${r.full_name}, ${r.reg_no}`}
        hasMore={!!next}
        onLoadMore={loadMore}
        empty={
          <EmptyState
            icon={UserPlus}
            title="No children registered yet"
            action={
              edit &&
              !emergency && (
                <Button onClick={() => start()}>Register child</Button>
              )
            }
          >
            Registered children appear here with their area, status and next
            transfusion.
          </EmptyState>
        }
        noResults={
          q.trim()
            ? `No child matches "${q.trim()}". Check the spelling or search by registration number or phone.`
            : `No ${STATUS_TABS.find(([v]) => v === status)?.[1].toLowerCase() ?? ""} children.`
        }
      />
      {target && (
        <ArchiveDialog
          title="Delete child record"
          subject={`${target.full_name} (${target.reg_no})`}
          close={() => setTarget(undefined)}
          confirm={async (reason) => {
            await archive(target.id, target.updated_at, reason);
            toast.success(
              `${target.full_name} (${target.reg_no}) was deleted`,
              {
                description:
                  "A Super Admin can restore it from Deleted records in Settings.",
              },
            );
            setTarget(undefined);
            refresh((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
