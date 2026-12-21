import { Mode } from "./shared/ui/License";
import type { CurrentAccount } from "./shared/api/generated";
import { request } from "./shared/api/client";
import { Inventory } from "./features/medicines";
import { PatientCare } from "./features/profile";
import { Registration } from "./features/registration";
import { useEffect, useRef, useState } from "react";
import {
  Brand,
  Login,
  UpdateNotice,
  Admin,
  DeletedRecords,
  logout,
  changePassword,
  type Session,
} from "./features/administration";
import { CsvDesk } from "./shared/ui/CsvDesk";
import { Shell, type Crumb } from "./shared/layout/Shell";
import {
  allowedGroups,
  landing,
  locate,
  type Screen,
} from "./shared/layout/navigation";
import { Button } from "./shared/ui/button";
import { authorize, bearer } from "./shared/api/client";
import { can, edit as canEdit } from "./shared/ui/Operations";
import { Dashboard } from "./features/dashboard";
import { Queues } from "./features/alerts";
import { Board } from "./features/demand";
import { Donors } from "./features/blood_donors";
import { lazy, Suspense } from "react";
const AreaMap = lazy(async () => ({
  default: (await import("./features/locations")).AreaMap,
}));
import { Ledger, PaymentSetup } from "./features/accounting";
import { Giving } from "./features/donations";
import { Team, AttendanceGrid, Payroll } from "./features/hr";

type Place = {
  screen?: Screen;
  /** Open patient profile on the Patients screen. */
  patient?: string;
  medicine?: string;
  alert?: string;
  /** Family to link when registering a sibling. */
  family?: string;
  /** Profile to return to when a sibling registration is cancelled. */
  from?: string;
};

import { privateSession } from "./shared/api/privateSession";
import { ScreenBoundary } from "./shared/ui/ScreenBoundary";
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
  }).catch(() => {});
}
export default function App() {
  const [checking, checkBoot] = useState(!!privateSession.getItem(workspace)),
    // A lock survives a reload: the password is needed again before any
    // protected screen is shown.
    [locked, lock] = useState(() => !!resume()?.locked),
    [retry, tryAgain] = useState(0),
    [unlockError, deny] = useState("");
  function accept(s: Session) {
    authorize(s.token);
    privateSession.setItem(workspace, JSON.stringify(s));
    set(s);
    lock(false);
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
      if (!window.dispatchEvent(new Event("leave-form", { cancelable: true })))
        return;
      setTitle("");
      go({ screen: "patients", patient: (e as CustomEvent<string>).detail });
    }
    window.addEventListener("open-patient", open);
    return () => window.removeEventListener("open-patient", open);
  }, []);
  useEffect(() => {
    const stock = (e: Event) => {
      if (!window.dispatchEvent(new Event("leave-form", { cancelable: true })))
        return;
      go({ screen: "medicines", medicine: (e as CustomEvent).detail });
    };
    window.addEventListener("open-stock", stock);
    return () => window.removeEventListener("open-stock", stock);
  }, []);
  useEffect(() => {
    const focus = (e: Event) =>
      go((prev) =>
        prev.screen === "alerts"
          ? { ...prev, alert: (e as CustomEvent).detail }
          : prev,
      );
    window.addEventListener("alert-target", focus);
    return () => window.removeEventListener("alert-target", focus);
  }, []);
  function clear() {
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
  useEffect(() => {
    if (!session) return;
    const expired = () => lock(true);
    window.addEventListener("signed-out", expired);
    let active = true,
      live = true,
      busy = false;
    let lastActivity = Date.now();
    const idleLimit = 15 * 60 * 1000;
    const touch = () => {
      if (Date.now() - lastActivity >= idleLimit) {
        lock(true);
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
        lock(true);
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
      <main className="panel p-8">
        Verifying session…{" "}
        {error && <Button onClick={() => tryAgain(retry + 1)}>Retry</Button>}{" "}
        <Button onClick={clear}>Sign out</Button>
      </main>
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
  const navigate = (s: Screen) => {
    if (!window.dispatchEvent(new Event("leave-form", { cancelable: true })))
      return;
    setTitle("");
    go({ screen: s });
  };
  const trail: Crumb[] = found
    ? [
        { label: found.group.name },
        {
          label: found.item.label,
          go: () => navigate(found.item.id),
        },
      ]
    : [];
  let back: Crumb | undefined;
  if (screen === "patients" && place.patient) {
    trail.push({ label: title || "Patient profile" });
    back = { label: "Patients", go: () => navigate("patients") };
  } else if (
    screen === "register" &&
    place.family !== undefined &&
    place.from
  ) {
    trail.push({ label: "Add sibling" });
    back = {
      label: "Back to profile",
      go: () => {
        if (window.dispatchEvent(new Event("leave-form", { cancelable: true })))
          go({ screen: "patients", patient: place.from });
      },
    };
  }
  const openPatient = (id: string) => {
    setTitle("");
    go(id ? { screen: "patients", patient: id } : { screen: "patients" });
  };
  const register = (family?: string, from?: string) =>
    go({ screen: "register", family: family ?? "", from });
  function page() {
    switch (screen) {
      case "patients":
        return (
          <PatientCare
            key={place.patient ?? ""}
            id={place.patient ?? ""}
            select={openPatient}
            edit={canEdit(p, "registration")}
            remove={superAdmin || p.registration === "full_void"}
            start={(family) => register(family, place.patient)}
            title={setTitle}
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
            finish={(id) =>
              id
                ? openPatient(id)
                : place.from
                  ? openPatient(place.from)
                  : navigate("patients")
            }
          />
        );
      case "medicines":
        return (
          <Inventory receive={place.medicine} edit={canEdit(p, "medicines")} />
        );
      case "dashboard":
        return <Dashboard p={p} />;
      case "alerts":
        return <Queues key={place.alert} target={place.alert} p={p} />;
      case "demand":
        return <Board p={p} />;
      case "blood_donors":
        return <Donors p={p} superAdmin={superAdmin} />;
      case "area_map":
        return (
          <Suspense fallback={<p role="status">Loading map…</p>}>
            <AreaMap p={p} superAdmin={superAdmin} />
          </Suspense>
        );
      case "cash_book":
        return <Ledger p={p} superAdmin={superAdmin} />;
      case "financial_donors":
        return (
          <Giving
            write={canEdit(p, "donations")}
            remove={superAdmin || p.donations === "full_void"}
            locations={can(p, "locations")}
            addVillages={canEdit(p, "locations")}
          />
        );
      case "staff":
        return <Team write={canEdit(p, "hr")} />;
      case "attendance":
        return <AttendanceGrid write={canEdit(p, "hr")} />;
      case "payroll":
        return <Payroll write={canEdit(p, "hr")} />;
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
      default:
        return (
          <section className="panel p-8">
            <h1>No workspaces available</h1>
            <p>
              This account has no permissions yet. Ask your administrator for
              access.
            </p>
          </section>
        );
    }
  }
  return (
    <Mode.Provider value={session.mode}>
      {locked && (
        <dialog
          ref={(d) => {
            if (d && !d.open) d.showModal();
          }}
          onCancel={(e) => e.preventDefault()}
          className="panel lock m-auto p-6"
          aria-label="Unlock session"
        >
          <form
            className="grid gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const password = String(new FormData(form).get("password"));
              form.reset();
              try {
                const next = (
                  await request<Session>("/auth/login", "POST", {
                    username: session.user.username,
                    password,
                  })
                ).data;
                if (next.user.id !== session.user.id)
                  throw Error("Account mismatch");
                if (bearer() === session.token) {
                  accept(next);
                  retire(session.token);
                }
              } catch {
                deny("Could not unlock. Check your password and try again.");
              }
            }}
          >
            <h2>Session expired — Re-enter password</h2>
            <label>
              {session.user.username}
              <input name="password" type="password" required autoFocus />
            </label>
            {unlockError}
            <Button>Continue</Button>
            <Button type="button" onClick={clear}>
              Sign out
            </Button>
          </form>
        </dialog>
      )}
      {/* Kept mounted so unsaved work survives the lock, but not displayed. */}
      {!checking && (
        <div
          className={locked ? "locked-work" : "contents"}
          aria-hidden={locked || undefined}
          inert={locked}
        >
          <Shell
            key={session.mode + JSON.stringify(session.permissions)}
            brand={<Brand />}
            username={session.user.username}
            role={session.user.role}
            groups={groups}
            current={screen}
            navigate={navigate}
            trail={trail}
            back={back}
            search={can(p, "profile")}
            signOut={() => {
              if (
                window.dispatchEvent(
                  new Event("leave-form", { cancelable: true }),
                )
              )
                void logout().finally(clear);
            }}
            password={() => {
              opener.current = document.activeElement;
              edit(true);
            }}
          >
            {session.user.role === "super_admin" && <UpdateNotice />}
            {window.__CLINIC__?.review && (
              <p className="notice" role="status">
                <strong>Thalas Review:</strong> synthetic data only. Records
                stay in this separate test workspace.
              </p>
            )}
            {setupNotice &&
              !window.__CLINIC__?.review &&
              session.mode === "active" &&
              superAdmin && (
                <p className="notice">
                  Print and secure your recovery key under Administration →
                  Backups & License.{" "}
                  <Button variant="ghost" onClick={() => showNotice(false)}>
                    Dismiss
                  </Button>
                </p>
              )}
            {session.mode !== "active" && (
              <div
                className={
                  "license-banner " + (emergency ? "emergency" : "renewal")
                }
                role="status"
              >
                <div>
                  <strong>
                    {emergency
                      ? "Read-only emergency mode"
                      : "License renewal due"}
                  </strong>
                  <span>
                    {emergency
                      ? window.__CLINIC__?.licenseConfigured === false
                        ? "This build has no activation key. Open Thalas Review to enter synthetic test data. For live use, contact your provider."
                        : superAdmin
                          ? "Data entry is locked until the license is activated. Records stay readable."
                          : "Data entry is locked. Contact your administrator for license recovery."
                      : "Renew soon to keep data entry available."}
                  </span>
                </div>
                {superAdmin &&
                  window.__CLINIC__?.licenseConfigured !== false &&
                  allowed.includes("backups") && (
                    <Button
                      variant={emergency ? "danger" : "outline"}
                      onClick={() => navigate("backups")}
                    >
                      Activate license
                    </Button>
                  )}
              </div>
            )}
            {!emergency && <CsvDesk key={session.user.id} permissions={p} />}
            <ScreenBoundary
              key={screen + ":" + (place.patient ?? "") + ":" + place.family}
            >
              {page()}
            </ScreenBoundary>
            {password && (
              <dialog
                className="panel dialog"
                aria-label="Change password"
                ref={(d) => {
                  if (d && !d.open) d.showModal();
                }}
                onCancel={() => edit(false)}
              >
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    try {
                      await changePassword(
                        String(f.get("old")),
                        String(f.get("new")),
                      );
                      clear();
                    } catch {
                      fail("Password change failed.");
                    }
                  }}
                >
                  <h2>Change password</h2>
                  <label>
                    Current password
                    <input
                      type="password"
                      required
                      name="old"
                      autoComplete="current-password"
                    />
                  </label>
                  <label>
                    New password
                    <input
                      type="password"
                      required
                      minLength={12}
                      name="new"
                      autoComplete="new-password"
                    />
                  </label>
                  {error && <p role="alert">{error}</p>}
                  <footer>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => edit(false)}
                    >
                      Cancel
                    </Button>
                    <Button>Save and sign out</Button>
                  </footer>
                </form>
              </dialog>
            )}
          </Shell>
        </div>
      )}
    </Mode.Provider>
  );
}
