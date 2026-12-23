import type { ReactNode } from "react";
import { cn } from "../ui/utils";

/** A full-width notice under the header: Review edition, licence and setup reminders. */
export function Strip({
  tone,
  children,
  action,
}: {
  tone: "info" | "warn" | "danger";
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2.5 text-body text-foreground sm:px-8",
        tone === "info" && "border-info-border bg-info-surface",
        tone === "warn" && "border-warn-border bg-warn-surface",
        tone === "danger" && "border-danger-border bg-danger-surface",
      )}
    >
      <p className="min-w-0">{children}</p>
      {action}
    </div>
  );
}
