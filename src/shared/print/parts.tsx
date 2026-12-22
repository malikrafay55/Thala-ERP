import type { ReactNode } from "react";
import { useLogo } from "../ui/License";

/**
 * Organisation name and place on separate lines. A licence name written with a separator
 * (a name, a middle dot or dash, then the town) keeps the first part as the name and the rest as the place.
 */
export function splitOrganisation(name: string): [string, string] {
  const m = /^(.*?)\s+[\u00b7\u2022|\u2013\u2014-]\s+(.*)$/u.exec(name.trim());
  return m ? [m[1], m[2]] : [name.trim(), ""];
}

/** Clinic logo, organisation and place on the left; document title and a line under it on the right. */
export function Letterhead({
  organisation,
  title,
  detail,
}: {
  organisation: string;
  title: string;
  detail?: ReactNode;
}) {
  const [name, place] = splitOrganisation(organisation);
  const logo = useLogo();
  return (
    <header className="doc-letterhead">
      {logo && <img className="doc-logo" alt="Organisation logo" src={logo} />}
      <div className="doc-org-block">
        <div className="doc-org">{name}</div>
        {place && <div className="doc-place">{place}</div>}
      </div>
      <div className="doc-heading">
        <h1>{title}</h1>
        {detail && <p>{detail}</p>}
      </div>
    </header>
  );
}

export type Fact = {
  label: string;
  value: ReactNode;
  /** Spans the full width (addresses, long notes). */
  wide?: boolean;
  className?: string;
};
/** Two-column list of labelled values; facts without a value are left out. */
export function Facts({
  items,
  three = false,
}: {
  items: ReadonlyArray<Fact | false | null | undefined>;
  three?: boolean;
}) {
  const shown = items.filter(
    (f): f is Fact =>
      !!f && f.value !== null && f.value !== undefined && f.value !== "",
  );
  if (!shown.length) return null;
  return (
    <dl className={"doc-facts" + (three ? " three" : "")}>
      {shown.map((f) => (
        <div key={f.label} className={f.wide ? "wide" : undefined}>
          <dt>{f.label}</dt>
          <dd className={f.className}>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Section({
  title,
  keep = false,
  children,
}: {
  title: string;
  /** Keep a short section on one page. */
  keep?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={"doc-section" + (keep ? " doc-keep" : "")}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export type Column = {
  label: ReactNode;
  /** Share of the table width, for example "18%". */
  width?: string;
  /** Right-aligned figures. */
  num?: boolean;
  /** Dates and codes that never wrap. */
  nowrap?: boolean;
};
/**
 * Fixed-layout table with explicit column widths. The header repeats on every page, rows
 * stay whole, and a Total row prints once at the end.
 */
export function DocTable({
  columns,
  rows,
  total,
  label,
  compact = false,
  dense = false,
}: {
  columns: ReadonlyArray<Column>;
  rows: ReadonlyArray<ReadonlyArray<ReactNode>>;
  total?: ReadonlyArray<ReactNode>;
  label?: string;
  /** A narrow table (two or three columns) that does not stretch across the page. */
  compact?: boolean;
  /** A wide table printed at a smaller size so every column fits the page. */
  dense?: boolean;
}) {
  const cell = (c: Column | undefined) =>
    c?.num ? "num" : c?.nowrap ? "nowrap" : undefined;
  return (
    <table
      className={
        "doc-table" + (compact ? " compact" : "") + (dense ? " dense" : "")
      }
      aria-label={label}
    >
      <colgroup>
        {columns.map((c, i) => (
          <col key={i} style={c.width ? { width: c.width } : undefined} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {columns.map((c, i) => (
            <th key={i} scope="col" className={cell(c)}>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((v, j) => (
              <td key={j} className={cell(columns[j])}>
                {v}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      {total && (
        <tfoot>
          <tr>
            {total.map((v, j) => (
              <th
                key={j}
                scope={j ? undefined : "row"}
                className={cell(columns[j])}
              >
                {v}
              </th>
            ))}
          </tr>
        </tfoot>
      )}
    </table>
  );
}

/** The solid header bar of the registration slip: logo on a white tile, organisation, title. */
export function SlipBar({
  organisation,
  title,
  detail,
}: {
  organisation: string;
  title: string;
  detail?: ReactNode;
}) {
  const [name, place] = splitOrganisation(organisation);
  const logo = useLogo();
  return (
    <header className="slip-bar">
      {logo && (
        <span className="doc-logo-tile">
          <img className="doc-logo" alt="Organisation logo" src={logo} />
        </span>
      )}
      <div className="doc-org-block">
        <div className="doc-org">{name}</div>
        {place && <div className="doc-place">{place}</div>}
      </div>
      <div>
        <h1>{title}</h1>
        {detail && <p>{detail}</p>}
      </div>
    </header>
  );
}

/** Signature lines at the foot of a signed document. */
export function Signatures({ labels }: { labels: ReadonlyArray<string> }) {
  if (!labels.length) return null;
  return (
    <div className="doc-signatures">
      {labels.map((l) => (
        <div key={l}>{l}</div>
      ))}
    </div>
  );
}

export function Notes({ lines }: { lines: ReadonlyArray<string> }) {
  if (!lines.length) return null;
  return (
    <div className="doc-notes">
      {lines.map((n) => (
        <p key={n}>{n}</p>
      ))}
    </div>
  );
}
