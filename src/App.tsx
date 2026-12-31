import { Mode } from "./shared/ui/License";
import type { CurrentAccount } from "./shared/api/generated";
import { request } from "./shared/api/client";
import { PatientCare } from "./features/profile";
import { Registration } from "./features/registration";
import { useEffect, useRef, useState } from "react";
// Straight from their files: the folder's index would pull the lazy settings screens in.
import { Brand } from "./features/administration/components/Brand";
import { Login } from "./features/administration/pages/Login";
import { UpdateNotice } from "./features/administration/components/Updates";
import { logout } from "./features/administration/api";
import type { Session } from "./features/administration/types";
import { ChangePassword } from "./features/administration/components/ChangePassword";
import { Strip } from "./shared/layout/Strip";
import { BootScreen, NoScreens } from "./shared/layout/BootScreens";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Shell, type Crumb } from "./shared/layout/Shell";
import {
  allowedGroups,
  landing,
  locate,
  type Screen,
} from "./shared/layout/navigation";
import { Button } from "./shared/ui/button";
import { Label } from "./shared/ui/label";
import { ApiError, authorize, bearer, pause } from "./shared/api/client";
import { PasswordInput } from "./shared/ui/PasswordInput";
import { can, edit as canEdit } from "./shared/ui/Operations";
import { lazy, Suspense } from "react";
// Screens other than Patients and Registration load when first opened, so the first screen
// does not wait for charts, the map, money, staff or settings code. Home, the landing screen,
// is its own chunk, fetched at start while the sign-in screen shows.
const homeChunk = import("./features/home");
const Home = lazy(async () => ({ default: (await homeChunk).Home }));
const Today = lazy(async () => ({
  default: (await import("./features/alerts/components/Today")).Today,
}));
const AreaMap = lazy(async () => ({
  default: (await import("./features/locations")).AreaMap,
}));
const Reports = lazy(async () => ({
  default: (await import("./features/reports")).Reports,
}));
const Queues = lazy(async () => ({
  default: (await import("./features/alerts")).Queues,
}));
const CallSheet = lazy(async () => ({
  default: (await import("./features/alerts")).CallSheet,
}));
const Board = lazy(async () => ({
  default: (await import("./features/demand")).Board,
}));
const Donors = lazy(async () => ({
  default: (await import("./features/blood_donors")).Donors,
}));
const Inventory = lazy(async () => ({
  default: (await import("./features/medicines/components/Inventory"))
    .Inventory,
}));
const Ledger = lazy(async () => ({
  default: (await import("./features/accounting")).Ledger,
}));
const PaymentSetup = lazy(async () => ({
  default: (await import("./features/accounting")).PaymentSetup,
}));
const Giving = lazy(async () => ({
  default: (await import("./features/donations")).Giving,
}));
const Team = lazy(async () => ({
  default: (await import("./features/hr")).Team,
}));
const AttendanceGrid = lazy(async () => ({
  default: (await import("./features/hr")).AttendanceGrid,
}));
const Payroll = lazy(async () => ({
  default: (await import("./features/hr")).Payroll,
}));
const Admin = lazy(async () => ({
  default: (await import("./features/administration/pages/Admin")).Admin,
}));
const DeletedRecords = lazy(async () => ({
  default: (await import("./features/administration/pages/DeletedRecords"))
    .DeletedRecords,
}));
const ClinicSettings = lazy(async () => ({
  default: (await import("./features/administration/pages/ClinicSettings"))
    .ClinicSettings,
}));
const LabCatalogue = lazy(async () => ({
  default: (await import("./features/labs/pages/LabCatalogue")).LabCatalogue,
}));
const CsvDesk = lazy(async () => ({
  default: (await import("./shared/ui/CsvDesk")).CsvDesk,
}));
const CsvDeskOff = lazy(async () => ({
  default: (await import("./shared/ui/CsvDesk")).CsvDeskOff,
}));
type Place = {
  screen?: Screen;
  /** Open patient profile on the Patients screen. */
  patient?: string;
  /** Open the profile straight on Record visit (transfusion form). */
  visit?: boolean;
  /** Open the profile straight on Schedule transfusion (after Register and book). */
  book?: boolean;
  medicine?: string;
  /** Stock: open the receive form for `medicine` (else just show it). */
  receive?: boolean;
  /** Stock: the batch to show, from Today or Alerts (View batch). */
  batch?: string;
  /** A village picked on the area map: filters Patients, Blood donors and Donors. */
  village?: Region & { name: string };
  alert?: string;
  /** Family to link when registering a sibling. */
  family?: string;
  /** Profile to return to when a sibling registration is cancelled. */
  from?: string;
};

import { privateSession } from "./shared/api/privateSession";
import type { Region } from "./shared/ui/Operations";
import { ScreenBoundary } from "./shared/ui/ScreenBoundary";
import { leaveThen } from "./shared/ui/leave";
import { QuickActions } from "./features/actions/QuickActions";
const workspace =
  "thalas:" +
  (window.__CLINIC__?.review ? "review:" : "clinic:") +
  window.__CLINIC__?.url;
type Saved = Session & { locked?: boolean };
function resume(): Saved | undefined {
  try {
    const saved = JSON.parse(privateSession.getItem(workspace) || "null");
    if (saved?.token && saved.user?.id) {
      authorize(saved.token);
      // A lock survives a reload: record requests stay paused until the password is entered.
      if (saved.locked) pause(true);
      return saved;
    }
  } catch {
    return;
  }
}
// Ends a session that was replaced by unlocking, so its token stops working
// at once instead of at its expiry.
function retire(token: string) {
  const config = window.__CLINIC__;
  if (!config || !token) return;
  void fetch(config.url + "/auth/logout", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + token,
      "Idempotency-Key": crypto.randomUUID(),
    },
    cache: "no-store",
  })
    // Read the short reply so the request finishes instead of staying open.
    .then((r) => r.arrayBuffer())
    .catch(() => {});
}
export default function App() {
  const [checking, checkBoot] = useState(!!privateSession.getItem(workspace)),
    // A lock survives a reload: the password is needed again before any
    // protected screen is shown.
    [locked, lock] = useState(() => !!resume()?.locked),
    [retry, tryAgain] = useState(0),
    [unlockError, deny] = useState(""),
    // A lock the user chose from the account menu, rather than idle time or expiry.
    [manual, lockByHand] = useState(false);
  // Locking pauses record requests at once, before the next poll, and the session is then
  // locked on the server too (see the effect below).
  function lockScreen() {
    pause(true);
    lock(true);
  }
  function accept(s: Saved) {
    pause(false);
    authorize(s.token);
    privateSession.setItem(workspace, JSON.stringify(s));
    set(s);
    lock(false);
    lockByHand(false);
    deny("");
    checkBoot(false);
  }
  const [setupNotice, showNotice] = useState(false);
  const [session, set] = useState<Saved | undefined>(resume),
    [place, go] = useState<Place>({}),
    [title, setTitle] = useState(""),
    [password, edit] = useState(false),
    opener = useRef<Element | null>(null),
    [error, fail] = useState("");
  // The profile names itself once loaded and is not reloaded when the same child is opened
  // again, so its title is kept in that case.
  const shown = useRef<string | undefined>(undefined);
  shown.current = place.screen === "patients" ? place.patient : undefined;
  const titleFor = (patient?: string) => {
    if (!patient || patient !== shown.current) setTitle("");
  };
  // Return focus to the Password button when its dialog closes.
  useEffect(() => {
    const back = opener.current;
    if (!password && back instanceof HTMLElement && back.isConnected) {
      back.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [password]);
  useEffect(() => {
    function open(e: Event) {
      const patient = (e as CustomEvent<string>).detail;
      leaveThen(() => {
        titleFor(patient);
        go({ screen: "patients", patient });
      });
    }
    window.addEventListener("open-patient", open);
    return () => window.removeEventListener("open-patient", open);
  }, []);
  useEffect(() => {
    const stock = (e: Event) => {
      const medicine = (e as CustomEvent).detail;
      leaveThen(() =>
        go({ screen: "medicines", medicine, receive: !!medicine }),
      );
    };
    window.addEventListener("open-stock", stock);
    return () => window.removeEventListener("open-stock", stock);
  }, []);
  useEffect(() => {
    // The bell opens Today's list (or Alerts) and then names the row to focus there.
    const focus = (e: Event) =>
      go((prev) =>
        prev.screen === "alerts" || prev.screen === "today"
          ? { ...prev, alert: (e as CustomEvent).detail }
          : prev,
      );
    window.addEventListener("alert-target", focus);
    return () => window.removeEventListener("alert-target", focus);
  }, []);
  function clear() {
    pause(false);
    privateSession.clear();
    deny("");
    lock(false);
    checkBoot(false);
    authorize("");
    set(undefined);
    go({});
    setTitle("");
    edit(false);
    fail("");
  }
  useEffect(() => {
    if (session && locked && !session.locked)
      privateSession.setItem(
        workspace,
        JSON.stringify({ ...session, locked: true }),
      );
  }, [session, locked]);
  // Lock the session on the server as well: until the password is entered, the API answers
  // 401 LOCKED to it for everything but unlock and sign out. A session that already ended
  // answers 401 here, which changes nothing.
  const token = session?.token;
  useEffect(() => {
    if (!token || !locked) return;
    pause(true);
    void request("/auth/lock", "POST").catch(() => {});
  }, [token, locked]);
  useEffect(() => {
    if (!session) return;
    const expired = () => lockScreen();
    window.addEventListener("signed-out", expired);
    let active = true,
      live = true,
      busy = false;
    let lastActivity = Date.now();
    const idleLimit = 15 * 60 * 1000;
    const touch = () => {
      if (Date.now() - lastActivity >= idleLimit) {
        lockScreen();
        return;
      }
      lastActivity = Date.now();
      active = true;
    };
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", touch);
    async function tick() {
      if (!session || busy || locked || checking) return;
      const left = Date.parse(session.expires_at) - Date.now();
      if (Date.now() - lastActivity >= idleLimit || left <= 0) {
        lockScreen();
        return;
      }
      if (!active || left > 36000000) return;
      busy = true;
      try {
        const next = (await request<Session>("/auth/refresh", "POST")).data;
        if (live && bearer() === session.token) accept(next);
      } catch {
      } finally {
        busy = false;
      }
    }
    const timer = setInterval(() => {
      void tick();
      active = false;
    }, 30000);
    const expiry = setTimeout(
      expired,
      Math.max(0, Date.parse(session.expires_at) - Date.now()),
    );
    return () => {
      live = false;
      clearInterval(timer);
      clearTimeout(expiry);
      window.removeEventListener("signed-out", expired);
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
    };
  }, [session, locked, checking]);
  useEffect(() => {
    if (!session || locked) return;
    let live = true;
    const check = async () => {
      const a = (await request<CurrentAccount>("/auth/me")).data;
      const l = a.license;
      if (live && checking) {
        accept({
          ...session,
          user: a.user,
          permissions: a.permissions,
          mode: l.mode,
        });
        return;
      }
      if (
        live &&
        (session.mode !== l.mode ||
          session.user.role !== a.user.role ||
          JSON.stringify(a.permissions) !== JSON.stringify(session.permissions))
      ) {
        edit(false);
        accept({
          ...session,
          user: a.user,
          mode: l.mode,
          permissions: a.permissions,
        });
      }
    };
    const tick = () => check().catch(() => {});
    if (checking)
      void check().catch(() => {
        if (live) fail("Unable to verify session.");
      });
    const timer = setInterval(tick, 15000);
    window.addEventListener("policy", tick);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("policy", tick);
    };
  }, [session, checking, locked, retry]);
  if (session && checking && !locked)
    return (
      <BootScreen
        failed={!!error}
        retry={() => {
          fail("");
          tryAgain(retry + 1);
        }}
        signOut={clear}
      />
    );
  if (!session)
    return (
      <Login
        onLogin={(s, created) => {
          showNotice(created);
          accept(s);
          go({});
        }}
      />
    );
  const p = session.permissions,
    access = { permissions: p, role: session.user.role },
    groups = allowedGroups(access),
    allowed = groups.flatMap((g) => g.items.map((i) => i.id)),
    screen =
      place.screen && allowed.includes(place.screen)
        ? place.screen
        : landing(access),
    found = screen ? locate(screen) : undefined,
    superAdmin = session.user.role === "super_admin",
    emergency = session.mode === "emergency";
  const navigate = (s: Screen) =>
    leaveThen(() => {
      setTitle("");
      go({ screen: s });
    });
  // Home carries its date as its title; a one-word trail above it would only repeat the sidebar.
  const trail: Crumb[] =
    found && screen !== "home"
      ? found.item.label === found.group.name
        ? [{ label: found.item.label, go: () => navigate(found.item.id) }]
        : [
            { label: found.group.name },
            {
              label: found.item.label,
              go: () => navigate(found.item.id),
            },
          ]
      : [];
  let back: Crumb | undefined;
  if (screen === "patients" && place.patient) {
    // The profile carries its own "Patients" link above its header (prototype 12, 62).
    trail.push({ label: title || "Patient profile" });
  } else if (
    screen === "register" &&
    place.family !== undefined &&
    place.from
  ) {
    trail.push({ label: "Add sibling" });
    back = {
      label: "Back to profile",
      go: () =>
        leaveThen(() => go({ screen: "patients", patient: place.from })),
    };
  }
  const openPatient = (id: string, visit?: boolean, book?: boolean) => {
    titleFor(id);
    go(
      id
        ? { screen: "patients", patient: id, visit, book }
        : { screen: "patients" },
    );
  };
  const register = (family?: string, from?: string) =>
    go({ screen: "register", family: family ?? "", from });
  const stock = (medicine?: string, batch?: string, receive?: boolean) =>
    leaveThen(() => go({ screen: "medicines", medicine, batch, receive }));
  const byVillage = (screen: Screen, village: Region & { name: string }) =>
    leaveThen(() => {
      setTitle("");
      go({ screen, village });
    });
  function page() {
    switch (screen) {
      case "patients":
        return (
          <PatientCare
            key={place.patient ?? ""}
            id={place.patient ?? ""}
            select={openPatient}
            edit={canEdit(p, "registration")}
            record={canEdit(p, "transfusions")}
            visit={!!place.visit}
            book={!!place.book}
            remove={superAdmin || p.registration === "full_void"}
            start={(family) => register(family, place.patient)}
            title={setTitle}
            village={place.patient ? undefined : place.village}
          />
        );
      case "register":
        return (
          <Registration
            owner={workspace + ":" + session!.user.id}
            key={place.family ?? ""}
            family={place.family ?? ""}
            locations={can(p, "locations")}
            addVillages={canEdit(p, "locations")}
            canBook={canEdit(p, "transfusions")}
            finish={(id, book) =>
              id
                ? openPatient(id, false, book)
                : place.from
                  ? openPatient(place.from)
                  : navigate("patients")
            }
          />
        );
      case "medicines":
        return (
          <Inventory
            receive={place.receive ? place.medicine : undefined}
            show={place.receive ? undefined : place.medicine}
            batch={place.batch}
            edit={canEdit(p, "medicines")}
          />
        );
      case "home":
        return (
          <Home
            p={p}
            superAdmin={superAdmin}
            allowed={allowed}
            go={(s) =>
              leaveThen(() => {
                setTitle("");
                go({ screen: s });
              })
            }
            open={openPatient}
            stock={stock}
            register={canEdit(p, "registration") ? () => register() : undefined}
          />
        );
      case "dashboard":
        return (
          <Reports
            p={p}
            allowed={allowed}
            go={(s) =>
              leaveThen(() => {
                setTitle("");
                go({ screen: s });
              })
            }
          />
        );
      case "today":
        return (
          <Today
            key={place.alert}
            target={place.alert}
            p={p}
            open={openPatient}
            stock={stock}
            register={canEdit(p, "registration") ? () => register() : undefined}
          />
        );
      case "alerts":
        return (
          <Queues
            key={place.alert}
            target={place.alert}
            p={p}
            open={openPatient}
            stock={stock}
          />
        );
      case "calls":
        return <CallSheet p={p} open={openPatient} />;
      case "demand":
        return <Board p={p} />;
      case "blood_donors":
        return <Donors p={p} superAdmin={superAdmin} village={place.village} />;
      case "area_map":
        return <AreaMap p={p} superAdmin={superAdmin} open={byVillage} />;
      case "cash_book":
        return <Ledger p={p} superAdmin={superAdmin} />;
      case "financial_donors":
        return (
          <Giving
            key={place.village?.village_id}
            write={canEdit(p, "donations")}
            remove={superAdmin || p.donations === "full_void"}
            locations={can(p, "locations")}
            addVillages={canEdit(p, "locations")}
            village={place.village}
          />
        );
      case "staff":
        return <Team write={canEdit(p, "hr")} />;
      case "attendance":
        return (
          <AttendanceGrid
            write={canEdit(p, "hr")}
            superAdmin={superAdmin}
            salaries={() => navigate("payroll")}
          />
        );
      case "payroll":
        return <Payroll write={canEdit(p, "hr")} superAdmin={superAdmin} />;
      case "payment_setup":
        return <PaymentSetup edit={canEdit(p, "accounting")} />;
      case "users":
      case "backups":
      case "audit":
        return (
          <Admin
            key={screen}
            self={session!.user}
            write={canEdit(p, "administration")}
            view={screen === "backups" ? "recovery" : screen}
          />
        );
      case "deleted":
        return <DeletedRecords superAdmin={superAdmin} />;
      case "clinic":
        return <ClinicSettings superAdmin={superAdmin} />;
      case "lab_tests":
        return <LabCatalogue edit={canEdit(p, "labs")} />;
      case "data":
        return emergency ? (
          <CsvDeskOff />
        ) : (
          <CsvDesk key={session!.user.id} permissions={p} />
        );
      default:
        return (
          <NoScreens
            username={session!.user.username}
            signOut={() => leaveThen(() => void logout().finally(clear))}
          />
        );
    }
  }
  const unlock = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const password = String(new FormData(form).get("password"));
    form.reset();
    const token = session.token;
    try {
      // The usual case: the same session carries on with the account's password.
      await request("/auth/unlock", "POST", { password });
      if (bearer() === token) accept({ ...session, locked: false });
      return;
    } catch (e) {
      if (e instanceof ApiError && e.code === "RATE_LIMITED") {
        deny(e.message);
        return;
      }
    }
    // The session ended while locked (it expired, or Thalas restarted): sign in again with
    // the same account and retire the old token.
    try {
      const next = (
        await request<Session>("/auth/login", "POST", {
          username: session.user.username,
          password,
        })
      ).data;
      if (next.user.id !== session.user.id) throw Error("Account mismatch");
      if (bearer() === token) {
        accept(next);
        retire(token);
      }
    } catch {
      deny(
        "Could not unlock. Check your password and Caps Lock, then try again.",
      );
    }
  };
  const strips = (
    <>
      {window.__CLINIC__?.review && (
        <Strip tone="info">
          <strong>Thalas Review.</strong> Synthetic data only. Records stay in
          this separate test workspace.
        </Strip>
      )}
      {session.mode !== "active" && (
        <Strip
          tone={emergency ? "danger" : "warn"}
          action={
            superAdmin &&
            window.__CLINIC__?.licenseConfigured !== false &&
            allowed.includes("backups") && (
              <Button
                size="sm"
                variant={emergency ? "default" : "outline"}
                onClick={() => navigate("backups")}
              >
                Activate licence
              </Button>
            )
          }
        >
          <strong>
            {emergency ? "Read-only emergency mode." : "Licence renewal due."}
          </strong>{" "}
          {emergency
            ? window.__CLINIC__?.licenseConfigured === false
              ? "This build has no activation key. Open Thalas Review to enter synthetic test data. For live use, contact your provider."
              : superAdmin
                ? "Data entry is locked until the licence is activated. Records stay readable."
                : "Data entry is locked. Ask your administrator to activate the licence."
            : "Renew soon to keep data entry available."}
        </Strip>
      )}
      {setupNotice &&
        !window.__CLINIC__?.review &&
        session.mode === "active" &&
        superAdmin && (
          <Strip
            tone="info"
            action={
              <div className="flex gap-2">
                {allowed.includes("backups") && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => navigate("backups")}
                  >
                    Open backups
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => showNotice(false)}
                >
                  Dismiss
                </Button>
              </div>
            }
          >
            Print the recovery key and keep it somewhere safe. You need it to
            restore a backup on a new computer.
          </Strip>
        )}
    </>
  );
  return (
    <Mode.Provider value={session.mode}>
      <DialogPrimitive.Root open={locked}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-background/80 backdrop-blur-md" />
          <DialogPrimitive.Content
            onEscapeKeyDown={(e) => e.preventDefault()}
            onPointerDownOutside={(e) => e.preventDefault()}
            onInteractOutside={(e) => e.preventDefault()}
            aria-describedby="lock-description"
            className="fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-card p-6 text-card-foreground shadow-lg outline-none"
          >
            <div className="flex items-center gap-3">
              <Brand />
            </div>
            <DialogPrimitive.Title className="mt-5 text-title font-semibold">
              Screen locked
            </DialogPrimitive.Title>
            <p
              id="lock-description"
              className="mt-2 text-body text-muted-foreground"
            >
              {manual
                ? "You locked the screen."
                : "Thalas locked after 15 minutes without use, or because the session ended."}{" "}
              Your work is kept. Enter your password to carry on.
            </p>
            <form className="mt-4 grid gap-3" onSubmit={unlock}>
              <div className="grid gap-1.5">
                <Label htmlFor="lock-password">
                  Password for {session.user.username}
                </Label>
                <PasswordInput
                  id="lock-password"
                  name="password"
                  required
                  autoFocus
                  autoComplete="current-password"
                  aria-invalid={!!unlockError || undefined}
                  aria-describedby={unlockError ? "lock-error" : undefined}
                  inputClassName="h-10"
                />
                {unlockError && (
                  <p
                    id="lock-error"
                    role="alert"
                    className="text-sm text-danger"
                  >
                    {unlockError}
                  </p>
                )}
              </div>
              <Button type="submit" className="h-10">
                Continue
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => void logout().finally(clear)}
              >
                Sign out
              </Button>
              <p className="text-center text-caption text-muted-foreground">
                Signing out drops anything not saved yet.
              </p>
            </form>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
      {/* Kept mounted so unsaved work survives the lock, but not displayed. */}
      {!checking && (
        <div
          className={locked ? "hidden" : "contents"}
          aria-hidden={locked || undefined}
          inert={locked}
        >
          <Shell
            userId={session.user.id}
            key={
              session.user.id +
              session.mode +
              JSON.stringify(session.permissions)
            }
            brand={<Brand />}
            username={session.user.username}
            role={session.user.role}
            groups={groups}
            current={screen}
            navigate={navigate}
            trail={trail}
            back={back}
            search={can(p, "profile")}
            strips={strips}
            lock={() => {
              lockByHand(true);
              lockScreen();
            }}
            signOut={() => leaveThen(() => void logout().finally(clear))}
            password={() => {
              opener.current = document.getElementById("user-menu");
              edit(true);
            }}
          >
            {session.user.role === "super_admin" && <UpdateNotice />}
            <QuickActions p={p} emergency={emergency} />
            <ScreenBoundary
              key={screen + ":" + (place.patient ?? "") + ":" + place.family}
            >
              <Suspense
                fallback={
                  <p role="status" className="text-muted-foreground">
                    Loading…
                  </p>
                }
              >
                {page()}
              </Suspense>
            </ScreenBoundary>
            {password && (
              <ChangePassword
                close={() => edit(false)}
                done={clear}
                returnFocus={() => document.getElementById("user-menu")}
              />
            )}
          </Shell>
        </div>
      )}
    </Mode.Provider>
  );
}
