import { Input } from "@/shared/ui/input";
import { useEffect, useState } from "react";
import { all, request } from "../api/client";
import type { Counts, Location } from "../api/generated";
import { Button } from "../ui/button";
import { Combobox, type ComboOption } from "./Combobox";

export type Region = {
  district_id: string;
  tehsil_id: string;
  village_id: string;
};
export const noRegion: Region = {
  district_id: "",
  tehsil_id: "",
  village_id: "",
};

const normal = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
/** "Village (Sub-area)" when a Union Council / Post Office qualifier is set. */
export const villageLabel = (v: Pick<Location, "name" | "sub_area">) =>
  v.sub_area ? `${v.name} (${v.sub_area})` : v.name;

type Places = {
  districts: Location[];
  tehsils: Location[];
  villages: Location[];
};
const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;
function usage(c?: Counts) {
  if (!c) return "";
  const parts = [
    c.children != null ? plural(c.children, "child", "children") : "",
    c.donors != null ? plural(c.donors, "blood donor", "blood donors") : "",
    c.financial_donors
      ? plural(c.financial_donors, "NGO donor", "NGO donors")
      : "",
  ].filter(Boolean);
  return parts.join(", ");
}

/**
 * District → Tehsil → Village picker used by every form that records where someone lives.
 * Reads the latest places each time it mounts, so a village added elsewhere shows up as soon as
 * a form or drawer opens. New villages are added inline without leaving the form.
 */
export function LocationCascader({
  value,
  change,
  required = true,
  defaultDistrict,
  allowCreate = false,
  search = false,
}: {
  value: Region;
  change: (v: Region) => void;
  required?: boolean;
  /** District name to preselect on a new record, e.g. "Kotli". */
  defaultDistrict?: string;
  allowCreate?: boolean;
  /**
   * Open on one Village search over every village ("Khuiratta, Kotli, Kotli") that fills the
   * tehsil and district with it; "Choose by district" switches to the three lists.
   */
  search?: boolean;
}) {
  const [byDistrict, setByDistrict] = useState(!search),
    [places, setPlaces] = useState<Places>(),
    [counts, setCounts] = useState(new Map<string, Counts>()),
    [loadError, setLoadError] = useState(""),
    [error, setError] = useState(""),
    [prompt, setPrompt] = useState<{ name: string; matches: Location[] }>(),
    [qualifier, setQualifier] = useState(""),
    [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([
      all<Location>("/districts"),
      all<Location>("/tehsils"),
      all<Location>("/villages"),
    ])
      .then(([districts, tehsils, villages]) => {
        if (!live) return;
        setPlaces({ districts, tehsils, villages });
        if (value.village_id && !value.tehsil_id) {
          // Editing a record that only stores its village: fill in the parents.
          const v = villages.find((x) => x.id === value.village_id),
            t = tehsils.find((x) => x.id === v?.tehsil_id);
          if (v && t)
            change({
              district_id: t.district_id ?? "",
              tehsil_id: t.id,
              village_id: v.id,
            });
        } else if (!value.district_id && !value.village_id && defaultDistrict) {
          const d = districts.find(
            (x) => normal(x.name) === normal(defaultDistrict),
          );
          if (d) change({ ...noRegion, district_id: d.id });
        }
      })
      .catch((e) => live && setLoadError(e.message));
    request<Counts[]>("/locations/counts")
      .then((r) => live && setCounts(new Map(r.data.map((c) => [c.id, c]))))
      .catch(() => {});
    return () => {
      live = false;
    };
    // Load once per mount: every drawer or form opening reads fresh data.
  }, []);

  if (loadError)
    return <p role="alert">Locations could not be loaded. {loadError}</p>;
  const tehsils = (places?.tehsils ?? []).filter(
      (t) => t.district_id === value.district_id,
    ),
    villages = (places?.villages ?? []).filter(
      (v) => v.tehsil_id === value.tehsil_id,
    ),
    tehsilName =
      tehsils.find((t) => t.id === value.tehsil_id)?.name ?? "this tehsil";

  async function add(name: string, sub_area: string | null) {
    setBusy(true);
    setError("");
    try {
      const r = await request<Location>("/villages", "POST", {
        name,
        tehsil_id: value.tehsil_id,
        district_id: null,
        sub_area,
      });
      setPlaces((p) => p && { ...p, villages: [...p.villages, r.data] });
      change({ ...value, village_id: r.data.id });
      setPrompt(undefined);
      setQualifier("");
    } catch (e) {
      setPrompt((p) => p ?? { name, matches: [] });
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function create(text: string) {
    const name = text.trim().replace(/\s+/g, " ");
    const matches = villages.filter((v) => normal(v.name) === normal(name));
    if (matches.length) {
      setPrompt({ name, matches });
      setQualifier("");
    } else void add(name, null);
  }
  const option = (x: Location): ComboOption => ({ value: x.id, label: x.name });
  const hidden = (
    <>
      <input type="hidden" name="district_id" value={value.district_id} />
      <input type="hidden" name="tehsil_id" value={value.tehsil_id} />
      <input type="hidden" name="village_id" value={value.village_id} />
    </>
  );
  const toggle = (label: string, to: boolean) =>
    search && (
      <Button
        type="button"
        variant="link"
        className="mt-1 h-auto justify-self-start p-0 text-sm font-normal"
        onClick={() => {
          setPrompt(undefined);
          setByDistrict(to);
        }}
      >
        {label}
      </Button>
    );
  if (!byDistrict) {
    const tehsilOf = new Map((places?.tehsils ?? []).map((t) => [t.id, t])),
      districtOf = new Map((places?.districts ?? []).map((d) => [d.id, d]));
    const options = (places?.villages ?? []).flatMap((v) => {
      const t = tehsilOf.get(v.tehsil_id ?? "");
      const d = districtOf.get(t?.district_id ?? "");
      return t && d
        ? [
            {
              value: v.id,
              label: villageLabel(v) + ", " + t.name + ", " + d.name,
              hint: usage(counts.get(v.id)),
              region: {
                district_id: d.id,
                tehsil_id: t.id,
                village_id: v.id,
              },
            },
          ]
        : [];
    });
    return (
      <>
        <div className="grid min-w-0 content-start">
          <Combobox
            label="Village"
            required={required}
            options={options}
            value={value.village_id}
            placeholder={places ? "Type the village name" : "Loading…"}
            empty={
              allowCreate
                ? "No village by that name. Choose by district to add it."
                : "No village by that name."
            }
            change={(id) =>
              change(options.find((o) => o.value === id)?.region ?? noRegion)
            }
          />
          {toggle("Choose by district", true)}
        </div>
        {hidden}
      </>
    );
  }
  return (
    <>
      <Combobox
        label="District"
        required={required}
        options={(places?.districts ?? []).map(option)}
        value={value.district_id}
        placeholder={places ? "Search districts" : "Loading…"}
        change={(id) => {
          setPrompt(undefined);
          change({ ...noRegion, district_id: id });
        }}
      />
      <Combobox
        label="Tehsil"
        required={required}
        disabled={!value.district_id}
        disabledText="Choose a district first"
        options={tehsils.map(option)}
        value={value.tehsil_id}
        placeholder="Search tehsils"
        empty="No tehsils in this district"
        change={(id) => {
          setPrompt(undefined);
          change({ ...value, tehsil_id: id, village_id: "" });
        }}
      />
      <div className="grid min-w-0 content-start">
        <Combobox
          label="Village"
          required={required}
          disabled={!value.tehsil_id}
          disabledText="Choose a tehsil first"
          options={villages.map((v) => ({
            value: v.id,
            label: villageLabel(v),
            hint: usage(counts.get(v.id)),
          }))}
          value={value.village_id}
          placeholder={
            allowCreate ? "Search or add a village" : "Search villages"
          }
          empty={
            allowCreate
              ? "Type a name to add it"
              : "No villages yet. Ask an administrator to add one."
          }
          create={allowCreate ? create : undefined}
          createText={(q, exists) =>
            exists ? `Add another village named "${q}"` : `Add "${q}"`
          }
          change={(id) => {
            setPrompt(undefined);
            change({ ...value, village_id: id });
          }}
        />
        {toggle("Search by village name", false)}
      </div>
      {prompt && (
        <section
          className="grid gap-2.5 rounded-lg border border-warn-border bg-warn-surface p-4 [&_h4]:font-semibold col-span-full"
          aria-live="polite"
        >
          <h4>
            {prompt.matches.length
              ? `"${prompt.name}" already exists in ${tehsilName}`
              : `Add "${prompt.name}"`}
          </h4>
          {prompt.matches.map((m) => (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warn-border bg-card px-3 py-2 [&_span]:grid [&_small]:text-muted-foreground"
              key={m.id}
            >
              <span>
                <strong>{villageLabel(m)}</strong>
                <small>{usage(counts.get(m.id)) || "No records yet"}</small>
              </span>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  change({ ...value, village_id: m.id });
                  setPrompt(undefined);
                }}
              >
                Select existing village
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap items-end gap-2.5 [&_label]:flex-[1_1_240px]">
            <label>
              Union Council / Post Office / Mohalla
              <Input
                value={qualifier}
                maxLength={120}
                placeholder="e.g. UC Nar, PO Sehnsa"
                onChange={(e) => setQualifier(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (qualifier.trim())
                      void add(prompt.name, qualifier.trim());
                  }
                }}
              />
            </label>
            <Button
              type="button"
              disabled={busy || (!!prompt.matches.length && !qualifier.trim())}
              onClick={() => void add(prompt.name, qualifier.trim() || null)}
            >
              {prompt.matches.length ? "Add distinct village" : "Add village"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setPrompt(undefined);
                setError("");
              }}
            >
              Cancel
            </Button>
          </div>
          {error && <p role="alert">{error}</p>}
        </section>
      )}
      {hidden}
    </>
  );
}
