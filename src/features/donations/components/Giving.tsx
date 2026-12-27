import { useEffect, useMemo, useState } from "react";
import { FUNDS, METHODS } from "../vocab";
import type { ColumnDef } from "@tanstack/react-table";
import {
  ChevronLeft,
  HandCoins,
  MoreHorizontal,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { recordToast } from "../../../shared/ui/recordToast";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../shared/ui/select";
import { DataTable } from "../../../shared/ui/DataTable";
import { EmptyState } from "../../../shared/ui/states";
import { ScreenHeader, Notice } from "../../../shared/ui/ScreenHeader";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { usePrintPreview } from "../../../shared/ui/PrintPreview";
import { field, today, val } from "../../../shared/ui/Care";
import { all, request } from "../../../shared/api/client";
import { amount, opt, paisa, post } from "../../../shared/ui/Finance";
import { ArchiveDialog } from "../../../shared/components/ArchiveDialog";
import {
  LocationCascader,
  noRegion,
  type Region,
} from "../../../shared/components/LocationCascader";
import {
  ChoiceField,
  CountryField,
  Field,
  country,
} from "../../../shared/ui/Fields";
import { useEmergency } from "../../../shared/ui/License";
import { useList } from "../../../shared/hooks/useList";
import { quick, useQuick } from "../../actions/QuickActions";
import { MoneySummary, SummaryRow } from "../../../shared/ui/MoneySummary";
import {
  donorGiving,
  donorMix,
  inFilter,
  isRegular,
  monthGiving,
  pledgeState,
  type DonorFilter,
  type PledgeState,
} from "../giving";
import {
  formatDate,
  formatMonth,
  joinParts,
  phoneText,
} from "../../../shared/format";
import { figure, rupees } from "../../../shared/format/figures";
import { cn } from "../../../shared/ui/utils";
import type {
  FinancialDonor,
  FinancialDonorInput,
  Donation,
  DonationInput,
  Pledge,
  PaymentAccount,
} from "../../../shared/api/generated";

// Stored values follow the server vocabulary (shared/ui/vocab.ts); labels in sentence case.
const DONOR_TYPES: [string, string][] = [
  ["one_time", "One time"],
  ["monthly", "Monthly, with a pledge"],
  ["institutional", "Organisation"],
];
const word = (list: [string, string][], v: string) =>
  list.find(([k]) => k === v)?.[1] ?? v.replaceAll("_", " ");

const FILTERS: [DonorFilter, string][] = [
  ["all", "Everyone"],
  ["regular", "Regular"],
  ["one_off", "One-off"],
  ["behind", "Behind on pledge"],
];

/** Donors who give money to the centre: list, one donor, pledges and receipts. */
export function Giving({
  write,
  remove,
  locations,
  addVillages,
  village,
}: {
  write: boolean;
  /** Full void on donations or Super Admin. */
  remove: boolean;
  locations: boolean;
  addVillages: boolean;
  /** A village picked on the area map narrows the donor list until cleared. */
  village?: { village_id: string; name: string };
}) {
  const emergency = useEmergency(),
    [id, set] = useState(""),
    [mode, open] = useState(""),
    [year, choose] = useState(today().slice(0, 4)),
    [method, pay] = useState("cash"),
    [kind, setKind] = useState("one_time"),
    [place, setPlace] = useState<Region>(noRegion),
    [q, search] = useState(""),
    [filter, setFilter] = useState<DonorFilter>("all"),
    [target, setTarget] = useState<{ donor: FinancialDonor; gifts: number }>(),
    [from, setFrom] = useState(village);
  const donors = useList<FinancialDonor[]>(
      "/financial-donors?sort=name" +
        (from ? "&village_id=" + encodeURIComponent(from.village_id) : ""),
    ),
    // One donor: all of their donations. The list reads this year's donations (paged in
    // SQL) for the month summary and each donor's last gift and year total.
    gifts = useList<Donation[]>(
      id ? "/donations?sort=date&donor_id=" + id : "",
    ),
    day = today(),
    monthStart = day.slice(0, 7) + "-01",
    thisYear = day.slice(0, 4),
    yearGifts = useList<Donation[]>(
      id ? "" : `/donations?sort=date&from=${thisYear}-01-01&to=${day}`,
    ),
    // On a donor, only that donor's overdue pledge (M1 donor_id filter).
    due = useList<Pledge[]>(
      "/pledges/overdue" + (id ? "?donor_id=" + id : ""),
      false,
    ),
    accounts = useList<PaymentAccount[]>(
      write ? "/payment-accounts" : "",
      false,
    );
  const print = usePrintPreview();
  const desk = useQuick();
  const d = donors.data?.find((x) => x.id === id),
    old = mode === "Edit donor" ? d : undefined,
    showPledge = kind === "monthly",
    dropsPledge = !showPledge && !!old && old.pledge_paisa > 0,
    canWrite = write && !emergency,
    canRemove = remove && !emergency;
  function refresh() {
    donors.refresh();
    gifts.refresh();
    due.refresh();
    yearGifts.refresh();
    open("");
  }
  // A donation saved from the Receive donation drawer changes the summary and the list.
  useEffect(() => {
    const again = () => {
      donors.refresh();
      gifts.refresh();
      due.refresh();
      yearGifts.refresh();
    };
    window.addEventListener("donation-saved", again);
    return () => window.removeEventListener("donation-saved", again);
  });
  function startDonor(m: "Add donor" | "Edit donor") {
    const row = m === "Edit donor" ? d : undefined;
    setKind(row?.kind ?? "one_time");
    setPlace(
      row
        ? {
            district_id: row.district_id ?? "",
            tehsil_id: row.tehsil_id ?? "",
            village_id: row.village_id ?? "",
          }
        : noRegion,
    );
    open(m);
  }
  async function askDelete(x: FinancialDonor) {
    const rows = await all<Donation>("/donations?donor_id=" + x.id);
    setTarget({ donor: x, gifts: rows.length });
  }
  const states = useMemo(() => {
    const m = new Map<string, PledgeState>();
    for (const x of donors.data ?? [])
      m.set(
        x.id,
        pledgeState(
          x,
          due.data?.find((p) => p.donor_id === x.id),
          day,
        ),
      );
    return m;
  }, [donors.data, due.data, day]);
  const given = useMemo(
    () => donorGiving(yearGifts.data ?? []),
    [yearGifts.data],
  );
  const matches = useMemo(
    () =>
      donors.data?.filter(
        (x) =>
          inFilter(filter, x, states.get(x.id) ?? { kind: "none" }, day) &&
          [x.name, x.phone, x.email, x.city, x.country]
            .join(" ")
            .toLowerCase()
            .includes(q.trim().toLowerCase()),
      ),
    [donors.data, q, filter, states, day],
  );

  const donorColumns = useMemo<ColumnDef<FinancialDonor, unknown>[]>(
    () => [
      {
        id: "name",
        accessorFn: (x) => x.name,
        header: "Donor",
        cell: ({ row: { original: x } }) => (
          <div className="leading-snug">
            <div className="font-semibold text-foreground">{x.name}</div>
            <div className="text-sm text-muted-foreground">
              {joinParts([x.city, x.country])}
            </div>
          </div>
        ),
      },
      {
        id: "kind",
        accessorFn: (x) => (isRegular(x, day) ? 0 : 1),
        header: "Gives",
        meta: { className: "whitespace-nowrap max-md:hidden" },
        cell: ({ row: { original: x } }) =>
          isRegular(x, day) ? (
            <div className="leading-snug">
              <div>Every month</div>
              <div className="text-sm text-muted-foreground">
                {rupees(x.pledge_paisa)} pledged
              </div>
            </div>
          ) : (
            <div className="leading-snug">
              <div>Now and then</div>
              {x.kind === "institutional" && (
                <div className="text-sm text-muted-foreground">
                  Organisation
                </div>
              )}
            </div>
          ),
      },
      {
        id: "last",
        accessorFn: (x) => given.get(x.id)?.last_on ?? "",
        header: "Last gift",
        meta: { className: "whitespace-nowrap" },
        cell: ({ row: { original: x } }) => {
          const g = given.get(x.id);
          if (!g?.last_on)
            return (
              <span className="text-muted-foreground">None in {thisYear}</span>
            );
          return (
            <div className="leading-snug">
              <div>{formatDate(g.last_on)}</div>
              <div className="text-sm text-muted-foreground">
                {g.last_method === "in_kind"
                  ? "Goods worth " + rupees(g.last_paisa)
                  : rupees(g.last_paisa) + " to " + word(FUNDS, g.last_fund)}
              </div>
            </div>
          );
        },
      },
      {
        id: "year",
        accessorFn: (x) => given.get(x.id)?.year_paisa ?? 0,
        header: `Total in ${thisYear} (PKR)`,
        meta: { numeric: true, className: "whitespace-nowrap" },
        cell: ({ getValue }) => figure(getValue<number>()),
      },
      {
        id: "pledge",
        accessorFn: (x) => {
          const st = states.get(x.id);
          return st?.kind === "behind" ? -st.short : st?.kind === "ok" ? 1 : 2;
        },
        header: "Pledge",
        meta: { className: "whitespace-nowrap max-sm:hidden" },
        cell: ({ row: { original: x } }) => {
          const st = states.get(x.id) ?? { kind: "none" };
          if (st.kind === "behind")
            return (
              <div className="leading-snug">
                <div className="font-semibold text-danger">
                  {rupees(st.short)} behind
                </div>
                <div className="text-sm text-muted-foreground">{st.months}</div>
              </div>
            );
          return st.kind === "ok" ? (
            <span>Up to date</span>
          ) : (
            <span className="text-muted-foreground">No pledge</span>
          );
        },
      },
      {
        id: "actions",
        enableSorting: false,
        header: () => <span className="sr-only">More</span>,
        meta: { className: "w-12 text-right" },
        cell: ({ row: { original: x } }) => (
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
                <DropdownMenuItem onSelect={() => set(x.id)}>
                  Open
                </DropdownMenuItem>
                {canRemove && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => void askDelete(x)}
                    >
                      Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [canRemove, given, states, day, thisYear],
  );

  const giftColumns = useMemo<ColumnDef<Donation, unknown>[]>(
    () => [
      {
        id: "received",
        accessorFn: (x) => x.received_on,
        header: "Received",
        meta: { className: "whitespace-nowrap" },
        cell: ({ getValue }) => formatDate(getValue<string>()),
      },
      {
        id: "receipt",
        accessorFn: (x) => x.receipt_no.trim(),
        header: "Receipt",
        meta: { className: "whitespace-nowrap tabular-nums" },
      },
      ...(id
        ? []
        : [
            {
              id: "donor",
              accessorFn: (x: Donation) => x.donor,
              header: "Donor",
            } satisfies ColumnDef<Donation, unknown>,
          ]),
      {
        id: "how",
        header: "How",
        enableSorting: false,
        cell: ({ row: { original: x } }) => (
          <div className="leading-snug">
            <div className={x.voided ? "line-through" : undefined}>
              {joinParts([
                word(METHODS, x.method).replace(/ \(.*\)$/, ""),
                x.reference ? "ref " + x.reference : "",
              ])}
            </div>
            <div className="text-sm text-muted-foreground">
              {x.voided
                ? "Cancelled"
                : joinParts([word(FUNDS, x.fund) + " fund", x.notes])}
            </div>
          </div>
        ),
      },
      {
        id: "amount",
        accessorFn: (x) => x.amount_paisa,
        header: "Amount (PKR)",
        meta: { numeric: true, className: "whitespace-nowrap" },
        cell: ({ row: { original: x } }) => (
          <span
            className={
              x.voided ? "text-muted-foreground line-through" : "font-medium"
            }
          >
            {figure(x.amount_paisa)}
          </span>
        ),
      },
      {
        id: "actions",
        enableSorting: false,
        header: () => <span className="sr-only">More</span>,
        meta: { className: "w-12 text-right" },
        cell: ({ row: { original: x } }) =>
          print.available && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={"More for receipt " + x.receipt_no.trim()}
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem
                  onSelect={() =>
                    void print.open(
                      "receipt",
                      x.id,
                      "Receipt " + x.receipt_no.trim(),
                    )
                  }
                >
                  Print receipt
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void copyReceipt(x)}>
                  Copy receipt text
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ),
      },
    ],
    [id, print.available],
  );

  async function copyReceipt(x: Donation) {
    try {
      const r = await request<{ text: string | null }>(
        "/outputs/receipt",
        "POST",
        { id: x.id, format: "text" },
      );
      if (r.data.text) await navigator.clipboard.writeText(r.data.text);
      toast.success("Copied", {
        description: "Receipt " + x.receipt_no.trim() + " is ready to paste.",
      });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const loadError =
    donors.error ||
    gifts.error ||
    due.error ||
    accounts.error ||
    yearGifts.error ||
    print.error;
  const years = Array.from({ length: 6 }, (_, i) =>
    String(Number(today().slice(0, 4)) - i),
  );

  return (
    <div className="grid gap-4">
      {d ? (
        <>
          <div>
            <Button
              variant="ghost"
              size="sm"
              className="-ml-2"
              onClick={() => set("")}
            >
              <ChevronLeft className="size-4" aria-hidden />
              Back to all donors
            </Button>
          </div>
          <ScreenHeader
            title={d.name}
            description={
              word(DONOR_TYPES, d.kind) +
              (d.pledge_paisa > 0
                ? `. Pledged ${rupees(d.pledge_paisa)} a month from ${formatDate(d.pledge_start)}${d.pledge_end ? " to " + formatDate(d.pledge_end) : ""}.`
                : ".")
            }
            actions={
              <>
                {canRemove && (
                  <Button
                    variant="subtleDanger"
                    onClick={() => void askDelete(d)}
                  >
                    <Trash2 className="size-4" aria-hidden />
                    Delete
                  </Button>
                )}
                {canWrite && (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => startDonor("Edit donor")}
                    >
                      Edit donor
                    </Button>
                    <Button
                      onClick={() => {
                        pay("cash");
                        open("Record donation");
                      }}
                    >
                      Record donation
                    </Button>
                  </>
                )}
              </>
            }
          />
        </>
      ) : (
        <ScreenHeader
          title="Donors"
          description="People and organisations who give money to the centre, their pledges and receipts."
          actions={
            (canWrite || desk.donation) && (
              <>
                {canWrite && (
                  <Button
                    variant="outline"
                    onClick={() => startDonor("Add donor")}
                  >
                    Add donor
                  </Button>
                )}
                {desk.donation && (
                  <Button onClick={() => quick({ kind: "receive-donation" })}>
                    Receive donation
                  </Button>
                )}
              </>
            )
          }
        />
      )}
      {loadError && (
        <p role="alert" className="text-danger">
          {loadError}
        </p>
      )}
      {from && !d && (
        <p role="status" className="text-sm text-muted-foreground">
          Donors from {from.name}.{" "}
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0"
            onClick={() => setFrom(undefined)}
          >
            Show all villages
          </Button>
        </p>
      )}

      {d ? (
        <>
          <dl className="grid gap-x-8 gap-y-3 rounded-lg border bg-card px-5 py-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Phone", d.phone ? phoneText(d.phone) : d.phone],
              ["Email", d.email],
              ["City", d.city],
              ["Country", d.country],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-sm text-muted-foreground">{k}</dt>
                <dd className={v ? undefined : "text-muted-foreground"}>
                  {v || "Not recorded"}
                </dd>
              </div>
            ))}
          </dl>
          {(due.data?.length ?? 0) > 0 && (
            <Notice
              tone="warn"
              title={`Pledge behind by ${rupees(
                (due.data ?? []).reduce(
                  (n, x) => n + x.due_paisa - x.paid_paisa,
                  0,
                ),
              )}`}
            >
              {due.data!.map((x) => (
                <span key={x.donor_id}>
                  {rupees(x.due_paisa)} pledged for the months completed so far,{" "}
                  {rupees(x.paid_paisa)} given.
                </span>
              ))}
            </Notice>
          )}
          <section className="grid gap-3" aria-labelledby="gifts-title">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 id="gifts-title" className="text-title font-semibold">
                Donations
              </h2>
              {print.available && (
                <div className="flex items-center gap-2">
                  <Select value={year} onValueChange={choose}>
                    <SelectTrigger className="w-28" aria-label="Statement year">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {years.map((y) => (
                        <SelectItem key={y} value={y}>
                          {y}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    variant="outline"
                    onClick={() =>
                      void print.open(
                        "statement",
                        d.id,
                        `Annual statement ${year}`,
                        { year: Number(year) },
                      )
                    }
                  >
                    Annual statement
                  </Button>
                </div>
              )}
            </div>
            <DataTable
              label={"Donations from " + d.name}
              columns={giftColumns}
              data={gifts.data}
              getRowId={(x) => x.id}
              loading={gifts.loading}
              initialSorting={[{ id: "received", desc: true }]}
              noResults="No donations recorded for this donor yet."
            />
          </section>
        </>
      ) : (
        <>
          {from && (
            <Notice
              tone="info"
              title={`Showing donors from ${from.name}.`}
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setFrom(undefined)}
                >
                  Show all donors
                </Button>
              }
            />
          )}
          <DonorSummary
            donors={donors.data}
            month={yearGifts.data}
            due={due.data}
            states={states}
            from={monthStart}
            day={day}
            receive={
              desk.donation
                ? (donor) => quick({ kind: "receive-donation", donor })
                : undefined
            }
          />
          <section className="grid gap-3" aria-labelledby="all-donors-title">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="all-donors-title" className="text-title font-semibold">
                All donors
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-72 max-sm:w-full">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    type="search"
                    aria-label="Find donor"
                    value={q}
                    placeholder="Name, phone, city or country"
                    onChange={(e) => search(e.target.value)}
                    className="h-9 pl-9"
                  />
                </div>
                <Select
                  value={filter}
                  onValueChange={(v) => setFilter(v as DonorFilter)}
                >
                  <SelectTrigger className="w-44" aria-label="Show donors">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FILTERS.map(([v, t]) => (
                      <SelectItem key={v} value={v}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DataTable
              label="Donors"
              columns={donorColumns}
              data={matches}
              getRowId={(x) => x.id}
              loading={donors.loading}
              filtered={!!q.trim() || filter !== "all"}
              onRowClick={(x) => set(x.id)}
              rowLabel={(x) => "Open " + x.name}
              empty={
                <EmptyState
                  icon={HandCoins}
                  title={from ? "No donors from this village" : "No donors yet"}
                >
                  Add a donor to record pledges, donations and receipts.
                </EmptyState>
              }
              noResults={
                q.trim()
                  ? `No donor matches "${q.trim()}". Try a phone number, city or country.`
                  : "No donors in this list."
              }
            />
          </section>
        </>
      )}

      {target && (
        <ArchiveDialog
          title="Delete donor"
          subject={target.donor.name}
          warning={
            target.gifts > 0 ? (
              <>
                This donor has {target.gifts} recorded donation
                {target.gifts === 1 ? "" : "s"}. They stay in the cash book and
                balances, and receipts will show "Archived donor".
              </>
            ) : undefined
          }
          close={() => setTarget(undefined)}
          confirm={async (reason) => {
            await request(
              "/financial-donors/" + target.donor.id,
              "DELETE",
              { reason },
              target.donor.updated_at,
            );
            toast.success(`${target.donor.name} was deleted`, {
              description:
                "A Super Admin can restore the donor from Deleted records in Settings.",
            });
            setTarget(undefined);
            set("");
            refresh();
          }}
        />
      )}
      {mode === "Record donation" && d ? (
        <FormSheet
          title={"Donation from " + d.name}
          submitLabel="Save donation"
          close={() => open("")}
          save={async (f) => {
            const r = await post<Donation>("/donations", f, {
              donor_id: d.id,
              amount_paisa: paisa(f, "amount"),
              method,
              account_id: val(f, "account_id") || null,
              fund: val(f, "fund"),
              reference: val(f, "reference") || null,
              notes: val(f, "notes") || null,
              received_on: val(f, "received_on"),
            } satisfies DonationInput);
            const receipt = r.data.receipt_no.trim();
            recordToast(
              "Saved",
              `Receipt ${receipt}, ${rupees(r.data.amount_paisa)}.`,
              print.available
                ? {
                    label: "Open",
                    run: () =>
                      void print.open(
                        "receipt",
                        r.data.id,
                        "Receipt " + receipt,
                      ),
                  }
                : undefined,
            );
            refresh();
          }}
        >
          {field("received_on", "Received on", "date", false, today())}
          {amount(
            "amount",
            method === "in_kind" ? "Estimated value" : "Amount",
          )}
          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            <ChoiceField
              name="fund"
              label="Fund"
              items={FUNDS}
              value="general"
            />
            <ChoiceField
              name="method"
              label="Paid by"
              items={METHODS}
              value={method}
              onChange={pay}
            />
          </div>
          {method !== "in_kind" && (
            <ChoiceField
              key={method}
              name="account_id"
              label="Received into"
              placeholder="Choose account"
              items={(accounts.data ?? [])
                .filter(
                  (x) => (method === "cash") === (x.kind === "cash_in_hand"),
                )
                .map(opt)}
            />
          )}
          {field("reference", "Reference (optional)", "text", true)}
          {field("notes", "Notes (optional)", "text", true)}
        </FormSheet>
      ) : (
        (mode === "Add donor" || mode === "Edit donor") && (
          <FormSheet
            title={
              mode === "Add donor"
                ? "Add donor"
                : "Edit " + (old?.name ?? "donor")
            }
            close={() => open("")}
            save={async (f) => {
              const monthly = showPledge;
              const v: FinancialDonorInput = {
                name: val(f, "name"),
                phone: val(f, "phone") || null,
                email: val(f, "email") || null,
                city: val(f, "city") || null,
                country: country(f),
                kind,
                pledge_paisa: monthly ? paisa(f, "pledge") : 0,
                pledge_start: monthly ? val(f, "pledge_start") || null : null,
                pledge_end: monthly ? val(f, "pledge_end") || null : null,
                district_id: place.district_id || null,
                tehsil_id: place.tehsil_id || null,
                village_id: place.village_id || null,
              };
              const r = old
                ? await request<FinancialDonor>(
                    "/financial-donors/" + old.id,
                    "PATCH",
                    { ...v, reason: val(f, "reason") },
                    old.updated_at,
                  )
                : await post<FinancialDonor>("/financial-donors", f, v);
              search("");
              set(r.data.id);
              toast.success(v.name + (old ? " updated" : " added"));
              refresh();
            }}
          >
            <Field
              name="name"
              label="Donor name"
              required
              value={old?.name}
              maxLength={150}
            />
            <ChoiceField
              name="kind"
              label="Gives"
              items={DONOR_TYPES}
              value={kind}
              onChange={setKind}
            />
            <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
              <Field name="phone" label="Phone" type="tel" value={old?.phone} />
              <Field
                name="email"
                label="Email"
                type="email"
                value={old?.email}
              />
            </div>
            <Field name="city" label="City" value={old?.city} />
            <CountryField value={old ? (old.country ?? "") : undefined} />
            {showPledge && (
              <>
                {amount("pledge", "Monthly pledge", old?.pledge_paisa ?? 0)}
                <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
                  {field(
                    "pledge_start",
                    "Pledge starts",
                    "date",
                    false,
                    old?.pledge_start,
                  )}
                  {field(
                    "pledge_end",
                    "Pledge ends (optional)",
                    "date",
                    true,
                    old?.pledge_end,
                  )}
                </div>
              </>
            )}
            {dropsPledge && (
              <p className="mt-1 block text-caption text-muted-foreground">
                Only monthly donors carry a pledge. Saving as{" "}
                {word(DONOR_TYPES, kind).toLowerCase()} ends the current monthly
                pledge; past donations stay on record.
              </p>
            )}
            {locations && (
              <fieldset className="mt-4 rounded-lg border p-4 [&_legend]:px-1 [&_legend]:text-sm [&_legend]:font-semibold">
                <legend>AJK location (optional, for local donors)</legend>
                <LocationCascader
                  value={place}
                  change={setPlace}
                  required={false}
                  allowCreate={addVillages}
                />
              </fieldset>
            )}
            {old && (
              <Field name="reason" label="Reason for the change" required />
            )}
          </FormSheet>
        )
      )}
      {print.preview}
    </div>
  );
}

/** Money received this month and pledged money still to come. */
function DonorSummary({
  donors,
  month,
  due,
  states,
  from,
  day,
  receive,
}: {
  donors: FinancialDonor[] | undefined;
  month: Donation[] | undefined;
  due: Pledge[] | undefined;
  states: Map<string, PledgeState>;
  from: string;
  day: string;
  receive?: (donor: string) => void;
}) {
  if (!donors || !month || !due)
    return (
      <p className="text-body text-muted-foreground" data-donor-summary>
        Loading the month…
      </p>
    );
  const m = monthGiving(month, from);
  const mix = donorMix(donors, day);
  const behind = donors.flatMap((x) => {
    const st = states.get(x.id);
    return st?.kind === "behind" ? [{ x, st }] : [];
  });
  const owed = behind.reduce((n, b) => n + b.st.short, 0);
  const upToDate = donors
    .filter((x) => states.get(x.id)?.kind === "ok")
    .map((x) => x.name);
  const monthName = formatMonth(from.slice(0, 7));
  return (
    <MoneySummary
      label={"Donations summary for " + monthName}
      data-donor-summary
    >
      <div className="grid gap-4 p-5" data-donor-received>
        <div>
          <h2 className="text-title font-semibold">Received in {monthName}</h2>
          <p className="mt-2 text-3xl font-semibold tabular-nums">
            {rupees(m.total)}
          </p>
          <p className="text-sm text-muted-foreground">
            From {m.donors} {m.donors === 1 ? "donor" : "donors"}, up to{" "}
            {formatDate(day)}. Each gift is already in the cash book.
          </p>
        </div>
        <dl className="grid gap-1 border-t pt-3">
          {["general", "sadaqah", "zakat"].map((f) => (
            <SummaryRow
              key={f}
              label={`To the ${word(FUNDS, f)} fund`}
              value={rupees(m.byFund[f] ?? 0)}
            />
          ))}
        </dl>
        <dl className="grid gap-1 border-t pt-3">
          <SummaryRow
            label="Regular donors, giving every month"
            value={String(mix.regular)}
          />
          <SummaryRow
            label="Pledged each month in total"
            value={rupees(mix.pledged)}
          />
          <SummaryRow
            label="One-off donors, giving now and then"
            value={String(mix.oneOff)}
          />
        </dl>
      </div>
      <div className="grid content-start gap-4 p-5" data-donor-pledges>
        <div>
          <h2 className="text-title font-semibold">
            Pledged money still to come
          </h2>
          <p
            className={cn(
              "mt-2 text-3xl font-semibold tabular-nums",
              owed > 0 && "text-danger",
            )}
          >
            {rupees(owed)}
          </p>
          <p className="text-sm text-muted-foreground">
            {owed > 0
              ? "Promised for months already over, but not yet received."
              : "Every pledge is paid up for the months already over."}
          </p>
        </div>
        {behind.map(({ x, st }) =>
          st.kind === "behind" ? (
            <div key={x.id} className="grid gap-2 border-t pt-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="font-semibold">{x.name}</span>
                <span className="font-semibold text-danger tabular-nums">
                  {rupees(st.short)}
                </span>
              </div>
              <p className="text-sm text-muted-foreground">
                {rupees(x.pledge_paisa)} a month
                {x.pledge_start ? " since " + formatDate(x.pledge_start) : ""}.
                Gave {rupees(st.paid)} of {rupees(st.due)} due. Still to come
                for {st.months}.
              </p>
              {receive && (
                <div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => receive(x.id)}
                  >
                    Receive from {x.name}
                  </Button>
                </div>
              )}
            </div>
          ) : null,
        )}
        {upToDate.length > 0 && (
          <p className="border-t pt-3 text-sm text-muted-foreground">
            {listNames(upToDate)}{" "}
            {upToDate.length === 1
              ? "is up to date with the pledge."
              : "are up to date with their pledges."}
          </p>
        )}
      </div>
    </MoneySummary>
  );
}

function listNames(names: string[]) {
  if (names.length <= 1) return names.join("");
  return names.slice(0, -1).join(", ") + " and " + names.at(-1);
}
