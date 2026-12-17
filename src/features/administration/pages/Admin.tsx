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
export function Admin({ self, write }: { self: User; write: boolean }) {
  const superUser = self.role === "super_admin",
    emergency = useEmergency(),
    admin = superUser && !emergency;
  const [records, setRecords] = useState<User[]>([]),
    [logs, setLogs] = useState<AuditLog[]>([]),
    [next, setNext] = useState<string | null>(null),
    [tab, setTab] = useState(
      emergency && superUser ? "recovery" : admin ? "users" : "audit",
    ),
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
    const r = await audit(cursor);
    setLogs((prev) => (cursor ? [...prev, ...r.data] : r.data));
    setNext(r.meta.next_cursor);
  }
  useEffect(() => {
    if (tab !== "recovery") void run(tab === "users" ? refresh : () => read());
  }, [tab]);
  return (
    <>
      <p className="kicker">ADMINISTRATION</p>
      <h1>Access & activity</h1>
      <div className="flex gap-2 my-5">
        {(superUser || write) && (
          <Button onClick={() => setTab("recovery")}>Backups & license</Button>
        )}
        {admin && (
          <Button
            variant={tab === "users" ? "default" : "outline"}
            onClick={() => setTab("users")}
          >
            Users & permissions
          </Button>
        )}
        <Button
          variant={tab === "audit" ? "default" : "outline"}
          onClick={() => setTab("audit")}
        >
          Audit log
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {tab === "recovery" ? (
        <>
          <Recovery admin={superUser} write={write} />
          {superUser && <Updates />}
        </>
      ) : tab === "users" ? (
        <>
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
                    disabled={busy}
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
              <h3>Permissions · {selected.user.username}</h3>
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
                          {level.replace("_", " / ")}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <Button
                disabled={busy}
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
                <Button disabled={busy} variant="outline">
                  Reset password
                </Button>
              </form>
            </section>
          )}
        </>
      ) : (
        <section className="panel">
          {logs.map((l) => (
            <div className="line" key={l.id}>
              <time>{new Date(l.created_at).toLocaleString()}</time>
              <b>{l.action}</b>
              <span>{l.module}</span>
              <small>
                Actor {l.created_by}
                <br />
                Record {l.record_id} {l.reason}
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
