import { request, authorize, all } from "../../shared/api/client";
import type { User, Login, NewUser, Account, Session, AuditLog } from "./types";
import type { DeletedRecord, Recover } from "../../shared/api/generated";
export const setupNeeded = () => request<boolean>("/setup");
export async function login(credentials: Login, setup: boolean) {
  if (setup) await createUser({ ...credentials, role: "super_admin" }, true);
  const r = await request<Session>("/auth/login", "POST", credentials);
  authorize(r.data.token);
  return r.data;
}
export const users = () => all<User>("/users");
export const createUser = (input: NewUser, setup = false) =>
  request<User>(setup ? "/setup" : "/users", "POST", input);
export const account = (id: string) => request<Account>("/users/" + id);
export const save = (u: User, permissions: Account["permissions"]) =>
  request("/users/" + u.id + "/permissions", "PUT", permissions, u.updated_at);
export const toggle = (u: User) =>
  request("/users/" + u.id, "PATCH", { active: !u.active }, u.updated_at);
export const changeRole = (u: User, role: string) =>
  request<Account>("/users/" + u.id, "PATCH", { role }, u.updated_at);
export const audit = (cursor = "0", filters = "") =>
  request<AuditLog[]>(
    "/audit-logs?cursor=" + encodeURIComponent(cursor) + filters,
  );
export const logout = () => request("/auth/logout", "POST");
/** A Super Admin who forgot their password sets a new one with the clinic recovery key. */
export const recover = (input: Recover) =>
  request<{ reset: boolean; revoked: boolean }>("/auth/recover", "POST", input);
export const changePassword = (
  current_password: string,
  new_password: string,
) => request("/auth/password", "POST", { current_password, new_password });
export const resetPassword = (u: User, new_password: string) =>
  request(
    "/users/" + u.id + "/reset-password",
    "POST",
    { new_password },
    u.updated_at,
  );
export const deletedRecords = () =>
  request<DeletedRecord[]>("/admin/deleted-records");
const restorePath: Record<string, string> = {
  patient: "/patients/",
  blood_donor: "/blood-donors/",
  financial_donor: "/financial-donors/",
};
export const restoreRecord = (r: DeletedRecord) =>
  request(
    restorePath[r.kind] + r.id + "/restore",
    "POST",
    { reason: "Restored from Deleted Records" },
    r.updated_at,
  );
