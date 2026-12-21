import { labelOf, lifecycles } from "./vocab";

/** Lifecycle status with a colour accent; the text always carries the meaning. */
export function LifecycleBadge({ status }: { status: string }) {
  return (
    <span className={"status status-" + status}>
      {labelOf(lifecycles, status)}
    </span>
  );
}
export function GroupBadge({ group }: { group: string }) {
  return (
    <span className="group-badge" aria-label={"Blood group " + group}>
      {group}
    </span>
  );
}
