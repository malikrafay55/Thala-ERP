import { Mode } from "./shared/ui/License";
import type { License, Account } from "./shared/api/generated";
import { request } from "./shared/api/client";
import { Inventory } from "./features/medicines";
import { PatientCare } from "./features/profile";
import { Registration } from "./features/registration";
import { useEffect, useState } from "react";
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
import { Shell, type Crumb } from "./shared/layout/Shell";
import { allowedGroups, landing, locate, type Screen } from "./shared/layout/navigation";
import { Button } from "./shared/ui/button";
import { authorize } from "./shared/api/client";
import { can, edit as canEdit } from "./shared/ui/Operations";
import { Dashboard } from "./features/dashboard";
import { Queues } from "./features/alerts";
import { Board } from "./features/demand";
import { Donors } from "./features/blood_donors";
import { AreaMap } from "./features/locations";
import { Ledger, PaymentSetup } from "./features/accounting";
import { Giving } from "./features/donations";
import { Team, AttendanceGrid, Payroll } from "./features/hr";

type Place = {
  screen?: Screen;
  /** Open patient profile on the Patients screen. */
  patient?: string;
  /** Family to link when registering a sibling. */
  family?: string;
  /** Profile to return to when a sibling registration is cancelled. */
  from?: string;
};

export default function App() {
  const [setupNotice, showNotice] = useState(false);
  const [session, set] = useState<Session>(),
    [place, go] = useState<Place>({}),
    [title, setTitle] = useState(""),
    [password, edit] = useState(false),
    [error, fail] = useState("");
  useEffect(() => {
    function open(e: Event) {
      setTitle("");
      go({ screen: "patients", patient: (e as CustomEvent<string>).detail });
    }
    window.addEventListener("open-patient", open);
    return () => window.removeEventListener("open-patient", open);
  }, []);
  function clear() {
    authorize("");
    set(undefined);
    go({});
    setTitle("");
    edit(false);
    fail("");
  }
  useEffect(() => {
    window.addEventListener("signed-out", clear);
    return () => window.removeEventListener("signed-out", clear);
  }, []);
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(
      clear,
      Math.max(0, Date.parse(session.expires_at) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [session]);
  useEffect(() => {
    if (!session) return;
    let live = true;
    const check = async () => {
      const l = (await request<License>("/license")).data;
      const a = (await request<Account>("/auth/me")).data;
      if (
        live &&
        (session.mode !== l.mode ||
          JSON.stringify(a.permissions) !== JSON.stringify(session.permissions))
      ) {
        edit(false);
        set({ ...session, mode: l.mode, permissions: a.permissions });
      }
    };
    const tick = () => check().catch(() => {});
    const timer = setInterval(tick, 15000);
    window.addEventListener("policy", tick);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("policy", tick);
    };
  }, [session]);
  if (!session)
    return (
      <Login
        onLogin={(s, created) => {
          showNotice(created);
          set(s);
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
  } else if (screen === "register" && place.family !== undefined && place.from) {
    trail.push({ label: "Add sibling" });
    back = {
      label: "Back to profile",
      go: () => go({ screen: "patients", patient: place.from }),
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
        return <Inventory edit={canEdit(p, "medicines")} />;
      case "dashboard":
        return <Dashboard p={p} />;
      case "alerts":
        return <Queues p={p} />;
      case "demand":
        return <Board p={p} />;
      case "blood_donors":
        return <Donors p={p} superAdmin={superAdmin} />;
      case "area_map":
        return <AreaMap p={p} superAdmin={superAdmin} />;
      case "cash_book":
        return <Ledger p={p} />;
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
            <p>This account has no permissions yet. Ask your administrator for access.</p>
          </section>
        );
    }
  }
  return (
    <Mode.Provider value={session.mode}>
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
        signOut={() => void logout().finally(clear)}
        password={() => edit(true)}
      >
        {session.user.role === "super_admin" && <UpdateNotice />}
        {window.__CLINIC__?.review && (
          <p className="notice" role="status">
            <strong>Thalas Review:</strong> synthetic data only. Records stay in this separate
            test workspace.
          </p>
        )}
        {setupNotice &&
          !window.__CLINIC__?.review &&
          session.mode === "active" &&
          superAdmin && (
            <p className="notice">
              Print and secure your recovery key under Administration → Backups & License.{" "}
              <Button variant="ghost" onClick={() => showNotice(false)}>
                Dismiss
              </Button>
            </p>
          )}
        {session.mode !== "active" && (
          <div
            className={"license-banner " + (emergency ? "emergency" : "renewal")}
            role="status"
          >
            <div>
              <strong>
                {emergency ? "Read-only emergency mode" : "License renewal due"}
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
        {page()}
        {password && (
          <div className="overlay">
            <form
              className="panel dialog"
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
                <input type="password" required name="old" />
              </label>
              <label>
                New password
                <input type="password" required minLength={12} name="new" />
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
          </div>
        )}
      </Shell>
    </Mode.Provider>
  );
}
