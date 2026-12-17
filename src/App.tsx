import { Mode } from "./shared/ui/License";
import type { License, Account } from "./shared/api/generated";
import { request } from "./shared/api/client";
import { Inventory } from "./features/medicines";
import { Finance } from "./shared/layout/Finance";
import { PatientCare } from "./features/profile";
import { Registration } from "./features/registration";
import { useEffect, useState } from "react";
import {
  Brand,
  Login,
  UpdateNotice,
  Admin,
  logout,
  changePassword,
  type Session,
} from "./features/administration";
import { Planning } from "./shared/layout/Planning";
import { Shell } from "./shared/layout/Shell";
import { Button } from "./shared/ui/button";
import { authorize } from "./shared/api/client";
export default function App() {
  const [setupNotice,showNotice]=useState(false)
const [stock, inventory] = useState(false);
  const [patient, select] = useState(""),
    [registration, start] = useState<string>();
  useEffect(() => {
    function open(e: Event) {
      inventory(false);
      select((e as CustomEvent<string>).detail);
      start(undefined);
      go(0);
    }
    window.addEventListener("open-patient", open);
    return () => window.removeEventListener("open-patient", open);
  }, []);
  const [session, set] = useState<Session>(),
    [current, go] = useState(1),
    [password, edit] = useState(false),
    [error, fail] = useState("");
  function clear() {
    inventory(false);
    authorize("");
    set(undefined);
    select("");
    start(undefined);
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
        start(undefined);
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
        onLogin={(s,created) => {showNotice(created);
          set(s);
          go(
            s.permissions.locations !== "none"
              ? 1
              : s.permissions.administration !== "none"
                ? 3
                : 0,
          );
        }}
      />
    );
  const can = (k: string) =>
    !!session.permissions[k] && session.permissions[k] !== "none";
  return (
    <Mode.Provider value={session.mode}>
      <Shell
        key={session.mode + JSON.stringify(session.permissions)}
        brand={<Brand />}
        username={session.user.username}
        role={session.user.role}
        allowed={can}
        current={current}
        navigate={(i) => {
          inventory(false);
          go(i);
        }}
        signOut={() => void logout().finally(clear)}
        password={() => edit(true)}
      >
        {session.user.role === "super_admin" && <UpdateNotice />}
        {window.__CLINIC__?.review && (
          <p className="panel p-3 mb-3" role="status">
            <strong>Thalas Review</strong> · Synthetic data only. Records stay in this separate test workspace.
            {current === 1 && setupNotice && " Start by adding a district, tehsil and village under Locations."}
          </p>
        )}
        {setupNotice && !window.__CLINIC__?.review && session.mode === "active" && session.user.role === "super_admin" && <p className="panel p-3">Print and secure your recovery key under Administration → Backups & license. <Button variant="ghost" onClick={()=>showNotice(false)}>Dismiss</Button></p>}
        {session.mode !== "active" && (
          <p className="panel p-3 mb-3" role="status">
            {session.mode === "emergency"
              ? window.__CLINIC__?.licenseConfigured === false
                ? "Read-only emergency mode · This build has no activation key. Open Thalas Review to enter synthetic test data. For live use, contact your provider."
                : session.user.role === "super_admin"
                  ? "Read-only emergency mode · Data entry is locked. Open Administration → Backups & license to restore access."
                  : "Read-only emergency mode · Contact your administrator for license recovery."
              : "License renewal due"}
          </p>
        )}
        {current === 0 && registration === undefined && can("medicines") && (
          <Button
            className="mb-3"
            variant="outline"
            onClick={() => inventory(!stock)}
          >
            {stock ? "Back to patient care" : "Medicine stock"}
          </Button>
        )}
        {current === 0 && stock && can("medicines") ? (
          <Inventory
            edit={["edit", "full_void"].includes(
              session.permissions.medicines ?? "",
            )}
          />
        ) : current === 2 ? (
          <Finance p={session.permissions} />
        ) : current === 0 &&
          registration !== undefined &&
          ["edit", "full_void"].includes(
            session.permissions.registration ?? "",
          ) ? (
          <Registration
            family={registration}
            finish={(id) => {
              select(id);
              start(undefined);
            }}
          />
        ) : current === 0 && can("profile") ? (
          <PatientCare
            key={patient}
            id={patient}
            select={select}
            edit={["edit", "full_void"].includes(
              session.permissions.registration ?? "",
            )}
            start={(family) => start(family ?? "")}
          />
        ) : current === 0 &&
          ["edit", "full_void"].includes(
            session.permissions.registration ?? "",
          ) ? (
          <Button onClick={() => start("")}>Register child</Button>
        ) : current === 1 ? (
          <Planning p={session.permissions} />
        ) : current === 3 && can("administration") ? (
          <Admin
            self={session.user}
            write={["edit", "full_void"].includes(
              session.permissions.administration ?? "",
            )}
          />
        ) : (
          <section className="panel p-8">
            <h1>
              {
                [
                  "Patient Care",
                  "Blood Bank & Alerts",
                  "NGO Finance & HR",
                  "Administration",
                ][current]
              }
            </h1>
            <p>No tools available for this account in the foundation build.</p>
          </section>
        )}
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
