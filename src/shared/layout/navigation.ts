import {
  HeartPulse,
  Droplets,
  Wallet,
  Settings,
  type LucideIcon,
} from "lucide-react";
import type { Session } from "../api/generated";

export type Screen =
  | "patients"
  | "register"
  | "medicines"
  | "dashboard"
  | "alerts"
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
  | "deleted";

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
};
export type Group = { name: string; icon: LucideIcon; items: Item[] };

/** Sidebar tree. Each workspace lists its screens in the order staff use them. */
export const groups: Group[] = [
  {
    name: "Patient Care",
    icon: HeartPulse,
    items: [
      {
        id: "patients",
        label: "Patients",
        allowed: (a) => view(a, "profile") || write(a, "registration"),
      },
      {
        id: "register",
        label: "Register Child",
        allowed: (a) => write(a, "registration"),
      },
      {
        id: "medicines",
        label: "Medicine Stock",
        allowed: (a) => view(a, "medicines"),
      },
    ],
  },
  {
    name: "Blood Bank & Alerts",
    icon: Droplets,
    items: [
      {
        id: "dashboard",
        label: "Dashboard",
        allowed: (a) => view(a, "dashboard"),
      },
      {
        id: "alerts",
        label: "Alerts & Reminders",
        allowed: (a) => view(a, "alerts"),
      },
      {
        id: "demand",
        label: "Blood Demand",
        allowed: (a) => view(a, "demand"),
      },
      {
        id: "blood_donors",
        label: "Blood Donors",
        allowed: (a) => view(a, "blood_donors"),
      },
      {
        id: "area_map",
        label: "AJK Area Map",
        allowed: (a) => view(a, "locations"),
      },
    ],
  },
  {
    name: "NGO Finance & HR",
    icon: Wallet,
    items: [
      {
        id: "cash_book",
        label: "Cash Book",
        allowed: (a) => view(a, "accounting"),
      },
      {
        id: "financial_donors",
        label: "Financial Donors",
        allowed: (a) => view(a, "donations"),
      },
      { id: "staff", label: "Staff Directory", allowed: (a) => view(a, "hr") },
      { id: "attendance", label: "Attendance", allowed: (a) => view(a, "hr") },
      { id: "payroll", label: "Payroll", allowed: (a) => view(a, "hr") },
      {
        id: "payment_setup",
        label: "Payment Setup",
        allowed: (a) => view(a, "accounting"),
      },
    ],
  },
  {
    name: "Administration",
    icon: Settings,
    items: [
      // Always listed for Super Admin, including read-only emergency mode.
      { id: "users", label: "Users & Permissions", allowed: superAdmin },
      {
        id: "backups",
        label: "Backups & License",
        allowed: (a) => superAdmin(a) || write(a, "administration"),
      },
      {
        id: "audit",
        label: "Audit Log",
        allowed: (a) => view(a, "administration"),
      },
      {
        id: "deleted",
        label: "Deleted Records",
        allowed: (a) => view(a, "administration"),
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
/** Patients is the landing screen; otherwise the first screen this account may open. */
export function landing(a: Access): Screen | undefined {
  const open = allowedGroups(a).flatMap((g) => g.items.map((i) => i.id));
  return open.includes("patients") ? "patients" : open[0];
}
