import {
  BarChart3,
  Boxes,
  Droplet,
  House,
  Settings,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { Session } from "../api/generated";
import { datasets } from "../api/csv";

export type Screen =
  | "home"
  | "today"
  | "patients"
  | "register"
  | "medicines"
  | "dashboard"
  | "alerts"
  | "calls"
  | "demand"
  | "blood_donors"
  | "area_map"
  | "cash_book"
  | "financial_donors"
  | "staff"
  | "attendance"
  | "payroll"
  | "payment_setup"
  | "users"
  | "backups"
  | "audit"
  | "deleted"
  | "data"
  | "clinic"
  | "lab_tests";

type Access = { permissions: Session["permissions"]; role: string };
const view = (a: Access, m: string) =>
  !!a.permissions[m] && a.permissions[m] !== "none";
const write = (a: Access, m: string) =>
  ["edit", "full_void"].includes(a.permissions[m] ?? "");
const superAdmin = (a: Access) => a.role === "super_admin";

export type Item = {
  id: Screen;
  label: string;
  allowed: (a: Access) => boolean;
  /** Reachable (from Home, search and links) but not listed in the sidebar unless it is open. */
  unlisted?: boolean;
};
/** One sidebar destination. A group with one screen opens it directly. */
export type Group = { name: string; icon: LucideIcon; items: Item[] };

/**
 * Modules that give Home a card of its own: today's queue, blood for the week, follow-ups (and
 * with them stock), or the money cards. An account with none of them, such as a stock-only or a
 * registration-only clerk, has nothing to act on there and lands on its own screen instead.
 */
const HOME_MODULES = ["transfusions", "alerts", "demand", "accounting"];

/**
 * The sidebar destinations and every screen under them, in the order staff use them. The six of
 * the redesign (owner approval, 22 Dec 2026) became seven in 0.1.10: Home replaces Today as the
 * first destination and the landing screen, Today's list and Alerts move under Patients, and the
 * old Dashboard becomes Reports. Today's list is no longer listed in the sidebar (Home opens it). Each screen keeps the permission rule it had before.
 */
export const groups: Group[] = [
  {
    name: "Home",
    icon: House,
    items: [
      {
        id: "home",
        label: "Home",
        allowed: (a) => HOME_MODULES.some((m) => view(a, m)),
      },
    ],
  },
  {
    name: "Patients",
    icon: Users,
    items: [
      {
        id: "patients",
        label: "Patient list",
        allowed: (a) => view(a, "profile") || write(a, "registration"),
      },
      {
        id: "register",
        label: "Register child",
        allowed: (a) => write(a, "registration"),
      },
      {
        // Home covers the day; the full list opens from Home's "Open today's list".
        id: "today",
        label: "Today's list",
        allowed: (a) => view(a, "alerts"),
        unlisted: true,
      },
      {
        id: "alerts",
        label: "Alerts and reminders",
        allowed: (a) => view(a, "alerts"),
      },
      {
        // Parents to ring for overdue transfusions, missed checkups and ferritin tests.
        id: "calls",
        label: "Call sheet",
        allowed: (a) => view(a, "alerts"),
      },
    ],
  },
  {
    name: "Blood bank",
    icon: Droplet,
    items: [
      {
        id: "demand",
        label: "Blood demand",
        allowed: (a) => view(a, "demand"),
      },
      {
        id: "blood_donors",
        label: "Blood donors",
        allowed: (a) => view(a, "blood_donors"),
      },
      {
        id: "area_map",
        label: "Area map",
        allowed: (a) => view(a, "locations"),
      },
    ],
  },
  {
    name: "Stock",
    icon: Boxes,
    items: [
      {
        id: "medicines",
        label: "Stock",
        allowed: (a) => view(a, "medicines"),
      },
    ],
  },
  {
    name: "Money and staff",
    icon: Wallet,
    items: [
      {
        id: "cash_book",
        label: "Cash book",
        allowed: (a) => view(a, "accounting"),
      },
      { id: "attendance", label: "Attendance", allowed: (a) => view(a, "hr") },
      { id: "payroll", label: "Salaries", allowed: (a) => view(a, "hr") },
      {
        id: "financial_donors",
        label: "Donors",
        allowed: (a) => view(a, "donations"),
      },
      { id: "staff", label: "Staff", allowed: (a) => view(a, "hr") },
      {
        id: "payment_setup",
        label: "Payment setup",
        allowed: (a) => view(a, "accounting"),
      },
    ],
  },
  {
    name: "Reports",
    icon: BarChart3,
    items: [
      {
        id: "dashboard",
        label: "Reports",
        allowed: (a) => view(a, "dashboard"),
      },
    ],
  },
  {
    name: "Settings",
    icon: Settings,
    items: [
      // Always listed for Super Admin, including read-only emergency mode.
      { id: "users", label: "Users and permissions", allowed: superAdmin },
      {
        id: "backups",
        label: "Backups and licence",
        allowed: (a) => superAdmin(a) || write(a, "administration"),
      },
      {
        id: "audit",
        label: "Audit log",
        allowed: (a) => view(a, "administration"),
      },
      {
        id: "deleted",
        label: "Deleted records",
        allowed: (a) => view(a, "administration"),
      },
      { id: "clinic", label: "Clinic settings", allowed: superAdmin },
      { id: "lab_tests", label: "Lab tests", allowed: (a) => view(a, "labs") },
      {
        // Listed for anyone who may export at least one CSV dataset.
        id: "data",
        label: "Data import and export",
        allowed: (a) => datasets.some((d) => view(a, d.module)),
      },
    ],
  },
];

export function allowedGroups(a: Access) {
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => i.allowed(a)) }))
    .filter((g) => g.items.length);
}
export function locate(screen: Screen) {
  for (const g of groups) {
    const item = g.items.find((i) => i.id === screen);
    if (item) return { group: g, item };
  }
  return undefined;
}
/** A group lists its screens under it when it has more than one in the full tree. */
export const hasScreens = (name: string) =>
  (groups.find((g) => g.name === name)?.items.length ?? 0) > 1;
/** Home is the landing screen, then Patients; otherwise the first screen this account may open. */
export function landing(a: Access): Screen | undefined {
  const open = allowedGroups(a).flatMap((g) => g.items.map((i) => i.id));
  return open.includes("home")
    ? "home"
    : open.includes("patients")
      ? "patients"
      : open[0];
}
