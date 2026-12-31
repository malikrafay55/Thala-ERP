import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Medicines } from "../../medicines/components/Medicines";
import { Assistance } from "../../aid";
import { Labs } from "../../labs";
import { Visits } from "../../consultations";
import {
  CancelBookingDialog,
  EditDueDate,
  RecordVisit,
  ScheduleTransfusion,
  openBookings,
} from "../../transfusions";
import { clinicSettings, grams } from "../../transfusions/api";
import { archive, history, profile, type HistoryKey } from "../api";
import type { Profile } from "../types";
import type { Transfusion } from "../../../shared/api/generated";
import { Print, type PrintRun } from "../print/Print";
import { reactionLine } from "../../../shared/print/words";
import { Editor, type Mode } from "./Editor";
import { DocumentsTab, viewerItem } from "./DocumentsTab";
import { ChangePhoto } from "./ChangePhoto";
import {
  AllergyNotice,
  Dl,
  DueText,
  Fact,
  SectionTitle,
  SimpleTable,
  ThumbButton,
  ageText,
  allergyState,
  infectionWarnings,
} from "./parts";
import { cn } from "../../../shared/ui/utils";
import { Button } from "../../../shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../../../shared/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../shared/ui/dialog";
import { DateField } from "../../../shared/ui/DateField";
import { PersonAvatar } from "../../../shared/ui/PersonAvatar";
import { ImageViewer, type ViewerItem } from "../../../shared/ui/ImageViewer";
import { ArchiveDialog } from "../../../shared/components/ArchiveDialog";
import { useEmergency } from "../../../shared/ui/License";
import {
  housing,
  labelOf,
  screening,
  splenectomy,
  tiers,
} from "../../../shared/ui/vocab";
import { rupees } from "../../../shared/format/figures";
import {
  formatDate,
  groupText,
  isoToday,
  joinParts,
  phoneText,
  placeName,
  plural,
  spaceUnits,
  units,
} from "../../../shared/format";
import { useMedia } from "../../../shared/ui/Attachments";
import { recordToast } from "../../../shared/ui/recordToast";

const SEX: Record<string, string> = { female: "Girl", male: "Boy" };
const LIFECYCLE: Record<string, string> = {
  active: "Active",
  transferred: "Transferred",
  completed_bmt: "Treatment completed (BMT)",
  deceased: "Deceased",
};
const SUPPORT: [keyof NonNullable<Profile["support"]>, string][] = [
  ["free_medicines", "free medicines"],
  ["free_lab_tests", "free lab tests"],
  ["blood_transfusion_support", "transfusion support"],
  ["financial_assistance", "financial assistance"],
];
/** Whole rupees in running text, through the one money format. */
const rs = (n: number) => rupees(n * 100);

/** "Free medicines, free lab tests, PKR 2,000 a month." from the current support row. */
function supportWords(s: Profile["support"]) {
  if (!s) return "";
  const parts = SUPPORT.filter(([k]) => s[k] === true).map(([, w]) => w);
  if (s.monthly_stipend_pkr) parts.push(rs(s.monthly_stipend_pkr) + " a month");
  const text = parts.join(", ");
  return text ? text.charAt(0).toUpperCase() + text.slice(1) + "." : "";
}

/** History tabs whose rows can carry attachment thumbnails backed by `p.documents`. */
const WITH_DOCS = new Set<HistoryKey>([
  "transfusions",
  "consultations",
  "reports",
  "assistance",
]);

type Tab = "overview" | "visits" | "medicines" | "support" | "documents";
type Adding = "labs" | "consultations" | "medicines" | "aid" | undefined;

/**
 * One child's profile: header with photo, facts, allergy notice and support line;
 * Record visit, Add and More actions; five tabs.
 */
// The chart library loads with the first chart, not with the app.
const HbChart = lazy(async () => ({
  default: (await import("./HbChart")).HbChart,
}));

export function File({
  initial,
  edit,
  remove,
  start,
  select,
  removed,
  visit = false,
  book = false,
}: {
  initial: Profile;
  /** Open with the Schedule transfusion sheet showing. */
  book?: boolean;
  /** Open with the Record visit sheet showing. */
  visit?: boolean;
  edit: boolean;
  remove: boolean;
  start: (family?: string) => void;
  select: (v: string) => void;
  removed: () => void;
}) {
  const emergency = useEmergency();
  const [base, set] = useState(initial);
  // The profile holds each history's most recent entries; Show all reads the rest from the
  // list's own endpoint and keeps it while the profile is open (read again after a save).
  const [shown, setShown] = useState<HistoryKey[]>([]);
  const [full, setFull] = useState<Partial<Profile>>({});
  // Each list's last load error, cleared when that list loads or is asked for again.
  const [errors, setErrors] = useState<Partial<Record<HistoryKey, string>>>({});
  const fullRef = useRef(full);
  fullRef.current = full;
  const baseRef = useRef(base);
  // The load in flight for each list, by ticket. A new load (or a new profile) replaces the
  // ticket, so only the latest response for a list is kept and other lists keep loading.
  const inflight = useRef(new Map<HistoryKey, number>());
  const ticket = useRef(0);
  const p = useMemo(() => ({ ...base, ...full }) as Profile, [base, full]);
  useEffect(() => {
    const baseChanged = baseRef.current !== base;
    baseRef.current = base;
    if (baseChanged) {
      inflight.current.clear();
      setFull({});
    }
    const existing = baseChanged ? {} : fullRef.current;
    for (const key of shown) {
      if (key in existing || inflight.current.has(key)) continue;
      const mine = ++ticket.current;
      inflight.current.set(key, mine);
      const current = () => inflight.current.get(key) === mine;
      history(base.patient.id, key)
        .then((rows) => {
          if (!current()) return;
          inflight.current.delete(key);
          setFull((f) => ({ ...f, [key]: rows }));
          setErrors((all) => {
            const rest = { ...all };
            delete rest[key];
            return rest;
          });
        })
        .catch((e) => {
          if (!current()) return;
          inflight.current.delete(key);
          setErrors((all) => ({ ...all, [key]: (e as Error).message }));
          setShown((s) => s.filter((k) => k !== key));
        });
    }
  }, [base, shown]);
  /** Asks for `keys` again, clearing their old errors. */
  const load = (keys: HistoryKey[]) => {
    setErrors((all) => {
      const rest = { ...all };
      for (const k of keys) delete rest[k];
      return rest;
    });
    setShown((s) => [...new Set([...s, ...keys])]);
  };
  /** "Show all 240 transfusions" under a list the profile holds only part of. */
  const more = (keys: HistoryKey[], words: string) => {
    const counts = base.counts;
    if (!counts) return null;
    const missing = keys.filter(
      (k) => (base[k]?.length ?? 0) < counts[k] && !(k in full),
    );
    const thumbnails = keys.some((k) => WITH_DOCS.has(k));
    const docsFailed =
      thumbnails && !!errors.documents && !shown.includes("documents");
    if (!missing.length && !docsFailed) return null;
    const total = keys.reduce((n, k) => n + counts[k], 0);
    const loading = missing.some((k) => shown.includes(k));
    const failed = keys.map((k) => errors[k]).find(Boolean);
    return (
      <div className="mt-2">
        {missing.length > 0 && (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => {
                const needDocs =
                  thumbnails &&
                  base.documents.length < counts.documents &&
                  !("documents" in full);
                load(needDocs ? [...keys, "documents"] : keys);
              }}
            >
              {loading ? "Loading…" : `Show all ${total} ${words}`}
            </Button>
            <p className="mt-1 text-sm text-muted-foreground">
              The most recent {counts.recent} of each are shown.
            </p>
            {failed && (
              <p role="alert" className="text-sm text-danger">
                {failed}
              </p>
            )}
          </>
        )}
        {docsFailed && (
          <p role="alert" className="mt-1 text-sm text-danger">
            Older attachments could not be loaded.{" "}
            <Button
              variant="link"
              size="sm"
              className="h-auto p-0"
              onClick={() => load(["documents"])}
            >
              Retry
            </Button>
          </p>
        )}
      </div>
    );
  };
  const canRecord =
    !!initial.transfusions && initial.editable.includes("transfusions");
  const [tab, setTab] = useState<Tab>("overview");
  // The full header scrolled out of view: a one-line bar stays at the top.
  const head = useRef<HTMLElement>(null);
  const [away, setAway] = useState(false);
  useEffect(() => {
    const el = head.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const o = new IntersectionObserver(
      ([e]) => setAway(!e.isIntersecting && e.boundingClientRect.top < 0),
      { rootMargin: "-56px 0px 0px 0px" },
    );
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const [adding, setAdding] = useState<Adding>();
  const [recording, setRecording] = useState(visit && canRecord);
  const [scheduling, setScheduling] = useState(book && canRecord);
  const [moving, setMoving] = useState<Transfusion>();
  const [cancelling, setCancelling] = useState<Transfusion>();
  const [mode, open] = useState<Mode>();
  const [deleting, setDeleting] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [printing, setPrinting] = useState<PrintRun>();
  // An item chosen from the Add or More menu runs once the menu has closed and handed focus
  // back to its button, so the sheet, dialog or preview it opens returns focus there on close.
  const pending = useRef<() => void>(undefined);
  const after = (action: () => void) => () => {
    pending.current = action;
  };
  const runPending = () => {
    const action = pending.current;
    pending.current = undefined;
    if (action) setTimeout(action);
  };
  const [dates, setDates] = useState(false);
  const [viewer, setViewer] = useState<{ items: ViewerItem[]; i: number }>();
  const [reference, setReference] = useState<number | null>(null);
  const [band, setBand] = useState<[number, number] | null>(null);
  const c = p.patient;
  const refresh = async () => {
    const fresh = (await profile(c.id)).data;
    set(fresh);
    return fresh;
  };
  const reload = async () => void (await refresh());

  // Owner decision D12: the Hb line and the target band show only when a clinician set them
  // in clinic settings.
  useEffect(() => {
    let live = true;
    clinicSettings()
      .then((s) => {
        if (!live) return;
        setReference(grams(s.hb_reference_g_dl));
        const lo = grams(s.hb_target_low_g_dl),
          hi = grams(s.hb_target_high_g_dl);
        setBand(lo != null && hi != null && lo < hi ? [lo, hi] : null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const photo = useMemo(
    () =>
      p.documents
        .filter((d) => d.purpose === "photo")
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0],
    [p.documents],
  );
  const photoId = p.photo_id ?? photo?.id;
  const done = useMemo(
    () =>
      (p.transfusions ?? [])
        .filter((t) => t.performed_on)
        .sort((a, b) => b.performed_on!.localeCompare(a.performed_on!)),
    [p.transfusions],
  );
  const cancelled = (p.transfusions ?? []).filter((t) => t.cancelled_at);
  const bookings = openBookings(p);
  const booking = bookings[0];
  const lastHb = done.find((t) => t.pre_hb != null);
  const labHb = useMemo(() => {
    const hb = p.metrics.find(
      (m) =>
        m.name.toLowerCase() === "hb" &&
        m.unit === "g/dL" &&
        p.categories.some((t) => t.id === m.test_type_id && t.name === "CBC"),
    );
    if (!hb) return undefined;
    const report = [...(p.reports ?? [])]
      .sort((a, b) => b.test_date.localeCompare(a.test_date))
      .find((r) => r.values.some((v) => v.metric_id === hb.id));
    const v = report?.values.find((x) => x.metric_id === hb.id);
    return report && v ? { value: v.value, date: report.test_date } : undefined;
  }, [p.metrics, p.categories, p.reports]);
  const photoUrl = useMedia(photoId)?.url;
  const chart = done
    .filter((t) => t.pre_hb != null)
    .slice(0, 7)
    .reverse()
    .map((t) => ({ date: t.performed_on!, hb: t.pre_hb! }));
  const may = (m: string) => p.editable.includes(m) && !emergency;
  const canChild = edit && !emergency;
  const show = (ids: string[], first = 0) => {
    const items = p.documents
      .filter((d) => ids.includes(d.id))
      .map((d) => viewerItem(p, d));
    if (items.length) setViewer({ items, i: first });
  };
  const thumbs = (ids: string[], label: string) =>
    ids.length ? (
      <span className="flex gap-1.5">
        {p.documents
          .filter((d) => ids.includes(d.id))
          .map((d, i) => (
            <ThumbButton
              key={d.id}
              mediaId={d.id}
              mime={d.mime}
              label={label}
              onClick={() => show(ids, i)}
            />
          ))}
      </span>
    ) : (
      <span className="text-muted-foreground">None</span>
    );
  const addFor = (kind: Exclude<Adding, undefined>, to: Tab) => {
    setTab(to);
    setAdding(kind);
  };
  const tabProps = {
    p,
    close: () => setAdding(undefined),
    saved: async () => {
      await reload();
      setAdding(undefined);
    },
  };
  const status = LIFECYCLE[c.lifecycle_status] ?? c.lifecycle_status;
  const father = p.family?.father_name;
  const support = supportWords(p.support);
  const allergy = allergyState(c.allergies);
  // Off the Overview tab the header is one line: name, group, next transfusion and
  // the actions. A recorded allergy or a positive test still shows in red.
  const compact = tab !== "overview";

  const bookingLine = booking ? (
    <p className="mb-3 text-body">
      Next visit booked for {formatDate(booking.due_on)}
      {booking.facility ? " at " + booking.facility : ""}
      {booking.due_on && booking.due_on < isoToday() ? (
        <span className="font-medium text-danger">, not recorded yet</span>
      ) : null}
      .
      {may("transfusions") && (
        <span className="ml-3 inline-flex flex-wrap gap-x-4">
          <Button
            variant="link"
            className="h-auto p-0"
            onClick={() => setMoving(booking)}
          >
            Edit due date
          </Button>
          <Button
            variant="link"
            className="h-auto p-0 text-danger"
            onClick={() => setCancelling(booking)}
          >
            Cancel booking
          </Button>
        </span>
      )}
    </p>
  ) : p.transfusions ? (
    <p className="mb-3 text-body text-muted-foreground">
      No visit booked.
      {may("transfusions") && (
        <Button
          variant="link"
          className="ml-3 h-auto p-0"
          onClick={() => setScheduling(true)}
        >
          Schedule transfusion
        </Button>
      )}
    </p>
  ) : null;

  return (
    <div className="max-w-6xl">
      <Button
        variant="link"
        className="-ml-1 mb-3 h-auto gap-1 p-0 text-sm font-normal text-muted-foreground hover:text-foreground"
        onClick={() => select("")}
      >
        <ChevronLeft className="size-4" aria-hidden />
        Patients
      </Button>

      {!compact && away && (
        <div
          className="sticky top-14 z-10 -mx-2 flex flex-wrap items-baseline gap-x-3 border-b bg-background px-2 py-2"
          data-sticky-summary
        >
          <span className="text-lead font-semibold">{c.full_name}</span>
          <span className="text-muted-foreground tabular-nums">{c.reg_no}</span>
          <span className="text-body">
            Blood group {groupText(c.blood_group)}
            {p.transfusions && (
              <>
                <span className="text-muted-foreground">
                  , next transfusion{" "}
                </span>
                <DueText
                  date={p.next_due}
                  compact
                  stopped={c.lifecycle_status !== "active"}
                />
              </>
            )}
          </span>
          {allergy.kind === "allergy" && (
            <span className="font-semibold text-danger">
              Allergy: {allergy.text}
            </span>
          )}
        </div>
      )}
      <section
        ref={head}
        className={cn("border-b", compact ? "pb-3" : "pb-5")}
        aria-label="Child summary"
        data-compact={compact || undefined}
      >
        <div
          className={cn(
            "flex flex-wrap gap-x-5 gap-y-4",
            compact ? "items-center gap-x-3" : "items-start",
          )}
        >
          <div className="flex flex-col items-center gap-1.5">
            <PersonAvatar
              name={c.full_name}
              mediaId={photoId}
              size={compact ? "md" : "xl"}
              alt={
                photoId
                  ? c.full_name + ", photo"
                  : c.full_name + ", no photo yet"
              }
            />
            {canChild && !compact && (
              <Button
                variant="link"
                className="h-auto p-0 text-caption"
                onClick={() => setPhotoOpen(true)}
              >
                {photoId ? "Change photo" : "Add photo"}
              </Button>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div
              className={cn(
                "flex flex-wrap justify-between gap-4",
                compact ? "items-center" : "items-start",
              )}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-3">
                  <h1
                    className={cn(
                      "font-semibold tracking-tight",
                      compact ? "text-xl" : "text-2xl",
                    )}
                  >
                    {c.full_name}
                  </h1>
                  <span className="text-muted-foreground tabular-nums">
                    {c.reg_no}
                  </span>
                  {compact && (
                    <span className="text-body">
                      Blood group {groupText(c.blood_group)}
                      {p.transfusions && (
                        <>
                          <span className="text-muted-foreground">
                            , next transfusion{" "}
                          </span>
                          <DueText
                            date={p.next_due}
                            compact
                            stopped={c.lifecycle_status !== "active"}
                          />
                        </>
                      )}
                    </span>
                  )}
                </div>
                <p
                  className={cn(
                    "mt-0.5 text-body text-muted-foreground",
                    compact && "hidden",
                  )}
                >
                  {joinParts([
                    SEX[c.gender] ?? "Child",
                    father ? "father " + father : "",
                  ])}
                  . {status} since {formatDate(c.status_date)}.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {(may("labs") ||
                  may("consultations") ||
                  (may("medicines") && !!p.issues) ||
                  (may("aid") && !!p.assistance) ||
                  (may("transfusions") && !!p.transfusions)) && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline">
                        Add
                        <ChevronDown className="size-4" aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="w-52"
                      onCloseAutoFocus={runPending}
                    >
                      {may("labs") && !!p.reports && (
                        <DropdownMenuItem
                          onSelect={after(() => addFor("labs", "visits"))}
                        >
                          Lab report
                        </DropdownMenuItem>
                      )}
                      {may("consultations") && !!p.consultations && (
                        <DropdownMenuItem
                          onSelect={after(() =>
                            addFor("consultations", "visits"),
                          )}
                        >
                          Checkup
                        </DropdownMenuItem>
                      )}
                      {may("medicines") && !!p.issues && (
                        <DropdownMenuItem
                          onSelect={after(() =>
                            addFor("medicines", "medicines"),
                          )}
                        >
                          Medicine
                        </DropdownMenuItem>
                      )}
                      {may("aid") && !!p.assistance && (
                        <DropdownMenuItem
                          onSelect={after(() => addFor("aid", "support"))}
                        >
                          Financial aid
                        </DropdownMenuItem>
                      )}
                      {may("transfusions") && !!p.transfusions && (
                        <DropdownMenuItem
                          disabled={!!booking}
                          onSelect={after(() => setScheduling(true))}
                        >
                          Schedule transfusion
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
                {canRecord && !emergency && (
                  <Button onClick={() => setRecording(true)}>
                    Record visit
                  </Button>
                )}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label="More">
                      <MoreHorizontal className="size-4" aria-hidden />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    className="w-60"
                    onCloseAutoFocus={runPending}
                  >
                    {emergency ? (
                      <DropdownMenuItem
                        disabled
                        data-print-off
                        className="whitespace-normal"
                      >
                        Printing is off in read-only emergency mode. It comes
                        back when the licence is activated.
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger>
                          Print or save PDF
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="w-64">
                          {!!p.family && (
                            <DropdownMenuItem
                              onSelect={after(() =>
                                setPrinting({ kind: "slip", n: Date.now() }),
                              )}
                            >
                              Registration slip
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem
                            onSelect={after(() =>
                              setPrinting({ kind: "file", n: Date.now() }),
                            )}
                          >
                            Complete file
                          </DropdownMenuItem>
                          {!!p.transfusions && (
                            <DropdownMenuItem
                              onSelect={after(() =>
                                setPrinting({ kind: "log", n: Date.now() }),
                              )}
                            >
                              Transfusion log
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={after(() => setDates(true))}
                          >
                            Choose dates
                          </DropdownMenuItem>
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                    )}
                    {canChild && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={after(() => open("child"))}>
                          Edit child details
                        </DropdownMenuItem>
                        {!!p.family && (
                          <DropdownMenuItem
                            onSelect={after(() => open("family"))}
                          >
                            Edit shared household
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem
                          onSelect={after(() => setPhotoOpen(true))}
                        >
                          {photo ? "Change photo" : "Add photo"}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={after(() => open("support"))}
                        >
                          Update support
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={after(() => open("lifecycle"))}
                        >
                          Change status
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => start(c.family_id)}>
                          Register a brother or sister
                        </DropdownMenuItem>
                      </>
                    )}
                    {remove && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={after(() => setDeleting(true))}
                        >
                          Delete
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
            <div
              className={cn(
                "mt-3 grid grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-3 lg:grid-cols-4 lg:gap-x-10",
                compact && "hidden",
              )}
              data-facts
            >
              <Fact label="Age">{ageText(p.age_months)}</Fact>
              <Fact label="Blood group">{groupText(c.blood_group)}</Fact>
              <Fact label="Village">{placeName(p.area)}</Fact>
              <Fact label="Phone">
                <span className="tabular-nums">
                  {c.phone ? phoneText(c.phone) : "Not recorded"}
                </span>
              </Fact>
              {p.transfusions && (
                <Fact label="Next transfusion">
                  <DueText
                    date={p.next_due}
                    compact
                    stopped={c.lifecycle_status !== "active"}
                  />
                </Fact>
              )}
              {p.transfusions && (
                <Fact label="Hb before last transfusion">
                  {lastHb ? (
                    <>
                      {lastHb.pre_hb}{" "}
                      <span className="font-normal text-muted-foreground">
                        on {formatDate(lastHb.performed_on)}
                      </span>
                    </>
                  ) : (
                    <span className="font-normal text-muted-foreground">
                      Not recorded
                    </span>
                  )}
                </Fact>
              )}
              {p.reports && (
                <Fact label="Last lab Hb">
                  {labHb ? (
                    <>
                      {labHb.value}{" "}
                      <span className="font-normal text-muted-foreground">
                        on {formatDate(labHb.date)}
                      </span>
                    </>
                  ) : (
                    <span className="font-normal text-muted-foreground">
                      Not recorded
                    </span>
                  )}
                </Fact>
              )}
              {p.consultations && (
                <Fact label="Next checkup">
                  <DueText
                    date={p.next_checkup}
                    compact
                    stopped={c.lifecycle_status !== "active"}
                  />
                </Fact>
              )}
            </div>
            <AllergyNotice
              className={cn(
                compact ? "mt-2" : "mt-4",
                compact &&
                  allergy.kind !== "allergy" &&
                  !infectionWarnings(p.warnings).length &&
                  "hidden",
              )}
              allergies={c.allergies}
              warnings={p.warnings}
              action={
                canChild &&
                allergy.kind === "not-recorded" && (
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0"
                    onClick={() => open("child")}
                  >
                    Add allergies
                  </Button>
                )
              }
            />
            {p.support !== undefined && !compact && (
              <p className="mt-3 text-body" data-support>
                <span className="text-muted-foreground">
                  Support from the centre:
                </span>{" "}
                {support || "None recorded."}
              </p>
            )}
          </div>
        </div>
      </section>

      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as Tab);
          setAdding(undefined);
        }}
        className="mt-5"
      >
        <TabsList className="max-w-full justify-start overflow-x-auto">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="visits">Visits</TabsTrigger>
          {!!p.issues && <TabsTrigger value="medicines">Medicines</TabsTrigger>}
          <TabsTrigger value="support">Support and money</TabsTrigger>
          {(p.family || p.documents.length > 0) && (
            <TabsTrigger value="documents">
              Documents
              {p.documents.length > 0 && (
                <span className="font-normal text-muted-foreground">
                  {p.documents.length}
                </span>
              )}
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="overview" className="mt-4">
          <div className="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div className="min-w-0">
              {p.transfusions && (
                <>
                  <SectionTitle
                    aside={
                      done.length > 4 && (
                        <Button
                          variant="link"
                          className="h-auto p-0"
                          onClick={() => setTab("visits")}
                        >
                          See all {done.length}
                        </Button>
                      )
                    }
                  >
                    Recent visits
                  </SectionTitle>
                  {bookingLine}
                  <SimpleTable
                    label="Recent visits"
                    empty="No transfusions recorded yet."
                    head={["Date", "Amount", "Hb before", "Notes"]}
                    rowKeys={done.slice(0, 4).map((t) => t.id)}
                    rows={done
                      .slice(0, 4)
                      .map((t) => [
                        <span className="whitespace-nowrap">
                          {formatDate(t.performed_on)}
                        </span>,
                        t.quantity != null
                          ? units(t.quantity, t.unit ?? "units")
                          : "",
                        t.pre_hb ?? "",
                        <span className="text-muted-foreground">
                          {visitNotes(t)}
                        </span>,
                      ])}
                  />
                </>
              )}
              {/* Siblings above the activity list, so each activity entry has the column's
                  full width and reads on one line. */}
              <div className="mt-8 grid gap-8">
                <div>
                  <SectionTitle>Brothers and sisters</SectionTitle>
                  {p.siblings.length ? (
                    <ul className="grid gap-1 text-body">
                      {p.siblings.map((x) => (
                        <li key={x.id}>
                          <Button
                            variant="link"
                            className="h-auto p-0 text-body"
                            onClick={() => select(x.id)}
                          >
                            {x.full_name}
                          </Button>{" "}
                          <span className="text-muted-foreground tabular-nums">
                            {x.reg_no}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground">None registered.</p>
                  )}
                  {canChild && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-4"
                      onClick={() => start(c.family_id)}
                    >
                      Add sibling
                    </Button>
                  )}
                </div>
                <div>
                  <SectionTitle>Activity</SectionTitle>
                  <ul className="grid gap-1.5 text-body">
                    {p.activity.slice(0, 8).map((a, i) => (
                      <li key={i} className="grid grid-cols-[6.5rem_1fr] gap-2">
                        <span className="text-muted-foreground tabular-nums">
                          {formatDate(a.date)}
                        </span>
                        <span>
                          {a.event === "documents"
                            ? "Documents added"
                            : spaceUnits(a.event)}{" "}
                          <span className="text-muted-foreground">
                            by {a.actor}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
            <div className="min-w-0">
              {p.transfusions && (
                <div className="mb-6 border-b pb-5">
                  <h2 className="text-lg font-semibold">
                    Hb before each transfusion
                  </h2>
                  <p className="mb-2 text-sm text-muted-foreground">
                    {chart.length
                      ? `Last ${plural(chart.length, "visit", "visits")}.` +
                        (band
                          ? ` The shaded band is the target of ${band[0]} to ${band[1]} g/dL set in clinic settings; amber dots are below it.`
                          : reference != null
                            ? ` Dashed line at ${reference} g/dL, set in clinic settings; amber dots are below it.`
                            : "") +
                        (chart.some((x) => x.hb < 7)
                          ? " Red dots are under 7 g/dL."
                          : "")
                      : "No Hb readings recorded yet."}
                  </p>
                  {chart.length > 0 && (
                    <Suspense
                      fallback={
                        <p role="status" className="text-muted-foreground">
                          Loading the chart…
                        </p>
                      }
                    >
                      <HbChart
                        points={chart}
                        reference={band ? null : reference}
                        band={band}
                      />
                    </Suspense>
                  )}
                </div>
              )}
              <SectionTitle
                aside={
                  canChild && (
                    <Button
                      variant="link"
                      className="h-auto p-0"
                      onClick={() => open("child")}
                    >
                      Edit child details
                    </Button>
                  )
                }
              >
                Child and medical history
              </SectionTitle>
              <Dl
                items={[
                  ["Diagnosis", c.diagnosis],
                  [
                    "Diagnosed",
                    joinParts([formatDate(c.diagnosed_on), c.diagnosis_center]),
                  ],
                  ["Date of birth", formatDate(c.dob)],
                  ["B-Form", c.b_form],
                  ["Address", c.address],
                  ["Second phone", phoneText(c.secondary_phone)],
                  ["Treatment before", c.previous_treatments],
                  [
                    "Spleen removed",
                    c.splenectomy && c.splenectomy !== "unknown"
                      ? labelOf(splenectomy, c.splenectomy)
                      : "",
                  ],
                  ["Hepatitis B", screenWord(c.hep_b)],
                  ["Hepatitis C", screenWord(c.hep_c)],
                  ["HIV", screenWord(c.hiv)],
                  ["Clinical notes", c.clinical_notes],
                  [
                    "Status",
                    status +
                      " since " +
                      formatDate(c.status_date) +
                      (c.status_note ? ". " + c.status_note : ""),
                  ],
                ]}
              />
            </div>
          </div>
        </TabsContent>

        <TabsContent
          value="visits"
          className="mt-4 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-10"
        >
          {p.transfusions && (
            <section aria-labelledby="transfusions">
              <SectionTitle id="transfusions">Transfusions</SectionTitle>
              {bookingLine}
              <SimpleTable
                label="Transfusions"
                empty="No transfusions recorded yet."
                head={[
                  "Date",
                  "Amount",
                  "Hb before",
                  "Group",
                  "Centre",
                  "Reaction and notes",
                  "Slip",
                ]}
                rowKeys={done.map((t) => t.id)}
                rows={done.map((t) => [
                  <span className="whitespace-nowrap">
                    {formatDate(t.performed_on)}
                  </span>,
                  t.quantity != null
                    ? units(t.quantity, t.unit ?? "units")
                    : "",
                  t.pre_hb ?? "",
                  <span>
                    {t.transfused_group}
                    {t.mismatch_reason && (
                      <span className="block text-sm text-danger">
                        Not the child's group: {t.mismatch_reason}
                      </span>
                    )}
                  </span>,
                  <span>
                    {t.facility}
                    {t.actual_donor_id && (
                      <span className="block text-sm text-muted-foreground">
                        Donor linked
                        {t.actual_donor_deferred ? ", donor was deferred" : ""}
                      </span>
                    )}
                  </span>,
                  <span className="text-muted-foreground">
                    {visitNotes(t)}
                    {t.donation_mismatch && (
                      <span className="block text-warn">
                        The donation is still on the first donor's record. Ask a
                        supervisor to check it.
                      </span>
                    )}
                  </span>,
                  thumbs(
                    t.media_ids,
                    "Open slip of " + formatDate(t.performed_on),
                  ),
                ])}
              />
              {more(["transfusions"], "transfusions")}
              {cancelled.length > 0 && (
                <div className="mt-3 text-body">
                  <h3 className="font-semibold">Cancelled bookings</h3>
                  <ul className="mt-1 grid gap-1 text-muted-foreground">
                    {cancelled.map((t) => (
                      <li key={t.id}>
                        {formatDate(t.due_on)}
                        {t.facility ? " at " + t.facility : ""}:{" "}
                        {t.cancel_reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
          {p.consultations && (
            <div className="min-w-0">
              <Visits
                {...tabProps}
                add={adding === "consultations"}
                view={(id) => show([id])}
              />
              {more(["consultations"], "checkups")}
            </div>
          )}
          {p.reports && (
            <div className="min-w-0">
              <Labs
                {...tabProps}
                add={adding === "labs"}
                view={(ids) => thumbs(ids, "Open lab report file")}
              />
              {more(["reports", "orders"], "lab reports and tests ordered")}
            </div>
          )}
        </TabsContent>

        {!!p.issues && (
          <TabsContent value="medicines" className="mt-4">
            <Medicines {...tabProps} add={adding === "medicines"} />
            {more(["issues"], "medicines given")}
          </TabsContent>
        )}

        <TabsContent
          value="support"
          className="mt-4 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-10"
        >
          {p.assistance && (
            <div className="min-w-0">
              <Assistance
                {...tabProps}
                add={adding === "aid"}
                view={(id) => show([id])}
              />
              {more(["assistance"], "payments")}
            </div>
          )}
          <div className="grid gap-8 lg:grid-cols-2">
            <section aria-labelledby="support-history">
              <SectionTitle
                id="support-history"
                aside={
                  canChild && (
                    <Button
                      variant="link"
                      className="h-auto p-0"
                      onClick={() => open("support")}
                    >
                      Update support
                    </Button>
                  )
                }
              >
                Support history
              </SectionTitle>
              {p.history.length ? (
                <ul className="grid gap-4 text-body">
                  {p.history.map((h) => (
                    <li key={h.id}>
                      <div className="font-semibold">
                        From {formatDate(h.effective_on)}
                      </div>
                      <div>{supportWords(h) || "No support"}</div>
                      <div className="text-sm text-muted-foreground">
                        {joinParts([h.reason, h.notes])}. Recorded by{" "}
                        {h.actor ?? h.created_by}.
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">No support recorded.</p>
              )}
            </section>
            {p.family && (
              <section aria-labelledby="household">
                <SectionTitle
                  id="household"
                  aside={
                    canChild && (
                      <Button
                        variant="link"
                        className="h-auto p-0"
                        onClick={() => open("family")}
                      >
                        Edit shared household
                      </Button>
                    )
                  }
                >
                  Family and household
                </SectionTitle>
                <Dl
                  items={[
                    [
                      "Father",
                      joinParts([
                        p.family.father_name,
                        p.family.father_alive ? "" : "deceased",
                      ]),
                    ],
                    ["Father's CNIC", formatCnic(p.family.father_cnic)],
                    [
                      "Father's work",
                      joinParts([p.family.occupation, p.family.work_details]),
                    ],
                    [
                      "Mother",
                      joinParts([
                        p.family.mother_name,
                        p.family.mother_occupation,
                      ]),
                    ],
                    ["Monthly income", rupees(p.family.income_paisa)],
                    [
                      "Household",
                      `${plural(p.family.members, "person", "people")}, ${p.family.earners} earning`,
                    ],
                    [
                      "Children with thalassemia",
                      String(p.family.affected_children),
                    ],
                    ["Housing", labelOf(housing, p.family.housing)],
                    ["Support level", labelOf(tiers, p.family.tier)],
                    ["Home visit notes", p.family.verification_notes],
                    ["Family code", p.family.family_code],
                  ]}
                />
                {p.siblings.length > 0 && (
                  <p className="mt-3 text-sm text-muted-foreground">
                    Shared with {p.siblings.map((x) => x.full_name).join(", ")}.
                    A change here updates every linked record.
                  </p>
                )}
              </section>
            )}
          </div>
        </TabsContent>

        {(p.family || p.documents.length > 0) && (
          <TabsContent value="documents" className="mt-4">
            <DocumentsTab p={p} canAdd={canChild} saved={reload} />
            {more(["documents"], "documents")}
          </TabsContent>
        )}
      </Tabs>

      {recording && (
        <RecordVisit
          p={p}
          close={() => setRecording(false)}
          changed={reload}
          saved={async (next) => {
            const fresh = await refresh();
            setRecording(false);
            // The booking the visit made, so a wrong date is one press from Edit due date.
            const booked = next
              ? (fresh.transfusions ?? []).find(
                  (t) =>
                    !t.performed_on && !t.cancelled_at && t.due_on === next,
                )
              : undefined;
            recordToast(
              "Saved",
              booked
                ? `${c.full_name}'s visit is recorded. Next transfusion booked for ${formatDate(next)}.`
                : `${c.full_name}'s visit is recorded.`,
              booked && { label: "Change", run: () => setMoving(booked) },
            );
          }}
        />
      )}
      {scheduling && may("transfusions") && (
        <ScheduleTransfusion
          p={p}
          close={() => setScheduling(false)}
          saved={async () => {
            await reload();
            setScheduling(false);
          }}
        />
      )}
      {moving && (
        <EditDueDate
          booking={moving}
          close={() => setMoving(undefined)}
          saved={async () => {
            await reload();
            setMoving(undefined);
          }}
        />
      )}
      {cancelling && (
        <CancelBookingDialog
          booking={cancelling}
          open
          onOpenChange={(o) => !o && setCancelling(undefined)}
          done={async () => {
            await reload();
            toast.success("Booking cancelled", {
              description: `The booking on ${formatDate(cancelling.due_on)} is closed.`,
            });
          }}
        />
      )}
      {mode && (
        <Editor
          key={mode}
          mode={mode}
          p={p}
          close={() => open(undefined)}
          saved={async () => {
            await reload();
            open(undefined);
          }}
        />
      )}
      {canChild && (
        <ChangePhoto
          p={p}
          photoId={photo?.id}
          open={photoOpen}
          onOpenChange={setPhotoOpen}
          saved={reload}
        />
      )}
      <PrintDates
        open={dates}
        onOpenChange={setDates}
        blood={!!p.transfusions}
        go={(run) => setPrinting(run)}
      />
      {deleting && (
        <ArchiveDialog
          title="Delete child record"
          subject={`${c.full_name} (${c.reg_no})`}
          close={() => setDeleting(false)}
          confirm={async (reason) => {
            await archive(c.id, c.updated_at, reason);
            removed();
          }}
        />
      )}
      {viewer && (
        <ImageViewer
          items={viewer.items}
          index={viewer.i}
          onIndexChange={(i) => setViewer({ ...viewer, i })}
          open
          onOpenChange={(o) => !o && setViewer(undefined)}
        />
      )}
      <Print id={c.id} photo={photoUrl} run={printing} />
    </div>
  );
}

/** Reaction and notes of a recorded transfusion in one plain line. */
function visitNotes(t: Transfusion) {
  return reactionLine(t.reaction, t.reaction_notes);
}
function screenWord(v: string | null) {
  return v && v !== "unknown" ? labelOf(screening, v) : "Not tested";
}
function formatCnic(n?: string | null) {
  return n?.replace(/^(\d{5})(\d{7})(\d)$/, "$1-$2-$3") ?? "";
}

/** Complete file or transfusion log for a chosen date range. */
function PrintDates({
  open,
  onOpenChange,
  blood,
  go,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  blood: boolean;
  go: (run: PrintRun) => void;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const run = (kind: PrintRun["kind"]) => {
    onOpenChange(false);
    go({ kind, from, to, n: Date.now() });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Print for chosen dates</DialogTitle>
          <DialogDescription>
            The dates limit the history in the file. Current details always
            show.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <label className="grid gap-1.5 text-sm font-medium">
            From
            <DateField value={from} onChange={setFrom} />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Through
            <DateField value={to} onChange={setTo} />
          </label>
        </div>
        <DialogFooter>
          {blood && (
            <Button variant="outline" onClick={() => run("log")}>
              Transfusion log
            </Button>
          )}
          <Button onClick={() => run("file")}>Complete file</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
