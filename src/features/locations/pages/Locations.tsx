import { useState, useEffect } from "react";
import { Column } from "../components/Column";
import type { Counts } from "../../../shared/api/generated";
import { counts, directory, save, retire } from "../api";
import type { Level, Location } from "../types";
import { Button } from "../../../shared/ui/button";
export function Locations({ edit }: { edit: boolean }) {
  const [data, setData] = useState<Location[][]>([[], [], []]),
    [district, setD] = useState(""),
    [tehsil, setT] = useState(""),
    [error, fail] = useState(""),
    [form, open] = useState<{
      level: Level;
      row?: Location;
      remove?: boolean;
    }>(),
    [busy, setBusy] = useState(false);
  const [totals, setTotals] = useState(new Map<string, Counts>());
  const refresh = () =>
    Promise.all([directory(), counts()]).then(([rows, c]) => {
      setData(rows);
      setTotals(new Map(c.data.map((x) => [x.id, x])));
    });
  useEffect(() => {
    refresh().catch((e) => fail(e.message));
  }, []);
  const [ds, ts, vs] = data;
  const d = ds.find((x) => x.id === district) ?? ds[0],
    children = ts.filter((x) => x.district_id === d?.id),
    t = children.find((x) => x.id === tehsil) ?? children[0];
  const action = (level: Level) =>
    edit
      ? (row?: Location, remove?: boolean) => {
          fail("");
          open({ level, row, remove });
        }
      : undefined;
  return (
    <>
      <p className="kicker">BLOOD BANK & ALERTS</p>
      <h1>Location master</h1>
      <p>Manage districts, tehsils and villages used across your records.</p>
      {!form && error && <p role="alert">{error}</p>}
      <div className="columns">
        <Column
          totals={totals}
          heading="Districts"
          rows={ds}
          enabled
          selected={d?.id}
          select={setD}
          action={action("districts")}
        />
        <Column
          totals={totals}
          heading="Tehsils"
          rows={children}
          enabled={!!d}
          selected={t?.id}
          select={setT}
          action={action("tehsils")}
        />
        <Column
          totals={totals}
          heading="Villages"
          rows={vs.filter((x) => x.tehsil_id === t?.id)}
          enabled={!!t}
          action={action("villages")}
        />
      </div>
      {form && (
        <div className="overlay">
          <form
            className="panel dialog"
            role="dialog"
            aria-modal
            onSubmit={async (e) => {
              e.preventDefault();
              const value = String(
                new FormData(e.currentTarget).get("value"),
              ).trim();
              setBusy(true);
              try {
                if (form.remove && form.row)
                  await retire(form.level, form.row, value);
                else {
                  const r = await save(
                    form.level,
                    value,
                    form.level === "tehsils" ? d?.id : t?.id,
                    form.row,
                  );
                  if (form.level === "districts") setD(r.data.id);
                  if (form.level === "tehsils") setT(r.data.id);
                }
                await refresh();
                open(undefined);
                fail("");
              } catch (e) {
                fail((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <h2>
              {form.remove
                ? "Retire " + form.row?.name
                : (form.row ? "Rename " : "Add ") + form.level.slice(0, -1)}
            </h2>
            <label>
              {form.remove ? "Reason" : "Name"}
              <input
                autoFocus
                required
                name="value"
                maxLength={120}
                defaultValue={form.remove ? "" : form.row?.name}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <footer>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  open(undefined);
                  fail("");
                }}
              >
                Cancel
              </Button>
              <Button disabled={busy}>{form.remove ? "Retire" : "Save"}</Button>
            </footer>
          </form>
        </div>
      )}
    </>
  );
}
