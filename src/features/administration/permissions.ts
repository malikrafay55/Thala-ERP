/** Plain words for the permission areas and levels staff see in Settings. */
export const MODULE_LABELS: Record<string, string> = {
  registration: "Register and edit children",
  profile: "Patient records",
  transfusions: "Transfusions and bookings",
  labs: "Lab reports",
  consultations: "Checkups",
  medicines: "Medicine stock",
  aid: "Financial aid to families",
  demand: "Blood demand",
  blood_donors: "Blood donors",
  alerts: "Alerts and reminders",
  locations: "Areas and villages",
  dashboard: "Dashboard and reports",
  donations: "NGO donors and donations",
  accounting: "Cash book and accounts",
  hr: "Staff, attendance and salaries",
  administration: "Backups, audit log and deleted records",
};

/** Same order as the permission matrix on the server (core/rbac MODULES). */
export const MODULE_ORDER = Object.keys(MODULE_LABELS);

export const LEVELS: [value: string, label: string][] = [
  ["none", "No access"],
  ["view", "View only"],
  ["edit", "View and edit"],
  ["full_void", "Edit, cancel and delete"],
];
export const levelLabel = (level: string) =>
  LEVELS.find(([v]) => v === level)?.[1] ?? level;

export const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin",
  manager: "Manager",
};
export const roleLabel = (role: string) => ROLE_LABELS[role] ?? role;

/**
 * What each role starts with (core/rbac `defaults`). A Super Admin always has
 * everything; a Manager starts with view and edit everywhere except backups and
 * the audit log, and a Super Admin can change each area per Manager.
 */
export const ROLE_DEFAULTS: Record<string, (module: string) => string> = {
  super_admin: () => "full_void",
  manager: (m) => (m === "administration" ? "none" : "edit"),
};

export const moduleLabel = (m: string) =>
  MODULE_LABELS[m] ?? m.replaceAll("_", " ");
