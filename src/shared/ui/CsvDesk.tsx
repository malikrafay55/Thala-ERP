import { useState, useRef, useEffect } from "react";
import { can, edit, type Access } from "./Operations";
import {
  datasets,
  decodeCsv,
  download,
  exportPending,
  header,
  preview,
  submit,
  type Preview,
} from "../api/csv";
import { Button } from "./button";
import { today } from "./Care";

export function CsvDesk({ permissions }: { permissions: Access }) {
  const importing = useRef<AbortController | null>(null);
  const exporting = useRef<AbortController | null>(null);
  const [stoppable, setStoppable] = useState(false);
  useEffect(
    () => () => {
      importing.current?.abort();
      exporting.current?.abort();
    },
    [],
  );
  // Closing or reloading the window mid-import would hide which rows were saved.
  useEffect(() => {
    if (!stoppable) return;
    const unload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [stoppable]);
  // Leaving the screen cancels the record and reference lookups of an export.
  function exportSignal() {
    exporting.current?.abort();
    exporting.current = new AbortController();
    return exporting.current.signal;
  }
  const options = datasets.filter((s) => can(permissions, s.module));
  const [files, attach] = useState<File[]>([]);
  const [expanded, expand] = useState(false);
  const [path, choose] = useState(""),
    [rows, show] = useState<Preview[]>([]),
    [busy, lock] = useState(false),
    [notice, tell] = useState(""),
    [month, setMonth] = useState(today().slice(0, 7));
  const s = options.find((x) => x.path === path) ?? options[0];
  if (!s) return null;
  const write = edit(permissions, s.module);
  const errors = rows.filter((r) => r.error).length,
    saved = rows.filter((r) => r.saved).length;
  async function run(task: () => Promise<string>) {
    lock(true);
    tell("");
    try {
      tell(await task());
    } catch (e) {
      tell((e as Error).message);
    } finally {
      importing.current = null;
      setStoppable(false);
      lock(false);
    }
  }
  return (
    <details
      className="csv-desk panel p-3 mb-3"
      onToggle={(e) => {
        if (busy && !e.currentTarget.open) {
          e.currentTarget.open = true;
          return;
        }
        expand(e.currentTarget.open);
        if (!e.currentTarget.open) attach([]);
        if (!e.currentTarget.open && !busy) {
          show([]);
          tell("");
        }
      }}
    >
      <summary className="cursor-pointer font-semibold">
        CSV import and export
      </summary>
      {expanded && (
        <>
          <p>
            Use UTF-8 CSV. Import phones, CNICs and registration numbers as text
            in spreadsheets to preserve leading zeros. Each new patient row
            creates a household.
          </p>
          <fieldset disabled={busy} className="grid gap-3 mt-3 min-w-0">
            <div className="toolbar">
              <label>
                CSV dataset
                <select
                  value={s.path}
                  onChange={(e) => {
                    choose(e.target.value);
                    attach([]);
                    show([]);
                    tell("");
                  }}
                >
                  {options.map((x) => (
                    <option key={x.path} value={x.path}>
                      {x.path.replaceAll("-", " ")}
                    </option>
                  ))}
                </select>
              </label>
              {s.path === "attendance" && (
                <label>
                  Attendance month
                  <input
                    type="month"
                    value={month}
                    onChange={(e) => {
                      setMonth(e.target.value);
                      show([]);
                    }}
                  />
                </label>
              )}
              <Button
                variant="outline"
                onClick={() =>
                  run(
                    async () =>
                      "Saved " +
                      (await download(s, true, month, exportSignal())),
                  )
                }
              >
                Download template
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  run(
                    async () =>
                      "Saved " +
                      (await download(s, false, month, exportSignal())),
                  )
                }
              >
                Download records
              </Button>
            </div>
            <p>
              CSV files are unencrypted. Store them privately. Exports contain
              entry fields only. Signed files, voids, approvals and linked
              postings stay in the application.
            </p>
            {write && (
              <>
                <p>
                  Replace the example row. Use a unique source_ref for each new
                  entry and keep it unchanged on retry. Use YYYY-MM-DD, true or
                  false, integer paisa and text formatting for phone numbers and
                  IDs. Separate reference parts with “ / ”. Import referenced
                  records first.
                </p>
                <p className="muted">
                  Required columns:{" "}
                  {header(s)
                    .filter((_, i) => !i || !s.fields[i - 1].endsWith("?"))
                    .join(", ")}
                </p>
                {s.path === "lab-reports" && (
                  <label>
                    Select original lab files first. Match attachment names
                    exactly, separated by | for multiple files.
                    <input
                      type="file"
                      multiple
                      accept=".pdf,.png,.jpeg,.jpg"
                      onChange={(e) => {
                        attach(Array.from(e.target.files ?? []));
                        show([]);
                      }}
                    />
                  </label>
                )}
                <label>
                  Upload CSV for preview
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      show([]);
                      if (file)
                        void run(async () => {
                          if (file.size > 2_000_000)
                            throw Error("Choose a UTF-8 CSV under 2 MB.");
                          const data = await preview(
                            s,
                            decodeCsv(await file.arrayBuffer()),
                            month,
                            files,
                          );
                          show(data);
                          return (
                            "Preview only. Final service checks run on save. Each successful record is committed separately. Import stops on the first failed write." +
                            (data.some((r) => r.note)
                              ? " Rows saved earlier are skipped."
                              : "")
                          );
                        });
                    }}
                  />
                </label>
                {rows.length > 0 && (
                  <>
                    <strong>
                      {rows.length} records, {errors} errors, {saved} saved
                    </strong>
                    <div className="overflow-auto max-h-72">
                      <table>
                        <thead>
                          <tr>
                            <th>Line</th>
                            <th>Result</th>
                            {header(s).map((x) => (
                              <th key={x}>{x}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((r, i) => (
                            <tr key={i}>
                              <td>{r.line}</td>
                              <td>
                                {r.error ??
                                  (r.saved ? (r.note ?? "Saved") : "Pending")}
                                {!r.saved && r.warning && (
                                  <p className="badge warning">{r.warning}</p>
                                )}
                              </td>
                              {r.cells.map((v, j) => (
                                <td key={j}>{v}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <Button
                      disabled={!!errors || saved === rows.length}
                      onClick={() =>
                        run(async () => {
                          const controller = new AbortController();
                          importing.current = controller;
                          setStoppable(
                            s.path !== "attendance" && rows.length - saved > 1,
                          );
                          const result = await submit(
                            s,
                            rows,
                            month,
                            (n) => tell("Saved " + n + " of " + rows.length),
                            controller.signal,
                          );
                          show(result);
                          return result.some((r) => r.error)
                            ? "Stopped. Correct the failed record and upload the file again. Saved rows are skipped."
                            : result.some((r) => !r.saved)
                              ? "Stopped after the current record. Resume or export unsaved rows."
                              : "Import complete. Reopen the module to see saved records.";
                        })
                      }
                    >
                      Confirm import
                    </Button>
                    {(saved > 0 || errors > 0) && saved < rows.length && (
                      <Button
                        onClick={() =>
                          run(async () => {
                            await exportPending(s, rows);
                            return "Unsaved rows exported. Correct them and reattach any files before importing.";
                          })
                        }
                      >
                        Export unsaved rows
                      </Button>
                    )}
                  </>
                )}
              </>
            )}
          </fieldset>
          {stoppable && (
            <Button
              onClick={() => {
                importing.current?.abort();
                setStoppable(false);
                tell("Stopping after the current record…");
              }}
            >
              Stop after current record
            </Button>
          )}
          <p role="status">{busy ? notice || "Working…" : notice}</p>
        </>
      )}
    </details>
  );
}
