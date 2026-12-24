import { useCallback, useEffect, useMemo, useState } from "react";
import { PasswordInput } from "../../../shared/ui/PasswordInput";
import type { ColumnDef } from "@tanstack/react-table";
import { MoreHorizontal, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "../../../shared/api/client";
import { Button } from "../../../shared/ui/button";
import { Input } from "../../../shared/ui/input";
import { DataTable } from "../../../shared/ui/DataTable";
import { ConfirmDialog } from "../../../shared/ui/ConfirmDialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "../../../shared/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../shared/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../../shared/ui/table";
import { useEmergency } from "../../../shared/ui/License";
import { formatDate } from "../../../shared/format";
import {
  account,
  changeRole,
  createUser,
  resetPassword,
  save,
  toggle,
  users,
} from "../api";
import type { Account, User } from "../types";
import {
  FieldRow,
  NativeSelect,
  Note,
  PageHeader,
  Section,
} from "../components/bits";
import { FormDialog } from "../components/FormDialog";
import {
  LEVELS,
  MODULE_ORDER,
  ROLE_DEFAULTS,
  levelLabel,
  moduleLabel,
  roleLabel,
} from "../permissions";

type Action =
  | { kind: "add" }
  | { kind: "role"; user: User }
  | { kind: "password"; user: User }
  | { kind: "signin"; user: User }
  | { kind: "permissions"; account: Account };

/** Settings > Users and permissions: who may sign in, their role and what each Manager may do. */
export function Users({ self }: { self: User }) {
  const emergency = useEmergency(),
    admin = self.role === "super_admin" && !emergency;
  const [rows, setRows] = useState<User[]>(),
    [error, setError] = useState(""),
    [action, setAction] = useState<Action>(),
    [tick, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    users()
      .then((r) => live && setRows(r))
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [tick]);
  const reload = () => refresh((n) => n + 1);
  const close = () => setAction(undefined);
  const openPermissions = useCallback(async (u: User) => {
    try {
      setAction({ kind: "permissions", account: (await account(u.id)).data });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, []);

  const columns = useMemo<ColumnDef<User, unknown>[]>(
    () => [
      {
        accessorKey: "username",
        header: "Username",
        cell: ({ row: { original: u } }) => (
          <div className="min-w-0">
            <div className="font-semibold text-foreground">{u.username}</div>
            {u.id === self.id && (
              <div className="text-sm text-muted-foreground">Signed in now</div>
            )}
          </div>
        ),
      },
      {
        id: "role",
        accessorFn: (u) => roleLabel(u.role),
        header: "Role",
      },
      {
        id: "active",
        accessorFn: (u) => (u.active ? 0 : 1),
        header: "Sign-in",
        cell: ({ row: { original: u } }) =>
          u.active ? (
            <span>Can sign in</span>
          ) : (
            <span className="font-medium text-danger">Turned off</span>
          ),
      },
      {
        accessorKey: "created_at",
        header: "Added",
        meta: { className: "whitespace-nowrap max-md:hidden" },
        cell: ({ getValue }) => formatDate(getValue<string>()),
      },
      {
        id: "actions",
        enableSorting: false,
        header: () => <span className="sr-only">More</span>,
        meta: { className: "w-12 text-right" },
        cell: ({ row: { original: u } }) => (
          <div
            className="flex justify-end"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={"More for " + u.username}
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {u.role === "manager" && (
                  <DropdownMenuItem onSelect={() => void openPermissions(u)}>
                    {admin ? "Permissions" : "View permissions"}
                  </DropdownMenuItem>
                )}
                {admin && (
                  <>
                    <DropdownMenuItem
                      onSelect={() => setAction({ kind: "role", user: u })}
                    >
                      Change role
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => setAction({ kind: "password", user: u })}
                    >
                      Reset password
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant={u.active ? "destructive" : "default"}
                      onSelect={() => setAction({ kind: "signin", user: u })}
                    >
                      {u.active ? "Turn off sign-in" : "Turn on sign-in"}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [admin, self.id, openPermissions],
  );

  return (
    <div className="mx-auto grid max-w-6xl gap-6">
      <PageHeader
        title="Users and permissions"
        description="Everyone who can sign in to Thalas, their role, and what each Manager may see and change."
        action={
          admin && (
            <Button onClick={() => setAction({ kind: "add" })}>
              <UserPlus className="size-4" aria-hidden />
              Add user
            </Button>
          )
        }
      />
      {emergency && (
        <Note tone="warn">
          Read-only emergency mode. Accounts and permissions are shown for
          reference; changes unlock after the licence is renewed.
        </Note>
      )}
      <DataTable
        label="Users"
        columns={columns}
        data={rows}
        getRowId={(u) => u.id}
        loading={!rows && !error}
        error={error || undefined}
        onRetry={reload}
        initialSorting={[{ id: "username", desc: false }]}
      />
      <RoleSummary />
      {action?.kind === "add" && <AddUser close={close} done={reload} />}
      {action?.kind === "role" && (
        <ChangeRole
          user={action.user}
          self={self}
          close={close}
          done={reload}
        />
      )}
      {action?.kind === "password" && (
        <ResetPassword user={action.user} close={close} done={reload} />
      )}
      {action?.kind === "signin" && (
        <SignIn user={action.user} self={self} close={close} done={reload} />
      )}
      {action?.kind === "permissions" && (
        <Permissions
          initial={action.account}
          editable={admin}
          close={close}
          done={reload}
        />
      )}
    </div>
  );
}

/** A refusal in staff words; changes to one's own account get their own sentence. */
function explain(e: unknown, own: boolean) {
  if (e instanceof ApiError && e.code === "FORBIDDEN" && own)
    return "You cannot change your own role or turn off your own sign-in. Ask another Super Admin to do it.";
  return (e as Error).message;
}

function useSubmit(done: () => void, close: () => void) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const submit = async (job: () => Promise<string>, own = false) => {
    setBusy(true);
    setError("");
    try {
      const message = await job();
      toast.success(message);
      close();
      done();
    } catch (e) {
      setError(explain(e, own));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

function AddUser({ close, done }: { close: () => void; done: () => void }) {
  const { busy, error, submit } = useSubmit(done, close);
  return (
    <FormDialog
      title="Add user"
      description="The new person signs in with this username and password, then changes the password from the account menu."
      submitLabel="Add user"
      busy={busy}
      error={error}
      close={close}
      onSubmit={(form) => {
        const f = new FormData(form);
        const username = String(f.get("username")).trim();
        void submit(async () => {
          await createUser({
            username,
            password: String(f.get("password")),
            role: String(f.get("role")),
          });
          return username + " was added";
        });
      }}
    >
      <FieldRow id="new-username" label="Username">
        <Input
          id="new-username"
          name="username"
          required
          minLength={3}
          autoComplete="off"
          spellCheck={false}
          className="max-w-xs"
        />
      </FieldRow>
      <FieldRow
        id="new-password"
        label="First password"
        hint="At least 12 characters."
      >
        <PasswordInput
          id="new-password"
          name="password"
          required
          minLength={12}
          autoComplete="new-password"
          className="max-w-xs"
        />
      </FieldRow>
      <FieldRow id="new-role" label="Role">
        <NativeSelect
          id="new-role"
          name="role"
          defaultValue="manager"
          className="max-w-xs"
        >
          <option value="manager">Manager</option>
          <option value="super_admin">Super Admin</option>
        </NativeSelect>
      </FieldRow>
    </FormDialog>
  );
}

function ChangeRole({
  user,
  self,
  close,
  done,
}: {
  user: User;
  self: User;
  close: () => void;
  done: () => void;
}) {
  const { busy, error, submit } = useSubmit(done, close);
  return (
    <FormDialog
      title={"Change role for " + user.username}
      description="A Super Admin can do everything, including users and backups. A Manager starts with the default permissions for the role. The person is signed out of open sessions."
      submitLabel="Change role"
      busy={busy}
      error={error}
      close={close}
      onSubmit={(form) => {
        const role = String(new FormData(form).get("role"));
        void submit(async () => {
          await changeRole(user, role);
          return user.username + " is now " + roleLabel(role);
        }, user.id === self.id);
      }}
    >
      <FieldRow id="change-role" label="Role">
        <NativeSelect
          id="change-role"
          name="role"
          defaultValue={user.role === "super_admin" ? "manager" : "super_admin"}
          className="max-w-xs"
        >
          <option value="manager">Manager</option>
          <option value="super_admin">Super Admin</option>
        </NativeSelect>
      </FieldRow>
    </FormDialog>
  );
}

function ResetPassword({
  user,
  close,
  done,
}: {
  user: User;
  close: () => void;
  done: () => void;
}) {
  const { busy, error, submit } = useSubmit(done, close);
  return (
    <FormDialog
      title={"Reset password for " + user.username}
      description="Give the new password to the person in private. Their open sessions end."
      submitLabel="Reset password"
      busy={busy}
      error={error}
      close={close}
      onSubmit={(form) => {
        const password = String(new FormData(form).get("new_password"));
        void submit(async () => {
          await resetPassword(user, password);
          return "Password reset for " + user.username;
        });
      }}
    >
      <FieldRow
        id="reset-password"
        label="New password"
        hint="At least 12 characters."
      >
        <PasswordInput
          id="reset-password"
          name="new_password"
          required
          minLength={12}
          autoComplete="new-password"
          className="max-w-xs"
        />
      </FieldRow>
    </FormDialog>
  );
}

function SignIn({
  user,
  self,
  close,
  done,
}: {
  user: User;
  self: User;
  close: () => void;
  done: () => void;
}) {
  const { busy, error, submit } = useSubmit(done, close);
  const off = user.active;
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && close()}
      busy={busy}
      destructive={off}
      title={
        (off ? "Turn off sign-in for " : "Turn on sign-in for ") +
        user.username +
        "?"
      }
      description={
        off
          ? "They are signed out at once and cannot sign in until a Super Admin turns sign-in back on. Their records and history stay."
          : "They can sign in again with their current password."
      }
      confirmLabel={off ? "Turn off sign-in" : "Turn on sign-in"}
      onConfirm={() =>
        submit(async () => {
          await toggle(user);
          return off
            ? "Sign-in turned off for " + user.username
            : "Sign-in turned on for " + user.username;
        }, user.id === self.id)
      }
    >
      {error && <Note tone="danger">{error}</Note>}
    </ConfirmDialog>
  );
}

function Permissions({
  initial,
  editable,
  close,
  done,
}: {
  initial: Account;
  editable: boolean;
  close: () => void;
  done: () => void;
}) {
  const [grants, setGrants] = useState(initial.permissions);
  const { busy, error, submit } = useSubmit(done, close);
  const modules = [
    ...MODULE_ORDER.filter((m) => m in grants),
    ...Object.keys(grants).filter((m) => !MODULE_ORDER.includes(m)),
  ];
  return (
    <Sheet open onOpenChange={(o) => !o && !busy && close()}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 p-0 sm:max-w-lg"
      >
        <SheetHeader className="border-b p-5">
          <SheetTitle>Permissions for {initial.user.username}</SheetTitle>
          <SheetDescription>
            {editable
              ? "Choose what this Manager may do in each area. Saving signs them out of open sessions."
              : "What this Manager may do in each area."}
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <div className="grid gap-3" data-permissions>
            {modules.map((m) => (
              <div
                key={m}
                className="grid items-center gap-1.5 sm:grid-cols-[1fr_13rem] sm:gap-4"
              >
                <label htmlFor={"grant-" + m} className="text-sm font-medium">
                  {moduleLabel(m)}
                </label>
                <NativeSelect
                  id={"grant-" + m}
                  value={grants[m] ?? "none"}
                  disabled={!editable || busy}
                  onChange={(e) =>
                    setGrants({ ...grants, [m]: e.target.value })
                  }
                >
                  {LEVELS.map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ))}
          </div>
        </div>
        <SheetFooter className="border-t p-4">
          {error && <Note tone="danger">{error}</Note>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={close} disabled={busy}>
              {editable ? "Cancel" : "Close"}
            </Button>
            {editable && (
              <Button
                disabled={busy}
                onClick={() =>
                  void submit(async () => {
                    await save(initial.user, grants);
                    return "Permissions saved for " + initial.user.username;
                  })
                }
              >
                {busy ? "Saving…" : "Save permissions"}
              </Button>
            )}
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

/** Read-only: what each role starts with in every area. */
function RoleSummary() {
  return (
    <Section
      title="What each role can do"
      id="role-summary-title"
      description="A Super Admin can do everything, including users, backups and clinic settings. A Manager starts with these permissions; a Super Admin can change them for each Manager."
    >
      <div className="overflow-x-auto">
        <Table aria-labelledby="role-summary-title">
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Area</TableHead>
              <TableHead scope="col">Super Admin</TableHead>
              <TableHead scope="col">Manager, to start with</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {MODULE_ORDER.map((m) => (
              <TableRow key={m}>
                <TableCell className="font-medium">{moduleLabel(m)}</TableCell>
                <TableCell>
                  {levelLabel(ROLE_DEFAULTS.super_admin(m))}
                </TableCell>
                <TableCell
                  className={
                    ROLE_DEFAULTS.manager(m) === "none"
                      ? "text-muted-foreground"
                      : undefined
                  }
                >
                  {levelLabel(ROLE_DEFAULTS.manager(m))}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Section>
  );
}
