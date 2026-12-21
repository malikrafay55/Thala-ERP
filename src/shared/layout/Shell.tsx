import { useEmergency } from "../ui/License";
import { Menu, LogOut, KeyRound, ChevronLeft } from "lucide-react";
import { Bell } from "lucide-react";
import { request } from "../api/client";
import type { AlertSummary } from "../api/generated";
import { useEffect, useState } from "react";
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
  // The narrow-screen menu takes focus when it opens and gives it back to the
  // menu button when Escape or the shade closes it.
  useEffect(() => {
    if (!open) return;
    const menu = document.querySelector<HTMLElement>(".shell > aside");
    menu?.querySelector<HTMLElement>("nav button")?.focus();
    function key(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setOpen(false);
      document.querySelector<HTMLElement>(".bar .menu")?.focus();
    }
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open]);
  const enabled = groups.some((g) => g.items.some((i) => i.id === "alerts"));
  const [summary, setSummary] = useState<AlertSummary>(),
    [visible, show] = useState(false),
    [dismissed, dismiss] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let sequence = 0;
    const load = () => {
      const n = ++sequence;
      request<AlertSummary>("/alerts/summary")
        .then((r) => {
          if (n === sequence) setSummary(r.data);
        })
        .catch(() => {
          if (n === sequence) setSummary(undefined);
        });
    };
    load();
    const interval = setInterval(load, 60000);
    let pending: number | undefined;
    function changed() {
      window.clearTimeout(pending);
      pending = window.setTimeout(load, 300);
    }
    window.addEventListener("records-changed", changed);
    return () => {
      sequence++;
      clearInterval(interval);
      window.clearTimeout(pending);
      window.removeEventListener("records-changed", changed);
    };
  }, [enabled, current]);
  const badge = summary?.total_count ? (
    <span
      className={"alert-count " + (summary.critical_count ? "critical" : "")}
    >
      {summary.total_count}
    </span>
  ) : null;
  const review = () => {
    show(false);
    navigate("alerts");
  };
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
                      aria-label={i.label}
                      aria-current={current === i.id ? "page" : undefined}
                      className={current === i.id ? "active" : ""}
                      onClick={() => {
                        navigate(i.id);
                        setOpen(false);
                      }}
                    >
                      {i.label}
                      {i.id === "alerts" && badge}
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
          {enabled && (
            <div className="relative">
              <Button
                variant="outline"
                aria-label="Alert preview"
                aria-expanded={visible}
                onClick={() => show(!visible)}
              >
                <Bell size={17} />
                {badge}
              </Button>
              {visible && (
                <div className="panel alert-menu absolute right-0 top-full z-40 w-80 p-4 grid gap-3">
                  <strong>
                    {summary
                      ? summary.total_count + " active alerts"
                      : "Alerts unavailable"}
                  </strong>
                  {summary?.preview.map((x) => (
                    <button
                      key={x.target}
                      className="text-left"
                      onClick={() => {
                        review();
                        window.dispatchEvent(
                          new CustomEvent("alert-target", { detail: x.target }),
                        );
                      }}
                    >
                      <span className={x.severity}>{x.severity}:</span>{" "}
                      {x.title}
                    </button>
                  ))}
                  <Button onClick={review}>Open Alerts Dashboard →</Button>
                </div>
              )}
            </div>
          )}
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
                        <span
                          aria-current={
                            i === trail.length - 1 ? "page" : undefined
                          }
                        >
                          {c.label}
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              </nav>
            </div>
          )}
          {!dismissed &&
            summary &&
            summary.total_count > 0 &&
            (current === "patients" || current === "dashboard") && (
              <div className="notice flex gap-3 items-center flex-wrap">
                <strong>{summary.total_count} active alerts</strong>
                {summary.critical_count} critical, {summary.warning_count} due
                today or low stock, {summary.upcoming_count} upcoming
                <Button onClick={review}>Review Alerts</Button>
                <Button variant="ghost" onClick={() => dismiss(true)}>
                  Dismiss
                </Button>
              </div>
            )}
          {children}
        </main>
      </section>
    </div>
  );
}
