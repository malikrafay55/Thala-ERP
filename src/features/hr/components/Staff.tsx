import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { MoreHorizontal, Search, UserPlus } from "lucide-react";
import { recordToast } from "../../../shared/ui/recordToast";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { DataTable } from "../../../shared/ui/DataTable";
import { EmptyState } from "../../../shared/ui/states";
import { PersonAvatar } from "../../../shared/ui/PersonAvatar";
import { ScreenHeader } from "../../../shared/ui/ScreenHeader";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { ChoiceField } from "../../../shared/ui/Fields";
import { field, today, val } from "../../../shared/ui/Care";
import { amount, paisa, post } from "../../../shared/ui/Finance";
import { request } from "../../../shared/api/client";
import { useList } from "../../../shared/hooks/useList";
import { formatDate, phoneText } from "../../../shared/format";
import { figure } from "../../../shared/format/figures";
import type { Staff, StaffInput } from "../../../shared/api/generated";

export const STAFF_STATUS: [string, string][] = [
  ["active", "Active"],
  ["on_leave", "On leave"],
  ["resigned", "Resigned"],
];
export const statusWord = (s: string) =>
  STAFF_STATUS.find(([v]) => v === s)?.[1] ?? s;

const phone = phoneText;
const cnic = (c: string) => c.replace(/^(\d{5})(\d{7})(\d)$/, "$1-$2-$3");

/** Staff directory: everyone on the payroll with their photo. */
export function Team({ write }: { write: boolean }) {
  const list = useList<Staff[]>("/staff?sort=name"),
    [old, select] = useState<Staff>(),
    [open, set] = useState(false),
    [q, search] = useState("");
  const rows = useMemo(
    () =>
      list.data?.filter((x) =>
        [x.name, x.phone, x.staff_code, x.designation]
          .join(" ")
          .toLowerCase()
          .includes(q.trim().toLowerCase()),
      ),
    [list.data, q],
  );
  const start = (x?: Staff) => {
    select(x);
    set(true);
  };
  const columns = useMemo<ColumnDef<Staff, unknown>[]>(
    () => [
      {
        id: "name",
        accessorFn: (x) => x.name,
        header: "Name",
        cell: ({ row: { original: x } }) => (
          <div className="flex min-w-0 items-center gap-3">
            <PersonAvatar
              name={x.name}
              mediaId={x.media_ids.at(-1)}
              size="md"
              lazy
            />
            <div className="min-w-0 leading-snug">
              <div className="font-semibold text-foreground">{x.name}</div>
              <div className="text-sm text-muted-foreground">
                {x.designation}
              </div>
            </div>
          </div>
        ),
      },
      {
        id: "code",
        accessorFn: (x) => x.staff_code,
        header: "Staff code",
        meta: { className: "whitespace-nowrap tabular-nums max-md:hidden" },
      },
      {
        id: "status",
        accessorFn: (x) => statusWord(x.status),
        header: "Status",
        meta: { className: "whitespace-nowrap" },
        cell: ({ row: { original: x } }) => (
          <span
            className={
              x.status === "active"
                ? "text-foreground"
                : x.status === "on_leave"
                  ? "font-medium text-warn"
                  : "text-muted-foreground"
            }
          >
            {statusWord(x.status)}
          </span>
        ),
      },
      {
        id: "joined",
        accessorFn: (x) => x.joined_on,
        header: "Joined",
        meta: { className: "whitespace-nowrap max-lg:hidden" },
        cell: ({ getValue }) => formatDate(getValue<string>()),
      },
      {
        id: "phone",
        accessorFn: (x) => x.phone,
        header: "Phone",
        enableSorting: false,
        meta: { className: "whitespace-nowrap tabular-nums max-lg:hidden" },
        cell: ({ getValue }) => phone(getValue<string>()),
      },
      {
        id: "salary",
        accessorFn: (x) => x.base_paisa,
        header: "Monthly salary (PKR)",
        meta: { numeric: true, className: "whitespace-nowrap" },
        cell: ({ getValue }) => figure(getValue<number>()),
      },
      {
        id: "actions",
        enableSorting: false,
        header: () => <span className="sr-only">More</span>,
        meta: { className: "w-12 text-right" },
        cell: ({ row: { original: x } }) =>
          write && (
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
                    aria-label={"More for " + x.name}
                  >
                    <MoreHorizontal className="size-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-40">
                  <DropdownMenuItem onSelect={() => start(x)}>
                    Edit staff
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ),
      },
    ],
    [write],
  );
  return (
    <div className="grid gap-4">
      <ScreenHeader
        title="Staff"
        description="Everyone who works at the centre, with their salary and contact details."
        actions={
          write && (
            <Button onClick={() => start()}>
              <UserPlus className="size-4" aria-hidden />
              Add staff
            </Button>
          )
        }
      />
      <div className="relative w-full max-w-sm">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          type="search"
          aria-label="Search staff"
          value={q}
          placeholder="Name, phone, staff code or job"
          onChange={(e) => search(e.target.value)}
          className="h-9 pl-9"
        />
      </div>
      <DataTable
        label="Staff"
        columns={columns}
        data={rows}
        getRowId={(x) => x.id}
        loading={list.loading}
        error={list.error}
        onRetry={list.refresh}
        filtered={!!q.trim()}
        onRowClick={write ? (x) => start(x) : undefined}
        rowLabel={(x) => `Edit ${x.name}`}
        empty={
          <EmptyState icon={UserPlus} title="No staff yet">
            Staff added here appear in attendance and salaries.
          </EmptyState>
        }
        noResults={`No staff match "${q.trim()}".`}
      />
      {open && (
        <FormSheet
          title={old ? "Edit " + old.name : "Add staff"}
          close={() => set(false)}
          purpose="staff_photo"
          save={async (f, media_ids) => {
            const v: StaffInput = {
              name: val(f, "name"),
              phone: val(f, "phone"),
              cnic: val(f, "cnic").replaceAll("-", ""),
              address: val(f, "address"),
              designation: val(f, "designation"),
              joined_on: val(f, "joined_on"),
              status: val(f, "status"),
              base_paisa: paisa(f, "base"),
              // A new photo is linked and shown; without one the old photo stays.
              media_ids,
            };
            const r = old
              ? await request<Staff>(
                  "/staff/" + old.id,
                  "PATCH",
                  { ...v, reason: val(f, "reason") },
                  old.updated_at,
                )
              : await post<Staff>("/staff", f, v);
            recordToast(v.name + (old ? " updated" : " added"), "", {
              label: "Change",
              run: () => start(r.data),
            });
            list.refresh();
            set(false);
          }}
        >
          {field("name", "Full name", "text", false, old?.name)}
          {field("designation", "Job", "text", false, old?.designation)}
          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            {field("phone", "Phone", "tel", false, old?.phone)}
            {field("cnic", "CNIC (13 digits)", "text", false, old?.cnic)}
          </div>
          {field("address", "Address", "text", false, old?.address)}
          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            {field(
              "joined_on",
              "Joined on",
              "date",
              false,
              old?.joined_on ?? today(),
            )}
            <ChoiceField
              label="Status"
              name="status"
              items={STAFF_STATUS}
              value={old?.status ?? "active"}
            />
          </div>
          {amount("base", "Monthly salary", old?.base_paisa)}
          {old && field("reason", "Reason for the change")}
          {old && (
            <p className="mt-1 block text-caption text-muted-foreground">
              CNIC {cnic(old.cnic)}. Joined {formatDate(old.joined_on)}.
            </p>
          )}
        </FormSheet>
      )}
    </div>
  );
}
