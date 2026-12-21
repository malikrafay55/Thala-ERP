import { Recovery } from "../components/Recovery";
import { Updates } from "../components/Updates";
import { useEmergency } from "../../../shared/ui/License";
import { useState, useEffect } from "react";
import {
  account,
  audit,
  createUser,
  save,
  toggle,
  users,
  resetPassword,
} from "../api";
import type { AuditLog, User, Account } from "../types";
import { Button } from "../../../shared/ui/button";
export type AdminView = "users" | "recovery" | "audit";
export function Admin({
  self,
  write,
  view,
}: {
  self: User;
  write: boolean;
  view: AdminView;
}) {
  const superUser = self.role === "super_admin",
    emergency = useEmergency(),
    admin = superUser && !emergency;
  const [records, setRecords] = useState<User[]>([]),
    [filters, filter] = useState(""),
    [logs, setLogs] = useState<AuditLog[]>([]),
    [next, setNext] = useState<string | null>(null),
    tab = view,
    [selected, setSelected] = useState<Account>(),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false);
  async function run(job: () => Promise<void>) {
    fail("");
    setBusy(true);
    try {
      await job();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    setRecords(await users());
    setSelected(undefined);
  }
  async function read(cursor?: string) {
    const r = await audit(cursor, filters);
    setLogs((prev) => (cursor ? [...prev, ...r.data] : r.data));
    setNext(r.meta.next_cursor);
  }
  useEffect(() => {
    if (tab !== "recovery") void run(tab === "users" ? refresh : () => read());
  }, [tab, filters]);
  return (
    <>
      <h1>
        {tab === "users"
          ? "Users & Permissions"
          : tab === "recovery"
            ? "Backups & License"
            : "Audit Log"}
      </h1>
      {tab === "users" && emergency && (
        <p className="notice warning" role="status">
          Read-only emergency mode. Accounts and permissions are shown for
          reference; changes unlock after the license is renewed.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {tab === "recovery" ? (
        <>
          <Recovery admin={superUser} write={write} />
          {superUser && <Updates />}
        </>
      ) : tab === "users" ? (
        <>
          <fieldset disabled={!admin} className="contents">
            <form
              className="panel flex flex-wrap items-end gap-3 p-5"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const f = new FormData(form);
                void run(async () => {
                  await createUser({
                    username: String(f.get("username")),
                    password: String(f.get("password")),
                    role: String(f.get("role")),
                  });
                  form.reset();
                  await refresh();
                });
              }}
            >
              <label>
                Username
                <input name="username" required minLength={3} />
              </label>
              <label>
                Initial password
                <input
                  type="password"
                  name="password"
                  required
                  minLength={12}
                  autoComplete="new-password"
                />
              </label>
              <label>
                Role
                <select name="role">
                  <option value="manager">Manager</option>
                  <option value="super_admin">Super Admin</option>
                </select>
              </label>
              <Button disabled={busy}>Add user</Button>
            </form>
          </fieldset>
          <div className="panel mt-5">
            {records.map((u) => (
              <div className="line" key={u.id}>
                <strong>{u.username}</strong>
                <span>{u.role.replace("_", " ")}</span>
                <span>{u.active ? "Active" : "Inactive"}</span>
                {u.role === "manager" && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void run(async () =>
                        setSelected((await account(u.id)).data),
                      )
                    }
                  >
                    Permissions
                  </Button>
                )}
                {u.id !== self.id && (
                  <Button
                    variant="ghost"
                    disabled={busy || !admin}
                    onClick={() =>
                      void run(async () => {
                        await toggle(u);
                        await refresh();
                      })
                    }
                  >
                    {u.active ? "Deactivate" : "Activate"}
                  </Button>
                )}
              </div>
            ))}
          </div>
          {selected && (
            <section className="panel p-5 mt-5">
              <h3>Permissions for {selected.user.username}</h3>
              <p>Saving signs this user out of active sessions.</p>
              <div className="matrix">
                {Object.entries(selected.permissions).map(([k, v]) => (
                  <label key={k}>
                    {k.replaceAll("_", " ")}
                    <select
                      value={v}
                      onChange={(e) =>
                        setSelected({
                          ...selected,
                          permissions: {
                            ...selected.permissions,
                            [k]: e.target.value,
                          },
                        })
                      }
                    >
                      {["none", "view", "edit", "full_void"].map((level) => (
                        <option key={level} value={level}>
                          {level === "full_void"
                            ? "Full access including void"
                            : level}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <Button
                disabled={busy || !admin}
                onClick={() =>
                  void run(async () => {
                    await save(selected.user, selected.permissions);
                    await refresh();
                  })
                }
              >
                Save permissions
              </Button>
              <form
                className="flex items-end gap-2 mt-6 flex-wrap"
                onSubmit={(e) => {
                  e.preventDefault();
                  const password = String(
                    new FormData(e.currentTarget).get("new"),
                  );
                  void run(async () => {
                    await resetPassword(selected.user, password);
                    await refresh();
                  });
                }}
              >
                <label>
                  New password
                  <input type="password" required minLength={12} name="new" />
                </label>
                <Button disabled={busy || !admin} variant="outline">
                  Reset password
                </Button>
              </form>
            </section>
          )}
        </>
      ) : (
        <section className="panel">
          <form
            className="toolbar"
            onSubmit={(e) => {
              e.preventDefault();
              const q = new URLSearchParams();
              new FormData(e.currentTarget).forEach((v, k) => {
                if (String(v).trim()) q.set(k, String(v).trim());
              });
              filter("&" + q);
            }}
          >
            <label>
              Module
              <input name="module" placeholder="hr" />
            </label>
            <label>
              Action
              <select name="action">
                <option value="">All actions</option>
                {[
                  "CREATE",
                  "UPDATE",
                  "STATUS_CHANGE",
                  "VOID",
                  "RESTORE",
                  "VENDOR_SUPPORT",
                ].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Search
              <input name="q" placeholder="Actor, record or reason" />
            </label>
            <Button>Apply filters</Button>
            <Button type="reset" variant="outline" onClick={() => filter("")}>
              Clear
            </Button>
          </form>
          {logs.map((l) => (
            <div className="line" key={l.id}>
              <time>{new Date(l.created_at).toLocaleString()}</time>
              <b>{l.action}</b>
              <span>{l.module}</span>
              <small>
                Actor {l.actor_label}
                <br />
                Record {l.record_label} {l.reason}
              </small>
            </div>
          ))}
          {next && (
            <Button disabled={busy} onClick={() => void run(() => read(next))}>
              Load more
            </Button>
          )}
        </section>
      )}
    </>
  );
}
