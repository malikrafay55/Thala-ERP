import { reportCell } from "../format/reportCell";
import type { PrintData, Report } from "../api/generated";
import { formatDate, printTitle } from "../format";
import { decimalPkr } from "../api/money";
import { PrintFrame } from "./PrintFrame";
import {
  DocTable,
  Facts,
  Letterhead,
  Notes,
  Signatures,
  type Column,
} from "./parts";

const NUMBER = /^-?[\d,]+(\.\d+)?$/;
// Totals print in this order; any others follow.
const TOTAL_ORDER = [
  "Total donations",
  "Income",
  "Expense",
  "Net",
  "In kind",
  "Net pay",
];

// Printable width of an A4 table in body ems (182 mm at 9.5 pt, less a safety margin).
const ROOM = 52;
// Cell padding left and right, in ems.
const PAD = 0.7;
const BODY_PT = 9.5;
const DENSE_PT = 8;

/**
 * Rough printed width of text in ems of the body font. Measured against the wider of Segoe UI
 * (Windows) and DejaVu Sans (the fallback), so an estimate never comes out short.
 */
export function ems(text: string) {
  let w = 0;
  for (const ch of text) {
    if (ch >= "0" && ch <= "9") w += 0.64;
    else if (ch === " ") w += 0.32;
    else if (".,:;'|!()[]ilIjft-".includes(ch)) w += 0.4;
    else if ("mwMW".includes(ch)) w += 0.98;
    else if (ch >= "A" && ch <= "Z") w += 0.74;
    else w += 0.62;
  }
  return w;
}

/**
 * Column widths for a report table: figures, dates and codes get the room they need so they
 * never clip, and the remaining width goes to the columns of words, which wrap. A table too wide
 * for the page at the body size prints at a smaller size (`dense`).
 */
export function tableLayout(
  r: Report,
  room = ROOM,
): { columns: Column[]; dense: boolean } {
  const sized = r.columns.map((label, i) => {
    const cells = r.rows.map((row) => (row[i] ?? "").trim()).filter(Boolean);
    const num = cells.length > 0 && cells.every((v) => NUMBER.test(v));
    // Headers are smaller and semibold, and wrap only between words.
    const header =
      Math.max(0, ...label.split(" ").map(ems)) * (8 / BODY_PT) * 1.05;
    // The whole header on one line, when the page has room for it.
    const headerLine = ems(label) * (8 / BODY_PT) * 1.05 + PAD;
    const full = Math.max(0, ...cells.map(ems));
    if (num) {
      // Totals print in semibold.
      const need = Math.max(full * 1.06, header) + PAD;
      return {
        label,
        num,
        nowrap: false,
        need,
        want: Math.max(need, headerLine),
      };
    }
    const word = Math.max(
      0,
      ...cells.flatMap((v) => v.split(/\s+/)).map((w) => ems(w) * 1.06),
    );
    const nowrap = full > 0 && full <= 9;
    const need =
      Math.max(nowrap ? full * 1.06 : Math.min(word, 14), header, 2) + PAD;
    const want = Math.max(Math.min(full, 24) + PAD, need, headerLine);
    return { label, num, nowrap, need, want };
  });
  const total = (k: "need" | "want") => sized.reduce((t, c) => t + c[k], 0);
  const dense = total("need") > room;
  const space = dense ? (room * BODY_PT) / DENSE_PT : room;
  const slack = total("want") - total("need");
  const extra = Math.max(space - total("need"), 0);
  const widths = sized.map((c) =>
    total("want") <= space
      ? c.want
      : c.need + (slack > 0 ? (extra * (c.want - c.need)) / slack : 0),
  );
  const sum = widths.reduce((t, w) => t + w, 0) || 1;
  return {
    dense,
    columns: sized.map((c, i) => ({
      label: c.label,
      num: c.num,
      nowrap: c.nowrap,
      width: ((widths[i] / sum) * 100).toFixed(2) + "%",
    })),
  };
}

function forPrint(report: Report): Report {
  return {
    ...report,
    rows: report.rows.map((row) =>
      row.map((value, i) => reportCell(report.columns[i], value)),
    ),
  };
}

/** Column widths of a report table at full page width. */
export function columnsFor(r: Report): Column[] {
  return tableLayout(forPrint(r)).columns;
}

function sameTopic(a: string, b: string) {
  const head = (t: string) => t.split(",")[0].trim().toLowerCase();
  return !!a && !!b && (head(a) === head(b) || head(b).startsWith(head(a)));
}

/** One dashboard report or money table; a last row named Total prints once as the footer. */
function ReportTable({ r, showTitle }: { r: Report; showTitle: boolean }) {
  const compact = r.columns.length <= 3;
  const { columns, dense } = tableLayout(r, compact ? ROOM * 0.62 : ROOM);
  const last = r.rows[r.rows.length - 1];
  const total = last?.[0]?.startsWith("Total") ? last : undefined;
  const body = total ? r.rows.slice(0, -1) : r.rows;
  const totals = Object.entries(r.totals_paisa).sort(
    ([a], [b]) =>
      ((TOTAL_ORDER.indexOf(a) + 99) % 99) -
      ((TOTAL_ORDER.indexOf(b) + 99) % 99),
  );
  return (
    <section className="doc-section">
      {showTitle && <h2>{r.title}</h2>}
      {r.rows.length ? (
        <DocTable
          label={r.title}
          columns={columns}
          rows={body}
          total={total}
          compact={compact}
          dense={dense}
        />
      ) : (
        <p className="doc-empty">Nothing recorded for this period.</p>
      )}
      {totals.length > 0 && (
        <div className="doc-totals">
          {totals.map(([k, v]) => (
            <p key={k}>
              {/* Same two decimals as the table figures above. */}
              <strong>{k}:</strong> PKR {decimalPkr(v ?? 0, true)}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}

/** A printed document read from POST /outputs/{template}: receipts, slips, sheets and reports. */
export function ReportDocument({ data }: { data: PrintData }) {
  const title = data.title || data.sections[0]?.title || "Report";
  return (
    <article className="paper doc">
      <Letterhead
        organisation={data.branding}
        title={title}
        detail={formatDate(data.as_of)}
      />
      <Facts
        items={data.facts.map((f) => ({ label: f.label, value: f.value }))}
      />
      {data.sections.map((r, i) => (
        <ReportTable
          key={i}
          r={forPrint(r)}
          showTitle={
            !data.title ||
            (!sameTopic(data.title, r.title) &&
              (data.sections.length > 1 || data.facts.length > 0))
          }
        />
      ))}
      <Notes lines={data.notes} />
      <Signatures labels={data.signatures} />
    </article>
  );
}

export function ReportPreview({
  data,
  label,
  close,
  opener,
}: {
  data: PrintData;
  label: string;
  close: () => void;
  opener?: Element | null;
}) {
  const title = data.title || data.sections[0]?.title || label;
  // The footer names the document and its first fact up to the first comma
  // ("Weekly blood requirement, 23 Dec 2026 to 30 Dec 2026").
  const first = (data.facts[0]?.value ?? "").split(",")[0].trim();
  return (
    <PrintFrame
      label={label + " preview"}
      fileName={printTitle(
        "",
        undefined,
        data.file_parts.length ? data.file_parts : [title, data.as_of],
      )}
      reference={first && !title.includes(first) ? title + ", " + first : title}
      close={close}
      opener={opener}
    >
      <ReportDocument data={data} />
    </PrintFrame>
  );
}
