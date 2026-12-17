import { useEmergency } from "../ui/License";
import { Menu, LogOut, KeyRound, ChevronLeft } from "lucide-react";
import { useState } from "react";
import { Search } from "./Search";
import { BackupIndicator } from "./BackupIndicator";
import { Button } from "../ui/button";
import type { Group, Screen } from "./navigation";

export type Crumb = { label: string; go?: () => void };

export function Shell({
  brand,
  username,
  role,
  groups,
  current,
  navigate,
  trail,
  back,
  search,
  signOut,
  password,
  children,
}: {
  brand: React.ReactNode;
  username: string;
  role: string;
  groups: Group[];
  current?: Screen;
  navigate: (s: Screen) => void;
  /** Breadcrumb trail, workspace first. */
  trail: Crumb[];
  /** Contextual back action on detail and form screens. */
  back?: Crumb;
  search: boolean;
  signOut: () => void;
  password: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="shell">
      <aside className={open ? "open" : ""}>
        {brand}
        <nav aria-label="Workspaces">
          {groups.map(({ name, icon: Icon, items }) => (
            <section key={name} className="nav-group">
              <h2>
                <Icon size={17} aria-hidden />
                {name}
              </h2>
              <ul>
                {items.map((i) => (
                  <li key={i.id}>
                    <button
                      aria-current={current === i.id ? "page" : undefined}
                      className={current === i.id ? "active" : ""}
                      onClick={() => {
                        navigate(i.id);
                        setOpen(false);
                      }}
                    >
                      {i.label}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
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
            aria-label="Open navigation"
            className="menu"
            onClick={() => setOpen(true)}
          >
            <Menu size={19} />
          </Button>
          <Search allowed={search} />
          <BackupIndicator />
        </header>
        <main>
          {(trail.length > 0 || back) && (
            <div className="wayfinding">
              {back && (
                <Button variant="outline" className="back" onClick={back.go}>
                  <ChevronLeft size={16} aria-hidden />
                  {back.label}
                </Button>
              )}
              <nav aria-label="Breadcrumb" className="crumbs">
                <ol>
                  {trail.map((c, i) => (
                    <li key={i}>
                      {c.go && i < trail.length - 1 ? (
                        <button onClick={c.go}>{c.label}</button>
                      ) : (
                        <span aria-current={i === trail.length - 1 ? "page" : undefined}>
                          {c.label}
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              </nav>
            </div>
          )}
          {children}
        </main>
      </section>
    </div>
  );
}
