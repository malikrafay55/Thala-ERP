import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Button } from "./button";
import { Skeleton } from "./skeleton";
import { cn } from "./utils";

/** Placeholder rows while a list loads. Screen readers hear "Loading". */
export function LoadingRows({
  rows = 5,
  label = "Loading",
  className,
}: {
  rows?: number;
  label?: string;
  className?: string;
}) {
  return (
    <div role="status" className={cn("grid gap-2", className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" aria-hidden />
      ))}
    </div>
  );
}

/** Nothing to show yet: what this place is for and the one thing to do next. */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-10 text-center",
        className,
      )}
    >
      {Icon && <Icon className="size-6 text-muted-foreground" aria-hidden />}
      <h3 className="text-lead font-semibold text-foreground">{title}</h3>
      {children && (
        <div className="max-w-prose text-body text-muted-foreground">
          {children}
        </div>
      )}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** A load that failed, in plain words, with a way to try again. */
export function ErrorState({
  title = "This could not be loaded",
  message,
  retry,
  className,
}: {
  title?: string;
  message?: string;
  retry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger-border bg-danger-surface px-4 py-3",
        className,
      )}
    >
      <div className="min-w-0">
        <p className="font-semibold text-danger">{title}</p>
        {message && <p className="text-sm text-foreground">{message}</p>}
      </div>
      {retry && (
        <Button variant="outline" size="sm" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}
