import type { ReactNode } from "react";

/** Page title, one plain line under it, and the screen's main buttons on the right. */
export function ScreenHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-display font-semibold tracking-tight text-foreground">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-body text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

/** A notice box: warn (amber) or danger (red), with a bold first sentence. */
export function Notice({
  tone,
  title,
  children,
  action,
}: {
  tone: "warn" | "danger" | "info";
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const box = {
    warn: "border-warn-border bg-warn-surface",
    danger: "border-danger-border bg-danger-surface",
    info: "border-info-border bg-info-surface",
  }[tone];
  return (
    <div
      role="status"
      className={
        "flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3 text-body " +
        box
      }
    >
      <div className="min-w-0">
        <p
          className={
            "font-semibold " +
            (tone === "danger" ? "text-danger" : "text-foreground")
          }
        >
          {title}
        </p>
        {children && <div className="mt-0.5">{children}</div>}
      </div>
      {action}
    </div>
  );
}
