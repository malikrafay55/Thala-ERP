import { Input } from "@/shared/ui/input";
import { Table as EmbeddedTable } from "@/shared/ui/table";
import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ChevronLeft, GitMerge, Pencil, Plus } from "lucide-react";
import type {
  AreaSummary,
  Location,
  MapSummary,
} from "../../../shared/api/generated";
import { request } from "../../../shared/api/client";
import { Button } from "../../../shared/ui/button";
import {
  type Access,
  type Region,
  can,
  edit as canEdit,
} from "../../../shared/ui/Operations";
import type { Screen } from "../../../shared/layout/navigation";
import { useEmergency } from "../../../shared/ui/License";
import { ajkMap, ajkMapAttribution, type MapShape } from "../data/ajkMapData";
import { VillageDialog, MergeDialog } from "../components/VillageDialogs";

type Metric = "children" | "donors" | "ngo" | "demand";
const metrics: {
  key: Metric;
  label: string;
  unit: string;
  read: (a: AreaSummary) => number | null;
}[] = [
  {
    key: "children",
    label: "Children",
    unit: "active children",
    read: (a) => a.active_children,
  },
  {
    key: "donors",
    label: "Blood donors",
    unit: "blood donors",
    read: (a) => a.blood_donors_total,
  },
  {
    key: "ngo",
    label: "NGO donors",
    unit: "NGO donors",
    read: (a) => a.financial_donors_count,
  },
  {
    key: "demand",
    label: "Blood demand",
    unit: "children due in 30 days",
    read: (a) => a.upcoming_blood_demand_30d,
  },
];
/** The map layer each village count belongs to. */
const metricOf: Record<string, Metric> = {
  patients: "children",
  blood_donors: "donors",
  financial_donors: "ngo",
};
// Theme tokens (--map-0 lightest count to --map-5 highest), so the map
// follows dark mode.
const shades = [0, 1, 2, 3, 4, 5].map((i) => "var(--map-" + i + ")");
const normal = (s: string) => s.trim().toLowerCase();
const base = (s: string) => normal(s.replace(/\(.*?\)/g, ""));
function sameName(a: string, b: string) {
  return normal(a) === normal(b) || base(a) === base(b);
}
// A figure this account may not see is left blank.
const fmt = (n: number | null | undefined) =>
  n == null ? "" : n.toLocaleString("en-PK");
const count = (n: number | null | undefined, one: string, many: string) =>
  `${fmt(n)} ${n === 1 ? one : many}`;
/**
 * The layers not chosen, as one muted line, leaving out zero and hidden counts
 * (the chosen layer's count is already at the bar's end).
 */
function others(a: AreaSummary, chosen: Metric) {
  const parts: string[] = [];
  const add = (n: number | null | undefined, one: string, many: string) => {
    if (n) parts.push(count(n, one, many));
  };
  if (chosen !== "children") add(a.active_children, "child", "children");
  if (chosen !== "donors")
    add(a.blood_donors_total, "blood donor", "blood donors");
  if (a.blood_donors_total && a.blood_donors_eligible_today)
    parts.push(fmt(a.blood_donors_eligible_today) + " can give today");
  if (chosen !== "ngo")
    add(a.financial_donors_count, "NGO donor", "NGO donors");
  return parts.join(", ");
}

function scale(values: number[]) {
  const max = Math.max(0, ...values);
  const steps =
    max <= 5
      ? Array.from({ length: max }, (_, i) => i + 1)
      : [1, 2, 3, 4, 5].map((i) => Math.ceil((max * i) / 5));
  const unique = [...new Set(steps)];
  return {
    color(v: number | null) {
      if (!v) return shades[0];
      const i = unique.findIndex((s) => v <= s);
      const idx = i < 0 ? unique.length - 1 : i;
      return shades[
        Math.min(
          shades.length - 1,
          1 +
            Math.round(
              (idx * (shades.length - 2)) / Math.max(1, unique.length - 1),
            ),
        )
      ];
    },
    legend: unique.map((top, i) => ({
      from: i === 0 ? 1 : unique[i - 1] + 1,
      to: top,
    })),
  };
}

/** Hover card for an area, kept inside the map box on every side. */
function Tooltip({
  area,
  x,
  y,
  bounds,
}: {
  area: AreaSummary;
  x: number;
  y: number;
  bounds: { width: number; height: number };
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, place] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth,
      h = el.offsetHeight,
      gap = 8;
    // Prefer below and right of the pointer; flip when it would leave the box.
    let left = x + 14,
      top = y + 14;
    if (left + w > bounds.width - gap) left = x - w - 14;
    if (top + h > bounds.height - gap) top = y - h - 14;
    place({
      left: Math.max(gap, Math.min(left, bounds.width - w - gap)),
      top: Math.max(gap, Math.min(top, bounds.height - h - gap)),
    });
  }, [x, y, bounds.width, bounds.height, area.id]);
  return (
    <div
      ref={ref}
      className="map-tooltip"
      style={{ left: at.left, top: at.top }}
      role="tooltip"
    >
      <strong>{area.name}</strong>
      <dl>
        <div>
          <dt>Children</dt>
          <dd>{fmt(area.active_children)}</dd>
        </div>
        <div>
          <dt>Blood donors</dt>
          <dd>{fmt(area.blood_donors_total)}</dd>
        </div>
        <div>
          <dt>Can give today</dt>
          <dd>{fmt(area.blood_donors_eligible_today)}</dd>
        </div>
        <div>
          <dt>NGO donors</dt>
          <dd>{fmt(area.financial_donors_count)}</dd>
        </div>
        <div>
          <dt>Donations, PKR</dt>
          <dd>{fmt(area.total_donations_pkr)}</dd>
        </div>
      </dl>
    </div>
  );
}

/** Blood bank, AJK area map. Fully offline: shapes ship with the app. */
export function AreaMap({
  p,
  superAdmin,
  open,
}: {
  p: Access;
  superAdmin: boolean;
  /** Opens Patients, Blood donors or Donors filtered to one village. */
  open?: (screen: Screen, village: Region & { name: string }) => void;
}) {
  const emergency = useEmergency(),
    write = canEdit(p, "locations") && !emergency,
    [data, setData] = useState<MapSummary>(),
    [error, setError] = useState(""),
    [metric, setMetric] = useState<Metric>("children"),
    [district, setDistrict] = useState(""),
    [tehsil, setTehsil] = useState(""),
    [hover, setHover] = useState<{
      area: AreaSummary;
      x: number;
      y: number;
      bounds: { width: number; height: number };
    }>(),
    [villageQuery, setVillageQuery] = useState(""),
    [dialog, setDialog] = useState<
      | { kind: "add" }
      | { kind: "rename"; village: Location }
      | { kind: "merge"; source: AreaSummary }
    >(),
    [tick, refresh] = useState(0),
    box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    request<MapSummary>("/locations/map-summary")
      .then((r) => live && setData(r.data))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [tick]);
  const m = metrics.find((x) => x.key === metric)!;
  const available = (k: Metric) =>
    !!data?.districts.some(
      (d) => metrics.find((x) => x.key === k)!.read(d) != null,
    ) ||
    (data?.districts.length === 0 && k === "children");

  const ajk = useMemo(
    () => (data?.districts ?? []).filter((d) => !d.outside_ajk),
    [data],
  );
  const shapeOf = (name: string): MapShape | undefined =>
    ajkMap.districts.find(
      (s) => sameName(s.name, name) || sameName(s.source, name),
    );
  const d = data?.districts.find((x) => x.id === district),
    dShape = d ? shapeOf(d.name) : undefined,
    tehsils = (data?.tehsils ?? []).filter((t) => t.parent_id === district),
    t = data?.tehsils.find((x) => x.id === tehsil),
    villages = (data?.villages ?? []).filter((v) => v.parent_id === tehsil);
  const tShapeOf = (name: string) =>
    dShape
      ? ajkMap.tehsils.find(
          (s) =>
            sameName(s.district, dShape.name) &&
            (sameName(s.name, name) || sameName(s.source, name)),
        )
      : undefined;
  const level = t ? 3 : d ? 2 : 1;
  const list = level === 1 ? ajk : level === 2 ? tehsils : villages;
  const sc = scale(list.map((a) => m.read(a) ?? 0));
  // Light text on the two darkest shades so names stay readable.
  const labelClass = (a?: AreaSummary) =>
    a && shades.indexOf(sc.color(m.read(a))) >= shades.length - 2
      ? "map-label on-dark"
      : "map-label";

  function show(e: React.MouseEvent | React.FocusEvent, area: AreaSummary) {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    // Keyboard focus: beside the focused shape rather than a fixed corner.
    const target = (e.target as Element).getBoundingClientRect();
    const pt =
      "clientX" in e
        ? { x: e.clientX - r.left, y: e.clientY - r.top }
        : {
            x: target.left - r.left + target.width / 2,
            y: target.top - r.top + target.height / 2,
          };
    setHover({ area, ...pt, bounds: { width: r.width, height: r.height } });
  }
  const pad = (b: [number, number, number, number], k = 0.08) => {
    const [x, y, w, h] = b,
      dx = w * k + 4,
      dy = h * k + 4;
    return `${x - dx} ${y - dy} ${w + 2 * dx} ${h + 2 * dy}`;
  };
  const viewBox =
    level === 3 && t && tShapeOf(t.name)
      ? pad(tShapeOf(t.name)!.box, 0.25)
      : level >= 2 && dShape
        ? pad(dShape.box)
        : `0 0 ${ajkMap.width} ${ajkMap.height}`;
  // Labels keep one on-screen size at every zoom level.
  const [, , vw, vh] = viewBox.split(" ").map(Number),
    zoom = Math.max(vw / ajkMap.width, vh / ajkMap.height),
    labelSize = (base: number) => ({
      fontSize: base * zoom,
      strokeWidth: 3 * zoom,
    });
  const ranked = [...list].sort(
    (a, b) =>
      (m.read(b) ?? 0) - (m.read(a) ?? 0) || a.name.localeCompare(b.name),
  );
  const maxValue = Math.max(1, ...list.map((a) => m.read(a) ?? 0));
  const shownVillages = ranked.filter((v) =>
    (v.name + " " + (v.sub_area ?? ""))
      .toLowerCase()
      .includes(villageQuery.toLowerCase()),
  );
  const out = data?.outside_ajk_summary;
  const unmapped = level === 1 ? ajk.filter((x) => !shapeOf(x.name)) : [];

  function select(a: AreaSummary) {
    setHover(undefined);
    if (level === 1) setDistrict(a.id);
    else if (level === 2) {
      setTehsil(a.id);
      setVillageQuery("");
    }
  }
  const focusable = (a: AreaSummary, label: string) => ({
    tabIndex: 0,
    role: "button",
    "aria-label": `${label}: ${fmt(m.read(a))} ${m.unit}. Open`,
    onClick: () => select(a),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        select(a);
      }
    },
    onMouseMove: (e: React.MouseEvent) => show(e, a),
    onMouseLeave: () => setHover(undefined),
    onFocus: (e: React.FocusEvent) => show(e, a),
    onBlur: () => setHover(undefined),
  });

  return (
    <div className="area-map [&_h2]:text-title [&_h2]:font-semibold [&_p]:text-muted-foreground [&_p]:leading-relaxed">
      {d && (
        <button
          type="button"
          className="map-back"
          onClick={() => {
            setTehsil("");
            if (!t) setDistrict("");
          }}
        >
          <ChevronLeft size={16} aria-hidden />
          {t ? "Back to " + d.name : "Back to all districts"}
        </button>
      )}
      <div className="mb-5 [&_h1]:text-display [&_h1]:font-semibold [&_h1]:tracking-tight">
        <div>
          <h1>AJK area map</h1>
          <p>
            Where children, blood donors and NGO donors live. Choose a district,
            then a tehsil, to reach its villages. Works offline.
          </p>
        </div>
      </div>
      <div className="map-controls">
        <div
          className="segmented"
          role="radiogroup"
          aria-label="Shade the map by"
        >
          {metrics.map((x) => (
            <button
              key={x.key}
              role="radio"
              aria-checked={metric === x.key}
              disabled={!!data && !available(x.key)}
              title={
                data && !available(x.key)
                  ? "Your account cannot view this data"
                  : undefined
              }
              className={metric === x.key ? "on" : ""}
              onClick={() => setMetric(x.key)}
            >
              {x.label}
            </button>
          ))}
        </div>
        <nav aria-label="Map level" className="crumbs map-crumbs">
          <ol>
            <li>
              {level > 1 ? (
                <button
                  onClick={() => {
                    setDistrict("");
                    setTehsil("");
                  }}
                >
                  All districts
                </button>
              ) : (
                <span aria-current="page">All districts</span>
              )}
            </li>
            {d && (
              <li>
                {level > 2 ? (
                  <button onClick={() => setTehsil("")}>
                    {d.name} district
                  </button>
                ) : (
                  <span aria-current="page">{d.name} district</span>
                )}
              </li>
            )}
            {t && (
              <li>
                <span aria-current="page">{t.name} tehsil</span>
              </li>
            )}
          </ol>
        </nav>
      </div>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p>Loading map…</p>}
      {data && (
        <div className={"map-layout level-" + level}>
          <div
            className="panel overflow-hidden rounded-xl border bg-card shadow-xs map-canvas"
            ref={box}
          >
            <svg
              viewBox={viewBox}
              role="group"
              aria-label={`Map of ${t?.name ?? d?.name ?? "Azad Jammu and Kashmir"}`}
            >
              {ajkMap.districts.map((s) => {
                const a = ajk.find(
                  (x) => sameName(s.name, x.name) || sameName(s.source, x.name),
                );
                const current =
                  level === 1 || (dShape && s.name === dShape.name);
                if (level === 1)
                  return a ? (
                    <path
                      key={s.name}
                      d={s.d}
                      className="area"
                      style={
                        { "--area-fill": sc.color(m.read(a)) } as CSSProperties
                      }
                      {...focusable(a, s.name)}
                    />
                  ) : (
                    <path key={s.name} d={s.d} className="area idle" />
                  );
                return (
                  <path
                    key={s.name}
                    d={s.d}
                    className={
                      current ? "area district-boundary" : "area faded"
                    }
                  />
                );
              })}
              {level >= 2 &&
                dShape &&
                ajkMap.tehsils
                  .filter((s) => s.district === dShape.name)
                  .map((s) => {
                    const a = tehsils.find(
                      (x) =>
                        sameName(s.name, x.name) || sameName(s.source, x.name),
                    );
                    if (level === 3)
                      return (
                        <path
                          key={s.name}
                          d={s.d}
                          className={
                            a && a.id === tehsil ? "area chosen" : "area faded"
                          }
                        />
                      );
                    return a ? (
                      <path
                        key={s.name}
                        d={s.d}
                        className="area"
                        style={
                          {
                            "--area-fill": sc.color(m.read(a)),
                          } as CSSProperties
                        }
                        {...focusable(a, s.name)}
                      />
                    ) : (
                      <path key={s.name} d={s.d} className="area idle" />
                    );
                  })}
              {level === 1 &&
                ajkMap.districts.map((s) => (
                  <text
                    key={s.name}
                    x={s.centroid[0]}
                    y={s.centroid[1]}
                    className={labelClass(
                      ajk.find(
                        (x) =>
                          sameName(s.name, x.name) ||
                          sameName(s.source, x.name),
                      ),
                    )}
                    style={labelSize(17)}
                  >
                    {s.name.replace(/\s*\(.*\)/, "")}
                  </text>
                ))}
              {level === 2 &&
                dShape &&
                ajkMap.tehsils
                  .filter((s) => s.district === dShape.name)
                  .map((s) => (
                    <text
                      key={s.name}
                      x={s.centroid[0]}
                      y={s.centroid[1]}
                      className={labelClass(
                        tehsils.find(
                          (x) =>
                            sameName(s.name, x.name) ||
                            sameName(s.source, x.name),
                        ),
                      )}
                      style={labelSize(15)}
                    >
                      {s.name.replace(/\s*\(.*\)/, "")}
                    </text>
                  ))}
            </svg>
            {hover && <Tooltip key={hover.area.id} {...hover} />}
            {level < 3 && (
              <div className="legend" aria-label={"Legend: " + m.unit}>
                <span className="legend-title">{m.label}</span>
                <span className="swatch" style={{ background: shades[0] }} />
                <span>0</span>
                {sc.legend.map((l, i) => (
                  <span key={i} className="legend-step">
                    <span
                      className="swatch"
                      style={{ background: sc.color(l.to) }}
                    />
                    {l.from === l.to ? l.from : `${l.from} to ${l.to}`}
                  </span>
                ))}
              </div>
            )}
            {level >= 2 && !dShape && (
              <p className="map-note">
                No boundary for {d?.name} in the bundled map data. Figures below
                are complete.
              </p>
            )}
            {level === 2 &&
              dShape &&
              !tehsils.some((x) => tShapeOf(x.name)) && (
                <p className="map-note">
                  Tehsil boundaries are not available for this district.
                </p>
              )}
            {level === 3 && t && !tShapeOf(t.name) && (
              <p className="map-note">
                No boundary for {t.name} in the bundled map data. Village
                figures are complete.
              </p>
            )}
            <small className="attribution">{ajkMapAttribution}</small>
          </div>

          <aside className="map-side">
            {level < 3 ? (
              <section className="panel overflow-hidden rounded-xl border bg-card shadow-xs">
                <h2>{level === 1 ? "Districts" : `Tehsils of ${d?.name}`}</h2>
                <p className="text-muted-foreground">
                  Ranked by {m.unit}. Select one to open it.
                </p>
                <ol className="bars">
                  {ranked.map((a) => (
                    <li key={a.id}>
                      <button onClick={() => select(a)}>
                        <span className="bar-label">
                          {a.name}
                          {level === 2 && !tShapeOf(a.name) && (
                            <small> (not drawn)</small>
                          )}
                        </span>
                        <span className="bar-track" aria-hidden>
                          <span
                            style={{
                              width: `${(100 * (m.read(a) ?? 0)) / maxValue}%`,
                            }}
                          />
                        </span>
                        <span className="bar-value">{fmt(m.read(a))}</span>
                      </button>
                      {others(a, metric) && (
                        <span className="bar-detail">{others(a, metric)}</span>
                      )}
                    </li>
                  ))}
                </ol>
                {unmapped.length > 0 && (
                  <p className="text-muted-foreground">
                    Not drawn on the map:{" "}
                    {unmapped.map((x) => x.name).join(", ")}.
                  </p>
                )}
              </section>
            ) : (
              <section className="panel overflow-hidden rounded-xl border bg-card shadow-xs village-directory">
                <header>
                  <h2>Villages in {t?.name}</h2>
                  {write && (
                    <Button
                      variant="outline"
                      onClick={() => setDialog({ kind: "add" })}
                    >
                      <Plus size={15} aria-hidden />
                      Add village
                    </Button>
                  )}
                </header>
                <label>
                  Search villages
                  <Input
                    type="search"
                    value={villageQuery}
                    onChange={(e) => setVillageQuery(e.target.value)}
                    placeholder="Village or Union Council"
                  />
                </label>
                {!shownVillages.length && (
                  <p className="text-muted-foreground">
                    {villages.length
                      ? "No villages match."
                      : "No villages recorded in this tehsil yet."}
                  </p>
                )}
                <ol className="villages">
                  {shownVillages.map((v, i) => (
                    <li key={v.id}>
                      <span className="rank">{i + 1}</span>
                      <div className="village-name">
                        <strong>{v.name}</strong>
                        {v.sub_area && (
                          <span className="sub-area">{v.sub_area}</span>
                        )}
                      </div>
                      <dl className="village-counts">
                        {(
                          [
                            [
                              "Children",
                              v.active_children,
                              "patients",
                              "profile",
                              "child",
                              "children",
                            ],
                            [
                              "Blood donors",
                              v.blood_donors_total,
                              "blood_donors",
                              "blood_donors",
                              "blood donor",
                              "blood donors",
                            ],
                            [
                              "NGO donors",
                              v.financial_donors_count,
                              "financial_donors",
                              "donations",
                              "NGO donor",
                              "NGO donors",
                            ],
                          ] as const
                        ).map(([label, n, screen, module, one, many]) => (
                          <div
                            key={label}
                            className={
                              !n || metricOf[screen] !== metric
                                ? "muted"
                                : undefined
                            }
                          >
                            <dt>{label}</dt>
                            <dd>
                              {open && n != null && can(p, module) && t && d ? (
                                <button
                                  type="button"
                                  className="count-link"
                                  aria-label={`Show ${count(n, one, many)} from ${v.name}`}
                                  onClick={() =>
                                    open(screen, {
                                      district_id: d.id,
                                      tehsil_id: t.id,
                                      village_id: v.id,
                                      name: v.name,
                                    })
                                  }
                                >
                                  {fmt(n)}
                                </button>
                              ) : (
                                fmt(n)
                              )}
                            </dd>
                          </div>
                        ))}
                      </dl>
                      <div className="village-actions">
                        {write && (
                          <Button
                            variant="ghost"
                            aria-label={"Rename " + v.name}
                            onClick={async () => {
                              const r = await request<Location>(
                                "/villages/" + v.id,
                              );
                              setDialog({ kind: "rename", village: r.data });
                            }}
                          >
                            <Pencil size={14} aria-hidden />
                            Rename
                          </Button>
                        )}
                        {superAdmin && !emergency && villages.length > 1 && (
                          <Button
                            variant="ghost"
                            aria-label={"Merge duplicate village " + v.name}
                            onClick={() =>
                              setDialog({ kind: "merge", source: v })
                            }
                          >
                            <GitMerge size={14} aria-hidden />
                            Merge duplicate
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            )}
            {out && (
              <section className="panel overflow-hidden rounded-xl border bg-card shadow-xs outside">
                <h2>Outside AJK and overseas</h2>
                <dl className="my-3 grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-3 [&_dt]:text-caption [&_dt]:text-muted-foreground [&_dd]:font-semibold">
                  <div>
                    <dt>Children</dt>
                    <dd>{fmt(out.active_children)}</dd>
                  </div>
                  <div>
                    <dt>Blood donors</dt>
                    <dd>{fmt(out.blood_donors_total)}</dd>
                  </div>
                  <div>
                    <dt>NGO donors</dt>
                    <dd>{fmt(out.financial_donors_count)}</dd>
                  </div>
                  <div>
                    <dt>Donations, PKR</dt>
                    <dd>{fmt(out.total_donations_pkr)}</dd>
                  </div>
                </dl>
                {!!out.by_country?.length && (
                  <EmbeddedTable
                    embedded
                    className="text-left [&_td]:border-t [&_td]:p-2 [&_th]:p-2"
                  >
                    <thead>
                      <tr>
                        <th scope="col">Country</th>
                        <th scope="col">Donors</th>
                        <th scope="col">PKR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {out.by_country.map((c) => (
                        <tr key={c.country}>
                          <td>{c.country}</td>
                          <td>{fmt(c.financial_donors)}</td>
                          <td>{fmt(c.total_donations_pkr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </EmbeddedTable>
                )}
              </section>
            )}
          </aside>
        </div>
      )}
      {dialog?.kind === "add" && t && (
        <VillageDialog
          tehsil={t}
          existing={villages}
          close={() => setDialog(undefined)}
          saved={() => {
            setDialog(undefined);
            refresh((n) => n + 1);
          }}
        />
      )}
      {dialog?.kind === "rename" && t && (
        <VillageDialog
          tehsil={t}
          village={dialog.village}
          existing={villages}
          close={() => setDialog(undefined)}
          saved={() => {
            setDialog(undefined);
            refresh((n) => n + 1);
          }}
        />
      )}
      {dialog?.kind === "merge" && t && (
        <MergeDialog
          source={dialog.source}
          options={villages.filter((v) => v.id !== dialog.source.id)}
          close={() => setDialog(undefined)}
          saved={() => {
            setDialog(undefined);
            refresh((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
