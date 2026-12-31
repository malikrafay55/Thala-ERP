import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  FinancialDonor,
  HomeToday,
  PatientHit,
  QueueRow,
} from "../api/generated";
import { request } from "../api/client";
import { quick, useQuick } from "../../features/actions/QuickActions";
import { formatDate } from "../format/date";
import { placeName } from "../format/text";
import {
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../ui/command";
import type { Group, Screen } from "./navigation";

/**
 * Ctrl+K: find a child by name, father, reg no, village or phone through the
 * patient search API, or jump to any screen this account may open.
 */
export function CommandSearch({
  open,
  onOpenChange,
  patients,
  groups,
  navigate,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Whether this account may search patients. */
  patients: boolean;
  groups: Group[];
  navigate: (s: Screen) => void;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<PatientHit[]>([]);
  const [state, setState] = useState<"" | "busy" | "none" | "failed">("");
  // Ctrl+K opens from anywhere: Escape hands focus back to where it was.
  // A layout effect runs before the dialog moves focus into its input.
  const back = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    setQ("");
    back.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
  }, [open]);
  const query = q.trim();
  // Desk actions for a found child or donor (Mark arrived, Record visit, Issue medicines,
  // Receive donation), read once each time the palette opens and only with the rights for them.
  const rights = useQuick();
  const [booked, setBooked] = useState<Map<string, string>>(new Map());
  // Children booked for later this week (GET /home/early), offered Move to today and mark arrived.
  const [later, setLater] = useState<Set<string>>(new Set());
  const [givers, setGivers] = useState<FinancialDonor[]>([]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    if (rights.arrive)
      request<HomeToday>("/home/today")
        .then(
          ({ data }) =>
            live &&
            setBooked(new Map(data.rows.map((r) => [r.patient_id, r.state]))),
        )
        .catch(() => undefined);
    if (rights.arrive)
      request<QueueRow[]>("/home/early")
        .then(
          ({ data }) =>
            live && setLater(new Set(data.map((r) => r.patient_id))),
        )
        .catch(() => undefined);

    return () => {
      live = false;
    };
  }, [open, rights.arrive]);
  useEffect(() => {
    setGivers([]);
    if (!open || !rights.donation || query.length < 2) return;
    const lookup = new AbortController();
    const term = /^[+\d\s()-]+$/.test(query) ? query.replace(/\D/g, "") : query;
    if (!term) return;
    const timer = setTimeout(() => {
      request<FinancialDonor[]>(
        "/financial-donors?sort=name&limit=10&q=" +
          encodeURIComponent(term.slice(0, 100)),
        "GET",
        undefined,
        undefined,
        undefined,
        lookup.signal,
      )
        .then(({ data }) => {
          if (!lookup.signal.aborted) setGivers(data);
        })
        .catch(() => undefined);
    }, 200);
    return () => {
      clearTimeout(timer);
      lookup.abort();
    };
  }, [open, rights.donation, query]);
  useEffect(() => {
    setHits([]);
    setState("");
    if (!query || !patients) return;
    let live = true;
    setState("busy");
    // One lookup in flight: a newer keystroke or closing the palette cancels it.
    const lookup = new AbortController();
    const timer = setTimeout(
      () =>
        request<PatientHit[]>(
          "/patients?q=" + encodeURIComponent(query.slice(0, 100)),
          "GET",
          undefined,
          undefined,
          undefined,
          lookup.signal,
        )
          .then(({ data }) => {
            if (!live) return;
            setHits(data.slice(0, 8));
            setState(data.length ? "" : "none");
          })
          .catch(() => {
            if (live) setState("failed");
          }),
      200,
    );
    return () => {
      live = false;
      clearTimeout(timer);
      lookup.abort();
    };
  }, [query, patients]);
  const lower = query.toLowerCase();
  const screens = groups.flatMap((g) =>
    g.items.map((i) => ({
      id: i.id,
      label: i.label,
      where: i.label === g.name ? "" : g.name,
    })),
  );
  const pageHits = screens.filter(
    (s) =>
      !lower ||
      s.label.toLowerCase().includes(lower) ||
      s.where.toLowerCase().includes(lower),
  );
  const go = (run: () => void) => {
    onOpenChange(false);
    run();
  };
  const childActions = hits
    .filter((x) => !x.stopped)
    .slice(0, 3)
    .map((x) => {
      const state = booked.get(x.id);
      const list: { id: string; label: string; run: () => void }[] = [];
      if (rights.arrive && (state === "not_here" || state === "overdue"))
        list.push({
          id: "arrive",
          label: "Mark arrived",
          run: () => quick({ kind: "mark-arrived", patient: x.id }),
        });
      else if (rights.arrive && !state && later.has(x.id))
        list.push({
          id: "arrive-early",
          label: "Move to today and mark arrived",
          run: () =>
            quick({ kind: "mark-arrived", patient: x.id, early: true }),
        });
      if (rights.visit)
        list.push({
          id: "visit",
          label: "Record visit",
          run: () => quick({ kind: "record-visit", patient: x.id }),
        });
      if (rights.medicines)
        list.push({
          id: "medicines",
          label: "Issue medicines",
          run: () => quick({ kind: "issue-medicines", patient: x.id }),
        });
      return { child: x, list };
    })
    .filter((a) => a.list.length > 0);
  const digits = lower.replace(/\D/g, "");
  const donorHits =
    rights.donation && lower.length >= 2
      ? givers
          .filter(
            (d) =>
              d.name.toLowerCase().includes(lower) ||
              (digits.length >= 3 &&
                (d.phone ?? "").replace(/\D/g, "").includes(digits)),
          )
          .slice(0, 3)
      : [];
  const receiveHit =
    rights.donation && !!lower && "receive donation".includes(lower);
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search"
      description={
        patients
          ? "Find a child by name, father, reg no, village or phone, or go to a screen"
          : "Go to a screen"
      }
      className="sm:max-w-xl"
      shouldFilter={false}
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        if (back.current?.isConnected) back.current.focus();
      }}
    >
      <CommandInput
        value={q}
        onValueChange={setQ}
        maxLength={100}
        aria-label={patients ? "Search patients" : "Go to a screen"}
        placeholder={
          patients
            ? "Type a name, reg no, father, village or phone"
            : "Type a screen name"
        }
        className="text-body"
      />
      <CommandList className="max-h-[380px]">
        {!patients && (
          <p className="px-4 pt-3 text-sm text-muted-foreground">
            Patient search is turned off for this account.
          </p>
        )}
        {patients && query && (
          <p role="status" className="sr-only">
            {state === "busy"
              ? "Searching"
              : state === "none"
                ? "No patient records found"
                : state === "failed"
                  ? "Search unavailable"
                  : hits.length + " children found"}
          </p>
        )}
        {patients && query && state === "none" && (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            No child matches "{query}". Check the spelling or try the phone
            number.
          </p>
        )}
        {patients && state === "failed" && (
          <p className="px-4 py-3 text-sm text-danger">
            Search is unavailable right now. Try again in a moment.
          </p>
        )}
        {hits.length > 0 && (
          <CommandGroup heading={'Children matching "' + query + '"'}>
            {hits.map((x) => (
              <CommandItem
                key={x.id}
                value={"patient:" + x.id}
                onSelect={() =>
                  go(() =>
                    window.dispatchEvent(
                      new CustomEvent("open-patient", { detail: x.id }),
                    ),
                  )
                }
                className="gap-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">
                    <bdi>{x.full_name}</bdi>
                  </div>
                  <div className="truncate text-caption text-muted-foreground">
                    Father <bdi>{x.father_name}</bdi>, {placeName(x.area)}
                  </div>
                </div>
                <div className="shrink-0 text-right text-caption text-muted-foreground">
                  <div>{x.reg_no}</div>
                  {x.stopped ? (
                    <div>Stopped</div>
                  ) : (
                    x.next_due && <div>Next {formatDate(x.next_due)}</div>
                  )}
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {childActions.map(({ child, list }) => (
          <CommandGroup
            key={"for:" + child.id}
            heading={"For " + child.full_name + ", " + child.reg_no}
          >
            {list.map((a) => (
              <CommandItem
                key={a.id}
                value={"act:" + a.id + ":" + child.id}
                onSelect={() => go(a.run)}
              >
                {a.label}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        {(donorHits.length > 0 || receiveHit) && (
          <CommandGroup heading="Donations">
            {donorHits.map((d) => (
              <CommandItem
                key={d.id}
                value={"donor:" + d.id}
                onSelect={() =>
                  go(() => quick({ kind: "receive-donation", donor: d.id }))
                }
              >
                <span>Receive donation</span>
                <span className="ml-auto truncate text-caption text-muted-foreground">
                  <bdi>{d.name}</bdi>
                </span>
              </CommandItem>
            ))}
            {receiveHit && (
              <CommandItem
                value="act:receive-donation"
                onSelect={() => go(() => quick({ kind: "receive-donation" }))}
              >
                <span>Receive donation</span>
                <span className="ml-auto text-caption text-muted-foreground">
                  New or existing donor
                </span>
              </CommandItem>
            )}
          </CommandGroup>
        )}
        {pageHits.length > 0 && (
          <CommandGroup heading="Go to">
            {pageHits.map((s) => (
              <CommandItem
                key={s.id}
                value={"screen:" + s.id}
                onSelect={() => go(() => navigate(s.id))}
              >
                <span>{s.label}</span>
                {s.where && (
                  <span className="ml-auto text-caption text-muted-foreground">
                    {s.where}
                  </span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!pageHits.length && !hits.length && !patients && !receiveHit && (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            No screen matches "{query}".
          </p>
        )}
      </CommandList>
      <div className="border-t px-3 py-2 text-caption text-muted-foreground">
        Press Enter to open, Esc to close
      </div>
    </CommandDialog>
  );
}
