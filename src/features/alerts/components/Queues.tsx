import { useEffect, useMemo, useState } from "react";
import { CalendarCheck, ListFilter, MoreHorizontal } from "lucide-react";
import { toast } from "@/shared/ui/toast";
import { request } from "../../../shared/api/client";
import type { AlertRow, PrintData } from "../../../shared/api/generated";
import { isoToday } from "../../../shared/format";
import { Button } from "../../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import { field, val } from "../../../shared/ui/Care";
import {
  AreaFilter,
  FilterSelect,
  PageHeader,
} from "../../../shared/ui/Filters";
import { FormSheet } from "../../../shared/ui/FormSheet";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../../shared/ui/popover";
import { useEmergency } from "../../../shared/ui/License";
import {
  type Access,
  can,
  edit,
  empty,
  query,
} from "../../../shared/ui/Operations";
import { EmptyState, ErrorState, LoadingRows } from "../../../shared/ui/states";
import { Tabs, TabsList, TabsTrigger } from "../../../shared/ui/tabs";
import { supportPackages } from "../../../shared/ui/vocab";
import {
  byUrgency,
  callParent,
  FIRST_ROWS,
  queueOf,
  ShowAll,
  targetOf,
  urgency,
  useAlertRows,
  useCapped,
  WorkRow,
  type Queue,
} from "./worklist";

const QUEUES: [Queue, string, string][] = [
  ["transfusion", "Transfusions", "transfusions"],
  ["consultation", "Checkups", "consultations"],
  ["lab", "Lab tests", "labs"],
  ["stock", "Stock", "medicines"],
];
const WHEN: [string, string][] = [
  ["0", "Needs action now"],
  ["1", "Due today or running low"],
  ["2", "Coming up"],
];
/** The module whose edit right a reschedule needs. */
const SOURCE: Record<string, string> = {
  transfusion: "transfusions",
  consultation: "consultations",
  lab_order: "labs",
};

/** The WhatsApp reminder for one row, copied for pasting into a chat. */
async function copyReminder(x: AlertRow) {
  try {
    const r = (
      await request<PrintData>("/outputs/reminder", "POST", {
        id: x.source.id,
        filters: { queue: queueOf(x) },
        format: "text",
      })
    ).data;
    try {
      await navigator.clipboard.writeText(r.text ?? "");
      toast.success("Reminder copied. Paste it into WhatsApp.");
    } catch {
      toast(r.text ?? "");
    }
  } catch (e) {
    toast.error((e as Error).message);
  }
}

/**
 * Alerts and reminders: every open item in one list, most urgent first. Filters are a
 * queue Tabs row and Selects; each row has one main action and a menu for the rest.
 */
export function Queues({
  p,
  target,
  open,
  stock,
}: {
  p: Access;
  target?: string;
  open: (patient: string, visit?: boolean) => void;
  stock: (medicine?: string, batch?: string, receive?: boolean) => void;
}) {
  const emergency = useEmergency();
  const available = QUEUES.filter(([, , m]) => can(p, m));
  const [queue, setQueue] = useState(""),
    [when, setWhen] = useState(""),
    [area, setArea] = useState(empty),
    [support, setSupport] = useState(""),
    [row, choose] = useState<AlertRow>(),
    [mode, setMode] = useState<"contact" | "reschedule">("contact");
  const { rows, error, refresh } = useAlertRows(
    "/alerts" + query({ ...area, support }),
  );
  const today = isoToday();
  const list = useMemo(
    () =>
      (rows ?? [])
        .filter(
          (x) =>
            (!queue || queueOf(x) === queue) &&
            (!when || String(Math.min(2, urgency(x))) === when),
        )
        .sort(byUrgency),
    [rows, queue, when],
  );
  // The first FIRST_ROWS rows, then "Show all N"; a new filter starts capped again.
  const capped = useCapped(
    list,
    targetOf,
    target,
    JSON.stringify([queue, when, area, support]),
  );
  useEffect(() => {
    if (!target || !rows?.length) return;
    const el = document.getElementById(target);
    el?.focus();
    el?.scrollIntoView({ block: "center" });
  }, [target, rows]);
  const profile = can(p, "profile"),
    follow = edit(p, "alerts") && !emergency,
    receive = edit(p, "medicines") && !emergency;
  const narrowed =
    (area.district_id || area.tehsil_id || area.village_id ? 1 : 0) +
    (support ? 1 : 0);
  const filtered = !!(
    queue ||
    when ||
    support ||
    area.district_id ||
    area.tehsil_id ||
    area.village_id
  );

  function childActions(x: AlertRow) {
    const id = x.patient_id!;
    const reschedule = follow && edit(p, SOURCE[x.source.kind] ?? "");
    const start = (m: "contact" | "reschedule") => {
      setMode(m);
      choose(x);
    };
    // Parent contacted is the row's button only when the item is overdue; on other
    // rows it sits in the menu and the button opens the profile.
    const late = x.bucket === "overdue";
    const contactMain = follow && (late || !profile);
    const main = contactMain
      ? { label: "Parent contacted", run: () => start("contact") }
      : profile
        ? { label: "Open profile", run: () => open(id) }
        : undefined;
    const menu = (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={"More for " + (x.name ?? x.summary)}
          >
            <MoreHorizontal className="size-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {profile && contactMain && (
            <DropdownMenuItem onSelect={() => open(id)}>
              Open profile
            </DropdownMenuItem>
          )}
          {follow && !contactMain && (
            <DropdownMenuItem onSelect={() => start("contact")}>
              Parent contacted
            </DropdownMenuItem>
          )}
          {x.phone && (
            <DropdownMenuItem onSelect={() => void callParent(x)}>
              Copy parent's number
            </DropdownMenuItem>
          )}
          {reschedule && (
            <DropdownMenuItem onSelect={() => start("reschedule")}>
              Reschedule
            </DropdownMenuItem>
          )}
          {!emergency && (
            <DropdownMenuItem onSelect={() => void copyReminder(x)}>
              Copy WhatsApp reminder
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
    return { main, menu };
  }

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Alerts and reminders"
        description="Everything due within a week or already late, most urgent first."
      />
      <div className="flex flex-wrap items-end gap-3">
        <Tabs
          value={queue}
          onValueChange={setQueue}
          className="max-w-full min-w-0"
        >
          <TabsList aria-label="Alert queues" className="h-auto flex-wrap">
            <TabsTrigger value="" className="px-3">
              All
            </TabsTrigger>
            {available.map(([q, label]) => (
              <TabsTrigger key={q} value={q} className="px-3">
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <FilterSelect
          label="When"
          name="when"
          value={when}
          onChange={setWhen}
          all="Any time"
          items={WHEN}
        />
        {queue !== "stock" && (
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" data-filters>
                <ListFilter className="size-4" aria-hidden />
                {narrowed ? `Filter, ${narrowed} set` : "Filter"}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="grid w-72 gap-3">
              {can(p, "locations") && (
                <AreaFilter value={area} change={setArea} />
              )}
              <FilterSelect
                label="Support"
                name="support"
                value={support}
                onChange={setSupport}
                all="All children"
                items={supportPackages.map(([v, l]) => [
                  v,
                  l.charAt(0) + l.slice(1).toLowerCase(),
                ])}
              />
              {narrowed > 0 && (
                <Button
                  variant="link"
                  className="h-auto justify-self-start p-0"
                  onClick={() => {
                    setArea(empty);
                    setSupport("");
                  }}
                >
                  Clear these filters
                </Button>
              )}
            </PopoverContent>
          </Popover>
        )}
      </div>
      {error && (
        <ErrorState
          title="Alerts could not be loaded"
          message={error}
          retry={refresh}
        />
      )}
      {!rows && !error && <LoadingRows rows={6} label="Loading alerts" />}
      {rows && !list.length && (
        <EmptyState icon={CalendarCheck} title="All clear">
          {filtered
            ? "Nothing matches these filters."
            : "Nothing needs attention."}
        </EmptyState>
      )}
      {list.length > 0 && (
        <ul aria-label="Alerts" className="border-t">
          {capped.shown.map((x) => {
            const key = x.source.kind + x.source.id;
            if (x.patient_id) {
              const { main, menu } = childActions(x);
              return (
                <WorkRow
                  key={key}
                  x={x}
                  today={today}
                  open={profile ? () => open(x.patient_id!) : undefined}
                  action={main}
                  menu={menu}
                />
              );
            }
            return (
              <WorkRow
                key={key}
                x={x}
                today={today}
                action={
                  x.batch_no
                    ? {
                        label: "View batch",
                        run: () =>
                          stock(x.medicine_id ?? undefined, x.source.id),
                      }
                    : receive && x.medicine_id
                      ? {
                          label: "Receive stock",
                          run: () =>
                            stock(x.medicine_id ?? undefined, undefined, true),
                        }
                      : {
                          label: "View stock",
                          run: () => stock(x.medicine_id ?? undefined),
                        }
                }
              />
            );
          })}
        </ul>
      )}
      <ShowAll
        total={list.length}
        hidden={capped.hidden}
        showAll={capped.showAll}
        firstAdded={list[FIRST_ROWS] ? targetOf(list[FIRST_ROWS]) : undefined}
        label="Alerts"
      />
      {row && (
        <FormSheet
          title={
            (mode === "contact" ? "Parent contacted: " : "Reschedule: ") +
            (row.name ?? row.summary)
          }
          close={() => choose(undefined)}
          save={async (f) => {
            await request(
              "/alerts/" + mode,
              "POST",
              {
                source: row.source,
                ...(mode === "contact"
                  ? { notes: val(f, "notes") }
                  : { due_on: val(f, "due_on"), reason: val(f, "reason") }),
              },
              row.updated_at,
              val(f, "submission_id"),
            );
            choose(undefined);
            refresh();
          }}
        >
          {mode === "contact" ? (
            field("notes", "What the parent said", "text", true)
          ) : (
            <>
              {field("due_on", "New date", "date", false, row.due_on ?? "")}
              {field("reason", "Reason")}
            </>
          )}
        </FormSheet>
      )}
    </div>
  );
}
