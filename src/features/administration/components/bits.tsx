export { NativeSelect } from "@/shared/ui/native-select";
import type { ReactNode } from "react";

import { Label } from "../../../shared/ui/label";
import { cn } from "../../../shared/ui/utils";

/** Title, one plain sentence on what the screen is for, and its main action. */
export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0 max-w-3xl">
        <h1 className="text-display font-semibold tracking-tight text-foreground">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-body text-muted-foreground">{description}</p>
        )}
      </div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}

/** A plain bordered section with a heading; not a stat card. */
export function Section({
  title,
  description,
  action,
  children,
  className,
  id,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "grid min-w-0 content-start gap-4 rounded-lg border bg-card p-5 text-card-foreground",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={id} className="text-lead font-semibold text-foreground">
            {title}
          </h2>
          {description && (
            <p className="mt-1 text-sm text-muted-foreground">{description}</p>
          )}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A labelled control with an optional hint and error under it. */
export function FieldRow({
  id,
  label,
  hint,
  error,
  children,
  className,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid min-w-0 gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && !error && (
        <p id={id + "-hint"} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={id + "-error"} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function Note({
  tone = "muted",
  children,
  className,
}: {
  tone?: "muted" | "danger" | "warn" | "ok";
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "text-sm",
        tone === "danger" && "text-danger",
        tone === "warn" && "text-warn",
        tone === "ok" && "text-ok",
        tone === "muted" && "text-muted-foreground",
        className,
      )}
    >
      {children}
    </p>
  );
}
