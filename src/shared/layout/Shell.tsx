import { useEmergency } from "../ui/License";
import {
  HeartPulse,
  Droplets,
  Wallet,
  Settings,
  Menu,
  LogOut,
  KeyRound,
} from "lucide-react";
import { useState } from "react";
import { Search } from "./Search";
import { BackupIndicator } from "./BackupIndicator";
import { Button } from "../ui/button";
const sections = [
  [
    "Patient Care",
    HeartPulse,
    "registration profile transfusions labs consultations medicines aid",
  ],
  [
    "Blood Bank & Alerts",
    Droplets,
    "demand blood_donors alerts locations dashboard",
  ],
  ["NGO Finance & HR", Wallet, "donations accounting hr"],
  ["Administration", Settings, "administration"],
] as const;
export function Shell({
  brand,
  username,
  role,
  allowed,
  current,
  navigate,
  signOut,
  password,
  children,
}: {
  brand: React.ReactNode;
  username: string;
  role: string;
  allowed: (k: string) => boolean;
  current: number;
  navigate: (i: number) => void;
  signOut: () => void;
  password: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="shell">
      <aside className={open ? "open" : ""}>
        {brand}
        <nav>
          <p>WORKSPACES</p>
          {sections.map(
            ([name, Icon, keys], i) =>
              keys.split(" ").some(allowed) && (
                <button
                  className={current === i ? "active" : ""}
                  onClick={() => {
                    navigate(i);
                    setOpen(false);
                  }}
                  key={name}
                >
                  <Icon size={18} />
                  {name}
                </button>
              ),
          )}
        </nav>
        <section className="identity">
          <strong>{username}</strong>
          <small>{role.replace("_", " ")}</small>
          {!useEmergency() && (
            <button onClick={password}>
              <KeyRound size={15} />
              Password
            </button>
          )}
          <button onClick={signOut}>
            <LogOut size={15} />
            Sign out
          </button>
        </section>
      </aside>
      {open && (
        <button
          className="shade"
          aria-label="Close navigation"
          onClick={() => setOpen(false)}
        />
      )}
      <section className="workspace">
        <header className="bar">
          <Button
            variant="ghost"
            aria-label="Workspaces"
            className="menu"
            onClick={() => setOpen(true)}
          >
            <Menu size={19} />
          </Button>
          <Search allowed={allowed("profile")} />
          <BackupIndicator />
        </header>
        <main>{children}</main>
      </section>
    </div>
  );
}
