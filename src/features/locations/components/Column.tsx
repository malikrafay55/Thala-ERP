import { Plus, ChevronRight, Pencil, Archive, MapPin } from "lucide-react";
import type { Location } from "../types";
import type { Counts } from "../../../shared/api/generated";
export function Column({
  totals,
  heading,
  rows,
  selected,
  select,
  action,
  enabled,
}: {
  heading: string;
  rows: Location[];
  selected?: string;
  select?: (id: string) => void;
  action?: (row?: Location, remove?: boolean) => void;
  enabled: boolean;
  totals: Map<string, Counts>;
}) {
  return (
    <section className="panel column">
      <header>
        <h3>
          {heading} <span className="number">{rows.length}</span>
        </h3>
        {action && (
          <button
            aria-label={"Add " + heading}
            disabled={!enabled}
            onClick={() => action()}
          >
            <Plus size={18} />
          </button>
        )}
      </header>
      {!rows.length && (
        <div className="empty">
          <MapPin />
          <p>{enabled ? "No entries yet" : "Select a parent area"}</p>
        </div>
      )}
      {rows.map((r) => (
        <div
          key={r.id}
          className={"place " + (selected === r.id ? "chosen" : "")}
        >
          <button disabled={!select} onClick={() => select?.(r.id)}>
            <span>
              <span>{r.name}</span>
              <small className="block text-xs font-normal mt-1 text-slate-600">
                {[
                  totals.get(r.id)?.children != null
                    ? totals.get(r.id)?.children + " children"
                    : "",
                  ...Object.entries(totals.get(r.id)?.by_support ?? {})
                    .filter(([, n]) => n)
                    .map(([k, n]) => k.replaceAll("_", " ") + " " + n),
                  totals.get(r.id)?.donors != null
                    ? totals.get(r.id)?.donors + " donors"
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </span>
            {select && <ChevronRight size={16} />}
          </button>
          {action && (
            <>
              <button aria-label={"Rename " + r.name} onClick={() => action(r)}>
                <Pencil size={14} />
              </button>
              <button
                aria-label={"Retire " + r.name}
                onClick={() => action(r, true)}
              >
                <Archive size={14} />
              </button>
            </>
          )}
        </div>
      ))}
    </section>
  );
}
