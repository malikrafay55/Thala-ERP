import { labelOf, lifecycles } from "./vocab";

/** Lifecycle status with a colour accent; the text always carries the meaning. */
export function LifecycleBadge({ status }: { status: string }) {
  return (
    <span
      className={
        status === "active"
          ? "font-medium text-primary"
          : "font-medium text-muted-foreground"
      }
    >
      {labelOf(lifecycles, status)}
    </span>
  );
}
export function GroupBadge({ group }: { group: string }) {
  return (
    <span
      className="font-semibold text-danger"
      aria-label={"Blood group " + group}
    >
      {group}
    </span>
  );
}
