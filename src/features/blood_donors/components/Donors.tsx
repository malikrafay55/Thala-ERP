import { Textarea } from "@/shared/ui/textarea";
import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { HeartHandshake, MoreHorizontal, Search, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { ArchiveDialog } from "../../../shared/components/ArchiveDialog";
import { LocationCascader } from "../../../shared/components/LocationCascader";
import { ChoiceField, Field } from "../../../shared/ui/Fields";
import { DateField } from "../../../shared/ui/DateField";
import { useEmergency } from "../../../shared/ui/License";
import { bloodGroups, genders, type Choice } from "../../../shared/ui/vocab";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { DataTable } from "../../../shared/ui/DataTable";
import { EmptyState } from "../../../shared/ui/states";
import { PersonAvatar } from "../../../shared/ui/PersonAvatar";
import { Tabs, TabsList, TabsTrigger } from "../../../shared/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../../shared/ui/sheet";
import {
  AreaFilter,
  FilterSelect,
  PageHeader,
} from "../../../shared/ui/Filters";
import { field, today, val } from "../../../shared/ui/Care";
import { ApiError, request } from "../../../shared/api/client";
import { RemotePicker } from "../../../shared/components/RemotePicker";
import { formatDate, joinParts, placeName } from "../../../shared/format";
import {
  type Access,
  type Region,
  can,
  edit,
  usePages,
  groups,
  query,
} from "../../../shared/ui/Operations";
import { empty } from "../../../shared/ui/Operations";
import type {
  BloodDonor,
  BloodDonation,
  BloodDonorInput,
  BloodDonationInput,
} from "../../../shared/api/generated";

const STATUS: Choice[] = [
  ["eligible", "Can give blood"],
  ["temporarily_deferred", "Deferred for now"],
  ["permanently_deferred", "Deferred permanently"],
];
const deferred = (d: BloodDonor) => d.status !== "eligible";
/** Why Log donation is off for this donor, in plain words. */
const refusal = (d: BloodDonor) =>
  d.status === "permanently_deferred"
    ? "Deferred permanently. This donor cannot give blood."
    : "Deferred. Change the status when the donor can give again.";
/** Eligible, but the last donation was less than 90 days ago. */
const waiting = (d: BloodDonor) =>
  d.status === "eligible" &&
  !!d.next_eligible_date &&
  d.next_eligible_date > today();
/** Why Log donation is off while the donor waits out the 90 days. */
const notYet = (d: BloodDonor) =>
  "Gave blood less than 90 days ago. Can give again from " +
  formatDate(d.next_eligible_date) +
  ". An old paper record can still be entered from the menu.";
const age = (dob: string) =>
  Number(today().slice(0, 4)) -
  Number(dob.slice(0, 4)) -
  Number(today().slice(5) < dob.slice(5));

/**
 * Whether the donor can give, in words and colour (owner decision D1: a deferral has
 * no end date, so a deferred donor never shows "Now").
 */
function CanGive({ d }: { d: BloodDonor }) {
  if (d.status === "permanently_deferred")
    return (
      <span className="font-semibold text-danger">Deferred permanently</span>
    );
  if (d.status !== "eligible")
    return <span className="font-semibold text-warn">Deferred</span>;
  if (d.reserved)
    return <span className="font-semibold">Assigned to a transfusion</span>;
  if (d.ready) return <span className="font-semibold text-ok">Ready now</span>;
  return <span>From {formatDate(d.next_eligible_date)}</span>;
}

/** A donor's recorded donations, newest first, with Change donor for those allowed (D11). */
function History({
  donor,
  change,
}: {
  donor: BloodDonor;
  change?: (r: BloodDonation) => void;
}) {
  // Newest first from the server, 50 at a time, so a long history never loads whole.
  const {
    rows: sorted,
    error,
    loading,
    more,
  } = usePages<BloodDonation>("/blood-donations?donor_id=" + donor.id);
  return (
    <div className="grid gap-4 px-4 pb-6">
      {deferred(donor) && (
        <p className="text-sm">
          <span
            className={
              "font-semibold " +
              (donor.status === "permanently_deferred"
                ? "text-danger"
                : "text-warn")
            }
          >
            {donor.eligibility_note ?? "Deferred"}.
          </span>{" "}
          {donor.reason ? "Reason: " + donor.reason + "." : ""} New donations
          cannot be logged for this donor.
        </p>
      )}
      {error}
      {!error && !loading && !sorted.length && (
        <p className="text-sm text-muted-foreground">
          No donations recorded yet.
        </p>
      )}
      {sorted.length > 0 && (
        <ul className="border-t">
          {sorted.map((r) => (
            <li
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-3 border-b py-3"
            >
              <div className="min-w-0 text-sm">
                <div className="font-semibold">{formatDate(r.donated_on)}</div>
                <div className="text-muted-foreground">
                  {[
                    r.facility || "At the centre",
                    r.transfusion_id ? "linked to a transfusion" : "",
                    r.notes ?? "",
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </div>
              </div>
              {change && (
                <Button variant="outline" size="sm" onClick={() => change(r)}>
                  Change donor
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {more && <div className="justify-self-start">{more}</div>}
    </div>
  );
}

export function Donors({
  p,
  superAdmin,
  village,
}: {
  p: Access;
  superAdmin: boolean;
  /** A village picked on the area map: the list opens filtered to it. */
  village?: Region & { name: string };
}) {
  const emergency = useEmergency(),
    write = edit(p, "blood_donors") && !emergency,
    remove = (superAdmin || p.blood_donors === "full_void") && !emergency,
    // Owner decision D11: default until confirmed (Change donor needs full void).
    replace = remove,
    [target, setTarget] = useState<BloodDonor>(),
    [group, setGroup] = useState(""),
    [q, setQ] = useState(""),
    [ready, setReady] = useState(""),
    [area, setArea] = useState<Region>(
      village
        ? {
            district_id: village.district_id,
            tehsil_id: village.tehsil_id,
            village_id: village.village_id,
          }
        : empty,
    ),
    [place, loc] = useState(empty),
    [mode, open] = useState(""),
    [row, set] = useState<BloodDonor>(),
    [history, showHistory] = useState<BloodDonor>(),
    [donation, setDonation] = useState<BloodDonation>(),
    [chosen, setChosen] = useState<BloodDonor>(),
    // Log donation: the server said the donor gave less than 90 days ago, so the form
    // offers to enter it as an old paper record with a reason.
    [offerOld, setOfferOld] = useState(false),
    [historical, setHistorical] = useState(false);
  const { rows, error, refresh, more, loading } = usePages<BloodDonor>(
    "/blood-donors" +
      query({
        ...area,
        blood_group: group,
        q,
        eligible_today: String(!!ready),
      }),
  );
  function start(m: string, d?: BloodDonor, old = false) {
    set(d);
    setOfferOld(old);
    setHistorical(old);
    loc(
      d
        ? {
            district_id: d.district_id,
            tehsil_id: d.tehsil_id,
            village_id: d.village_id,
          }
        : empty,
    );
    open(m);
  }
  async function save(f: FormData) {
    const url = "/blood-donors/" + row?.id,
      key = val(f, "submission_id");
    if (mode === "Log donation" && row)
      try {
        await request(
          "/blood-donations",
          "POST",
          {
            donor_id: row.id,
            donated_on: val(f, "donated_on"),
            facility: val(f, "facility") || null,
            notes: val(f, "notes") || null,
            transfusion_id: null,
            ...(historical
              ? { historical: true, reason: val(f, "old_reason") }
              : {}),
          } satisfies BloodDonationInput,
          undefined,
          key,
        );
      } catch (e) {
        if (e instanceof ApiError && e.code === "DONOR_COOLDOWN")
          setOfferOld(true);
        throw e;
      }
    else if (mode === "Change status")
      await request(
        url + "/status",
        "POST",
        { status: val(f, "status"), reason: val(f, "reason") },
        row?.updated_at,
        key,
      );
    else {
      const last = val(f, "last_donation_date") || null;
      const input = {
        name: val(f, "name"),
        phone: val(f, "phone"),
        gender: val(f, "gender"),
        dob: val(f, "dob"),
        blood_group: val(f, "blood_group"),
        village_id: place.village_id,
      };
      if (row)
        try {
          await request(
            url,
            "PATCH",
            {
              ...input,
              ...(last && last !== row.last_donation_date
                ? {
                    last_donation_date: last,
                    ...(historical ? { historical: true } : {}),
                  }
                : {}),
              reason: val(f, "reason"),
            },
            row.updated_at,
          );
        } catch (e) {
          if (e instanceof ApiError && e.code === "DONOR_COOLDOWN")
            setOfferOld(true);
          throw e;
        }
      else
        await request(
          "/blood-donors",
          "POST",
          {
            ...input,
            status: val(f, "status"),
            reason: val(f, "reason") || null,
            last_donation_date: last,
          } satisfies BloodDonorInput,
          undefined,
          key,
        );
    }
    open("");
    refresh();
  }
  async function moveDonation(f: FormData) {
    if (!donation) return;
    await request(
      "/blood-donations/" + donation.id + "/replace",
      "POST",
      { donor_id: val(f, "donor_id"), reason: val(f, "reason") },
      donation.updated_at,
      val(f, "submission_id"),
    );
    const to = chosen;
    toast.success(
      "Donation of " +
        formatDate(donation.donated_on) +
        " moved to " +
        (to?.name ?? "the other donor") +
        ".",
    );
    setDonation(undefined);
    showHistory(undefined);
    refresh();
  }

  const columns = useMemo<ColumnDef<BloodDonor, unknown>[]>(
    () => [
      {
        id: "name",
        accessorFn: (d) => d.name,
        header: "Donor",
        cell: ({ row: { original: d } }) => (
          <div className="flex min-w-0 items-center gap-3">
            <PersonAvatar name={d.name} size="md" className="max-sm:hidden" />
            <div className="min-w-0">
              <div className="font-semibold text-foreground">{d.name}</div>
              <div className="text-sm text-muted-foreground tabular-nums">
                {d.phone}
              </div>
              <div className="text-sm text-muted-foreground">
                {genders.find(([v]) => v === d.gender.toLowerCase())?.[1] ??
                  d.gender}
                , age {age(d.dob)}
              </div>
            </div>
          </div>
        ),
      },
      {
        id: "blood_group",
        accessorFn: (d) => d.blood_group,
        header: "Blood group",
        meta: { className: "whitespace-nowrap" },
      },
      {
        id: "area",
        header: "Village",
        enableSorting: false,
        meta: { className: "max-md:hidden" },
        cell: ({ row: { original: d } }) => {
          const [first, ...rest] = d.area.split(", ");
          return (
            <div className="min-w-0">
              <div>{first}</div>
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
        id: "last",
        accessorFn: (d) => d.last_donation_date ?? undefined,
        sortUndefined: "last",
        header: "Last donation",
        meta: { className: "whitespace-nowrap max-lg:hidden" },
        cell: ({ row: { original: d } }) =>
          d.last_donation_date ? (
            formatDate(d.last_donation_date)
          ) : (
            <span className="text-muted-foreground">Not recorded</span>
          ),
      },
      {
        id: "status",
        header: "Can give",
        enableSorting: false,
        cell: ({ row: { original: d } }) => (
          <div className="min-w-0 leading-tight">
            <CanGive d={d} />
            {deferred(d) && d.reason && (
              <div className="text-sm text-muted-foreground">{d.reason}</div>
            )}
          </div>
        ),
      },
      {
        id: "actions",
        enableSorting: false,
        header: () => <span className="block text-right">Actions</span>,
        meta: { className: "w-px whitespace-nowrap text-right" },
        cell: ({ row: { original: d } }) => (
          <div
            className="flex items-center justify-end gap-1"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {write && (
              <span
                className="inline-flex"
                title={
                  deferred(d) ? refusal(d) : waiting(d) ? notYet(d) : undefined
                }
              >
                <Button
                  variant="outline"
                  size="sm"
                  disabled={deferred(d) || waiting(d)}
                  aria-describedby={
                    deferred(d) || waiting(d) ? "refusal-" + d.id : undefined
                  }
                  onClick={() => start("Log donation", d)}
                >
                  Log donation
                </Button>
                {(deferred(d) || waiting(d)) && (
                  <span id={"refusal-" + d.id} className="sr-only">
                    {deferred(d) ? refusal(d) : notYet(d)}
                  </span>
                )}
              </span>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={"More for " + d.name}
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onSelect={() => showHistory(d)}>
                  Donation history
                </DropdownMenuItem>
                {write && (
                  <>
                    {waiting(d) && (
                      <DropdownMenuItem
                        onSelect={() => start("Log donation", d, true)}
                      >
                        Enter an old paper record
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      onSelect={() => start("Change status", d)}
                    >
                      Change status
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => start("Edit donor", d)}>
                      Edit donor
                    </DropdownMenuItem>
                  </>
                )}
                {remove && <DropdownMenuSeparator />}
                {remove && (
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setTarget(d)}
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
    [write, remove],
  );

  const filtered = !!(q || group || ready || area.district_id);
  return (
    <div className="grid gap-4">
      <PageHeader
        title="Blood donors"
        description="Find a ready donor fast. A donor can give again 90 days after the last donation."
        actions={
          write && (
            <Button onClick={() => start("Add blood donor")}>
              <UserPlus className="size-4" aria-hidden />
              Add blood donor
            </Button>
          )
        }
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid w-full min-w-0 gap-1.5 sm:w-80">
          <label
            htmlFor="donor-search"
            className="text-sm text-muted-foreground"
          >
            Search donors
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="donor-search"
              type="search"
              value={q}
              placeholder="Name or phone"
              onChange={(e) => setQ(e.target.value)}
              className="h-9 pl-9"
            />
          </div>
        </div>
        <FilterSelect
          label="Blood group"
          name="blood-group"
          value={group}
          onChange={setGroup}
          all="All groups"
          items={groups.map((g) => [g, g])}
        />
        {can(p, "locations") && <AreaFilter value={area} change={setArea} />}
        <Tabs
          value={ready}
          onValueChange={setReady}
          className="max-w-full min-w-0"
        >
          <TabsList aria-label="Show" className="h-auto flex-wrap">
            <TabsTrigger value="" className="px-3">
              All donors
            </TabsTrigger>
            <TabsTrigger value="ready" className="px-3">
              Ready today
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      {village && area.village_id === village.village_id && (
        <p className="text-sm text-muted-foreground">
          Donors from {village.name}.{" "}
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0"
            onClick={() => setArea(empty)}
          >
            Show all villages
          </Button>
        </p>
      )}
      <DataTable
        label="Blood donors"
        columns={columns}
        data={rows}
        loading={loading}
        getRowId={(d) => d.id}
        error={error ? "Blood donors could not be loaded." : undefined}
        onRetry={refresh}
        filtered={filtered}
        onRowClick={(d) => showHistory(d)}
        rowLabel={(d) => "Donation history of " + d.name}
        empty={
          <EmptyState icon={HeartHandshake} title="No blood donors yet">
            Add your first blood donor to start building the emergency list.
          </EmptyState>
        }
        noResults='No donors match. Try another blood group or area, or choose "All donors".'
      />
      {more}
      <Sheet
        open={!!history && !donation}
        onOpenChange={(o) => !o && showHistory(undefined)}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle>Donation history</SheetTitle>
            <SheetDescription>
              {history &&
                history.name +
                  ", blood group " +
                  history.blood_group +
                  ". Each donation keeps its date and centre."}
            </SheetDescription>
          </SheetHeader>
          {history && (
            <History
              key={history.updated_at}
              donor={history}
              change={
                replace
                  ? (r) => {
                      setChosen(undefined);
                      setDonation(r);
                    }
                  : undefined
              }
            />
          )}
        </SheetContent>
      </Sheet>
      {target && (
        <ArchiveDialog
          title="Delete blood donor"
          subject={`${target.name} (${target.blood_group}, ${target.phone})`}
          warning={
            target.reserved
              ? "This donor is assigned to an upcoming transfusion. Deleting releases that assignment back to pending."
              : undefined
          }
          close={() => setTarget(undefined)}
          confirm={async (reason) => {
            await request(
              "/blood-donors/" + target.id,
              "DELETE",
              { reason },
              target.updated_at,
            );
            toast.success(
              `${target.name} was deleted. A Super Admin can restore the donor from Deleted records.`,
            );
            setTarget(undefined);
            refresh();
          }}
        />
      )}
      {donation && history && (
        <FormSheet
          title="Change donor"
          description={
            "The donation of " +
            formatDate(donation.donated_on) +
            " is recorded for " +
            history.name +
            ". Move it to the person who actually gave. Both donors' last donation dates are worked out again."
          }
          submitLabel="Move donation"
          close={() => setDonation(undefined)}
          save={moveDonation}
        >
          <RemotePicker<BloodDonor>
            label="Donor who actually gave"
            name="donor_id"
            path="/blood-donors"
            required
            value={chosen?.id ?? ""}
            selected={chosen}
            exclude={donation.donor_id}
            pick={setChosen}
            option={(d) => ({
              label: d.name + " (" + d.blood_group + ")",
              hint: joinParts([d.phone, placeName(d.area)]),
            })}
          />
          {chosen && deferred(chosen) && (
            <p role="note">
              {chosen.name} is {chosen.eligibility_note?.toLowerCase()}. The
              donation can still be moved; the note is kept in the audit log.
            </p>
          )}
          {field("reason", "Reason for the change")}
        </FormSheet>
      )}
      {mode && (
        <FormSheet
          title={mode}
          description={
            mode === "Log donation" && row
              ? row.name + ", blood group " + row.blood_group
              : undefined
          }
          close={() => open("")}
          save={save}
        >
          {mode === "Log donation" ? (
            <>
              {field(
                "donated_on",
                "Donated on",
                "date",
                false,
                historical ? "" : today(),
              )}
              {field("facility", "Other centre (if not here)", "text", true)}
              {field("notes", "Notes", "text", true)}
              {offerOld && (
                <label className="flex gap-2">
                  <input
                    className="w-auto!"
                    type="checkbox"
                    checked={historical}
                    onChange={(e) => setHistorical(e.target.checked)}
                  />
                  This is an old paper record
                </label>
              )}
              {offerOld && historical && (
                <label>
                  Why this old donation is entered now
                  <Textarea
                    name="old_reason"
                    required
                    maxLength={500}
                    rows={3}
                    dir="auto"
                  />
                  <small className="mt-1 block text-caption text-muted-foreground">
                    Only for a donation given before today. The reason is kept
                    in the audit log.
                  </small>
                </label>
              )}
            </>
          ) : (
            <>
              {mode !== "Change status" && (
                <>
                  <Field
                    name="name"
                    label="Full name"
                    required
                    value={row?.name}
                    maxLength={120}
                  />
                  <Field
                    name="phone"
                    label="Phone or WhatsApp"
                    type="tel"
                    required
                    value={row?.phone}
                  />
                  <label>
                    Date of birth
                    <DateField
                      name="dob"
                      required
                      defaultValue={row?.dob}
                      className="mt-1.5"
                    />
                  </label>
                  <ChoiceField
                    name="gender"
                    label="Gender"
                    items={genders}
                    value={row?.gender.toLowerCase()}
                    placeholder="Select gender"
                  />
                  <ChoiceField
                    name="blood_group"
                    label="Blood group"
                    items={bloodGroups}
                    value={row?.blood_group}
                    placeholder="Select blood group"
                  />
                  {can(p, "locations") ? (
                    <LocationCascader
                      value={place}
                      change={loc}
                      defaultDistrict={row ? undefined : "Kotli"}
                      allowCreate={edit(p, "locations")}
                    />
                  ) : (
                    <p role="alert">
                      Location access is required to select a village.
                    </p>
                  )}
                  <label>
                    Last donation date (optional)
                    <DateField
                      name="last_donation_date"
                      defaultValue={row?.last_donation_date}
                      className="mt-1.5"
                    />
                    <small className="mt-1 block text-caption text-muted-foreground">
                      The donor can give again 90 days after this date. A date
                      within 90 days of another donation requires marking it as
                      an old paper record.
                    </small>
                  </label>
                  {mode === "Edit donor" && offerOld && (
                    <label className="flex gap-2">
                      <input
                        className="w-auto!"
                        type="checkbox"
                        checked={historical}
                        onChange={(e) => setHistorical(e.target.checked)}
                      />
                      This is an old paper record (uses the reason for change
                      below)
                    </label>
                  )}
                </>
              )}
              {mode !== "Edit donor" && (
                <ChoiceField
                  name="status"
                  label="Donor status"
                  items={STATUS}
                  value={row?.status ?? "eligible"}
                />
              )}
              {field(
                "reason",
                row
                  ? "Reason for change"
                  : "Reason for deferral (needed unless the donor can give)",
                "text",
                !row,
              )}
            </>
          )}
        </FormSheet>
      )}
    </div>
  );
}
