import { Recovery } from "../components/Recovery";
import { Updates } from "../components/Updates";
import { PageHeader } from "../components/bits";
import type { User } from "../types";
import { Users } from "./Users";
import { AuditLog } from "./AuditLog";

export type AdminView = "users" | "recovery" | "audit";

/** Settings screens for users, backups and licence, and the audit log. */
export function Admin({
  self,
  write,
  view,
}: {
  self: User;
  write: boolean;
  view: AdminView;
}) {
  const superUser = self.role === "super_admin";
  if (view === "users") return <Users self={self} />;
  if (view === "audit") return <AuditLog />;
  return (
    <div className="mx-auto grid max-w-6xl gap-6">
      <PageHeader
        title="Backups and licence"
        description="Keep an encrypted copy of the clinic's records, and check the licence that keeps data entry open."
      />
      <Recovery admin={superUser} write={write} />
      {superUser && <Updates />}
    </div>
  );
}
