import { useId, type ReactNode } from "react";
import type { Location } from "../api/generated";
import { Label } from "./label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./select";
import { useRows, empty, type Region } from "./Operations";
import { cn } from "./utils";

/** Screen title, one line on what the screen is for, and its main actions on the right. */
export function PageHeader({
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
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

// Radix Select has no empty value; "All ..." choices travel as this key.
const ALL = "__all";

/**
 * A filter as a Select with its label above it. `value` "" is the "All ..." choice
 * named by `all`; without `all` a choice is always made.
 */
export function FilterSelect({
  label,
  value,
  onChange,
  items,
  all,
  className,
  name,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  items: [value: string, label: string][];
  all?: string;
  className?: string;
  /** Kept on the trigger as data-filter so tests and people can tell filters apart. */
  name?: string;
}) {
  const id = useId();
  return (
    <div className={cn("grid min-w-0 gap-1.5", className)}>
      <Label htmlFor={id} className="text-sm text-muted-foreground">
        {label}
      </Label>
      <Select
        value={value || (all ? ALL : undefined)}
        onValueChange={(v) => onChange(v === ALL ? "" : v)}
      >
        <SelectTrigger
          id={id}
          data-filter={name}
          className="h-9 w-full min-w-36"
        >
          <SelectValue placeholder={all} />
        </SelectTrigger>
        <SelectContent>
          {all && <SelectItem value={ALL}>{all}</SelectItem>}
          {items.map(([v, text]) => (
            <SelectItem key={v} value={v}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** District, tehsil and village filters, each narrowing the next. */
export function AreaFilter({
  value,
  change,
}: {
  value: Region;
  change: (v: Region) => void;
}) {
  const d = useRows<Location>("/districts", true),
    t = useRows<Location>("/tehsils", true),
    v = useRows<Location>("/villages", true);
  const opt = (x: Location): [string, string] => [x.id, x.name];
  return (
    <>
      {d.error || t.error || v.error}
      <FilterSelect
        label="District"
        name="district"
        value={value.district_id}
        all="All districts"
        items={d.rows.map(opt)}
        onChange={(id) => change({ ...empty, district_id: id })}
      />
      <FilterSelect
        label="Tehsil"
        name="tehsil"
        value={value.tehsil_id}
        all="All tehsils"
        items={t.rows
          .filter((x) => x.district_id === value.district_id)
          .map(opt)}
        onChange={(id) => change({ ...value, tehsil_id: id, village_id: "" })}
      />
      <FilterSelect
        label="Village"
        name="village"
        value={value.village_id}
        all="All villages"
        items={v.rows.filter((x) => x.tehsil_id === value.tehsil_id).map(opt)}
        onChange={(id) => change({ ...value, village_id: id })}
      />
    </>
  );
}
