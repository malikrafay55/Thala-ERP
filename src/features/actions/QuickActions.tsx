import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { toast } from "sonner";
import type {
  HomeToday,
  Profile,
  QueueRow,
  Transfusion,
} from "../../shared/api/generated";
import { ApiError, request } from "../../shared/api/client";
import { clockTime, formatDate } from "../../shared/format/date";
import { type Access, can, edit } from "../../shared/ui/Operations";
import { recordToast } from "../../shared/ui/recordToast";
import { profile as loadProfile } from "../profile/api";

// The drawers load the first time one opens, so the app's first screen does not wait for them.
const visitForms = () => import("../transfusions/components/RecordVisit");
const RecordVisit = lazy(() =>
  visitForms().then((m) => ({ default: m.RecordVisit })),
);
const EditDueDate = lazy(() =>
  visitForms().then((m) => ({ default: m.EditDueDate })),
);
const ReceiveDonation = lazy(() =>
  import("./ReceiveDonation").then((m) => ({ default: m.ReceiveDonation })),
);
const IssueUsual = lazy(() =>
  import("./IssueUsual").then((m) => ({ default: m.IssueUsual })),
);

/**
 * Desk actions that open from anywhere (Home, the cash book, Ctrl+K): receive a donation, issue a
 * child's usual medicines, mark a booked child arrived and record a visit. A caller asks with
 * `quick(...)`; the host mounted once beside the screens opens the drawer, so no screen has to
 * carry the forms itself.
 */
export type QuickAccess = {
  /** Mark a child booked today (or overdue) as arrived. */
  arrive: boolean;
  /** Record a transfusion visit. */
  visit: boolean;
  /** Issue medicines from stock. */
  medicines: boolean;
  /** Receive a donation and add a walk-in donor. */
  donation: boolean;
};
export type QuickRequest =
  | { kind: "receive-donation"; donor?: string }
  | { kind: "issue-medicines"; patient: string }
  | { kind: "mark-arrived"; patient: string }
  | { kind: "record-visit"; patient: string };

const EVENT = "quick-action";
const NONE: QuickAccess = {
  arrive: false,
  visit: false,
  medicines: false,
  donation: false,
};
// The rights of the signed-in account, published by the host so Ctrl+K and the screens read the
// same answer without the host having to wrap them.
let current = NONE;
const listeners = new Set<() => void>();
function publish(next: QuickAccess) {
  current = next;
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};
/** What this account may start from Ctrl+K and the other entry points. */
export const useQuick = () => useSyncExternalStore(subscribe, () => current);
/** Opens one desk action; nothing happens for an account without the rights it needs. */
export function quick(r: QuickRequest) {
  window.dispatchEvent(new CustomEvent<QuickRequest>(EVENT, { detail: r }));
}

export function quickAccess(p: Access, emergency: boolean): QuickAccess {
  const write = (m: string) => edit(p, m) && !emergency;
  const record = write("transfusions") && can(p, "transfusions");
  return {
    arrive: record,
    visit: record && can(p, "profile"),
    medicines: write("medicines") && can(p, "profile"),
    donation: write("donations"),
  };
}

/** Today's booking for a child, booked today or still open from the last 14 days. */
async function bookingToday(patient: string) {
  const day = (await request<HomeToday>("/home/today")).data;
  return day.rows.find((r) => r.patient_id === patient && r.state !== "done");
}

export function QuickActions({
  p,
  emergency,
}: {
  p: Access;
  emergency: boolean;
}) {
  const given = quickAccess(p, emergency);
  const rights = useMemo(
    () => given,
    // Recomputed only when a right changes, so the listener is not re-bound on every render.
    [given.arrive, given.visit, given.medicines, given.donation],
  );
  const [donation, setDonation] = useState<{ donor?: string }>();
  const [issuing, setIssuing] = useState<string>();
  const [recording, setRecording] = useState<Profile>();
  const [moving, setMoving] = useState<Transfusion>();
  useEffect(() => {
    publish(rights);
    return () => publish(NONE);
  }, [rights]);
  useEffect(() => {
    async function arrive(patient: string) {
      const r = await bookingToday(patient);
      if (!r || (r.state !== "not_here" && r.state !== "overdue")) {
        toast.error(
          r
            ? r.name + " is already here."
            : "This child has no booking open today.",
        );
        return;
      }
      const t = await step(r, "arrive");
      toast.success(
        r.name + " marked as arrived at " + clockTime(t.arrived_at) + ".",
      );
    }
    async function visit(patient: string) {
      const r = await bookingToday(patient).catch(() => undefined);
      // Recording the visit of a child who is waiting starts it first, as Home's queue does.
      if (r?.state === "waiting") await step(r, "start");
      setRecording((await loadProfile(patient)).data);
    }
    const on = (e: Event) => {
      const r = (e as CustomEvent<QuickRequest>).detail;
      const fail = (err: unknown) => {
        const code = err instanceof ApiError ? err.code : undefined;
        toast.error(
          code === "CONFLICT" || code === "STALE_VERSION"
            ? "Someone already updated this booking. Try again from Home."
            : (err as Error).message,
        );
      };
      if (r.kind === "receive-donation" && rights.donation)
        setDonation({ donor: r.donor });
      else if (r.kind === "issue-medicines" && rights.medicines)
        setIssuing(r.patient);
      else if (r.kind === "mark-arrived" && rights.arrive)
        arrive(r.patient).catch(fail);
      else if (r.kind === "record-visit" && rights.visit)
        visit(r.patient).catch(fail);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [rights]);
  return (
    <>
      <Suspense fallback={null}>
        {donation && (
          <ReceiveDonation
            donor={donation.donor}
            close={() => setDonation(undefined)}
          />
        )}
        {issuing && (
          <IssueUsual patient={issuing} close={() => setIssuing(undefined)} />
        )}
        {recording && (
          <RecordVisit
            p={recording}
            close={() => setRecording(undefined)}
            changed={async () =>
              setRecording((await loadProfile(recording.patient.id)).data)
            }
            saved={async (next) => {
              const who = recording.patient;
              setRecording(undefined);
              const fresh = next
                ? (await loadProfile(who.id).catch(() => undefined))?.data
                : undefined;
              const booked = (fresh?.transfusions ?? []).find(
                (t) => !t.performed_on && !t.cancelled_at && t.due_on === next,
              );
              recordToast(
                "Saved",
                booked
                  ? `${who.full_name}'s visit is recorded. Next transfusion booked for ${formatDate(next)}.`
                  : `${who.full_name}'s visit is recorded.`,
                booked && { label: "Change", run: () => setMoving(booked) },
              );
            }}
          />
        )}
        {moving && (
          <EditDueDate
            booking={moving}
            close={() => setMoving(undefined)}
            saved={async () => setMoving(undefined)}
          />
        )}
      </Suspense>
    </>
  );
}

async function step(r: QueueRow, path: "arrive" | "start") {
  return (
    await request<Transfusion>(
      "/transfusions/" + r.transfusion_id + "/" + path,
      "POST",
      {},
      r.updated_at,
    )
  ).data;
}
