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
import { toast } from "sonner";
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
      const done = await task();
      tell(done);
      if (done.startsWith("Saved ")) toast.success(done);
    } catch (e) {
      tell((e as Error).message);
    } finally {
      importing.current = null;
      setStoppable(false);
      lock(false);
    }
  }
  return (
    <section className="csv-desk grid gap-3" aria-labelledby="csv-desk-title">
      <header className="page-head">
        <div>
          <h1 id="csv-desk-title">Data import and export</h1>
          <p>
            Download records as a spreadsheet, or fill a template and import it.
          </p>
        </div>
      </header>
      <div className="panel p-4 grid gap-3">
        <fieldset disabled={busy} className="grid gap-3 min-w-0">
          <h3 className="font-semibold">Download</h3>
          <div className="toolbar">
            <label>
              Dataset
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
                    {x.label}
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
                    "Saved " + (await download(s, true, month, exportSignal())),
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
          <p className="muted">
            CSV files are not encrypted, so keep them private. They hold the
            entry fields only; signed files, cancellations, approvals and linked
            postings stay in Thalas.
          </p>
          {write && (
            <>
              <h3 className="font-semibold mt-4">Import</h3>
              <ul className="list-disc grid gap-1 pl-5">
                <li>
                  Save the file as UTF-8 CSV. Format phone numbers, CNICs and
                  registration numbers as text so leading zeros stay.
                </li>
                <li>
                  Replace the example row. Give each new row its own source_ref
                  and keep it the same if you import the file again.
                </li>
                <li>
                  Write dates as YYYY-MM-DD, yes or no as true or false, and
                  money in whole paisa. Separate reference parts with “ / ”.
                </li>
                <li>
                  Import the records others refer to first. Each new patient row
                  creates a household.
                </li>
              </ul>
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
                                <p className="text-warn">{r.warning}</p>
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
      </div>
    </section>
  );
}
