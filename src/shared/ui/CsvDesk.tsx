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
import { Input } from "./input";
import { Label } from "./label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./table";
import { cn } from "./utils";
import { NativeSelect } from "./native-select";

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
  const fileClass =
    "h-10 cursor-pointer py-1.5 file:mr-3 file:h-7 file:rounded-md file:border file:border-input file:bg-card file:px-3";
  return (
    <div
      className="csv-desk mx-auto grid max-w-5xl gap-6"
      aria-labelledby="csv-desk-title"
      role="region"
    >
      <div className="min-w-0">
        <h1
          id="csv-desk-title"
          className="text-display font-semibold tracking-tight text-foreground"
        >
          Data import and export
        </h1>
        <p className="mt-1 text-body text-muted-foreground">
          Download records as a spreadsheet, or fill a template and import it.
        </p>
      </div>
      <fieldset disabled={busy} className="grid min-w-0 gap-6">
        <section className="grid gap-3" aria-labelledby="csv-download">
          <h2
            id="csv-download"
            className="border-b pb-2 text-lead font-semibold text-foreground"
          >
            Download
          </h2>
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="csv-dataset" className="text-muted-foreground">
                Dataset
              </Label>
              <NativeSelect
                id="csv-dataset"
                className="w-64 max-sm:w-full"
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
              </NativeSelect>
            </div>
            {s.path === "attendance" && (
              <div className="grid gap-1.5">
                <Label htmlFor="csv-month" className="text-muted-foreground">
                  Attendance month
                </Label>
                <Input
                  id="csv-month"
                  type="month"
                  className="w-48"
                  value={month}
                  onChange={(e) => {
                    setMonth(e.target.value);
                    show([]);
                  }}
                />
              </div>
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
          <p className="max-w-3xl text-sm text-muted-foreground">
            CSV files are not encrypted, so keep them private. They hold the
            entry fields only; signed files, cancellations, approvals and linked
            postings stay in Thalas.
          </p>
        </section>
        {write && (
          <section className="grid gap-3" aria-labelledby="csv-import">
            <h2
              id="csv-import"
              className="border-b pb-2 text-lead font-semibold text-foreground"
            >
              Import
            </h2>
            <ul className="grid max-w-3xl list-disc gap-1 pl-5 text-body">
              <li>
                In Excel choose Save As, then CSV UTF-8. Format phone numbers,
                CNICs and registration numbers as text so leading zeros stay.
              </li>
              <li>
                Replace the example row. The first column is the record number:
                give each new row its own, and keep it unchanged if you import
                the file again.
              </li>
              <li>
                Write dates as 2026-12-28, yes or no as true or false, and
                amounts in rupees, such as 2500 or 2500.50. Separate reference
                parts with “ / ”.
              </li>
              <li>
                Import the records others refer to first. Each new patient row
                creates a household.
              </li>
            </ul>
            <p className="max-w-3xl text-sm break-words text-muted-foreground">
              Columns that must be filled in:{" "}
              {header(s)
                .filter((_, i) => !i || !s.fields[i - 1].endsWith("?"))
                .join(", ")}
            </p>
            <div className="grid max-w-xl gap-4">
              {s.path === "lab-reports" && (
                <div className="grid gap-1.5">
                  <Label htmlFor="csv-lab-files">
                    Original lab files, chosen first
                  </Label>
                  <Input
                    id="csv-lab-files"
                    type="file"
                    multiple
                    accept=".pdf,.png,.jpeg,.jpg"
                    className={fileClass}
                    aria-describedby="csv-lab-files-hint"
                    onChange={(e) => {
                      attach(Array.from(e.target.files ?? []));
                      show([]);
                    }}
                  />
                  <p
                    id="csv-lab-files-hint"
                    className="text-sm text-muted-foreground"
                  >
                    Match attachment names exactly, separated by | for multiple
                    files.
                  </p>
                </div>
              )}
              <div className="grid gap-1.5">
                <Label htmlFor="csv-file">Upload CSV for preview</Label>
                <Input
                  id="csv-file"
                  type="file"
                  accept=".csv,text/csv"
                  className={fileClass}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    show([]);
                    if (file)
                      void run(async () => {
                        if (file.size > 2_000_000)
                          throw Error(
                            "Choose a CSV file under 2 MB, saved as CSV UTF-8.",
                          );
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
              </div>
            </div>
            {rows.length > 0 && (
              <div className="grid gap-3">
                <p className="text-body">
                  <span className="font-semibold">
                    {rows.length} records, {errors} errors, {saved} saved
                  </span>
                </p>
                <div className="max-h-80 overflow-auto rounded-lg border bg-card">
                  <Table aria-label="Rows in the file">
                    <TableHeader className="sticky top-0 bg-muted">
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="h-10 px-3 text-muted-foreground">
                          Line
                        </TableHead>
                        <TableHead className="h-10 px-3 text-muted-foreground">
                          Result
                        </TableHead>
                        {header(s).map((x) => (
                          <TableHead
                            key={x}
                            className="h-10 px-3 text-muted-foreground"
                          >
                            {x}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((r, i) => (
                        <TableRow key={i} className="hover:bg-transparent">
                          <TableCell className="px-3 py-2 tabular-nums">
                            {r.line}
                          </TableCell>
                          <TableCell
                            className={cn(
                              "max-w-80 px-3 py-2 whitespace-normal",
                              r.error && "font-medium text-danger",
                              r.saved && "text-ok",
                            )}
                          >
                            {r.error ??
                              (r.saved ? (r.note ?? "Saved") : "Pending")}
                            {!r.saved && r.warning && (
                              <p className="font-normal text-warn">
                                {r.warning}
                              </p>
                            )}
                          </TableCell>
                          {r.cells.map((v, j) => (
                            <TableCell
                              key={j}
                              className="max-w-64 px-3 py-2 break-words whitespace-pre-wrap"
                            >
                              {v}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex flex-wrap gap-2">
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
                      variant="outline"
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
                </div>
              </div>
            )}
          </section>
        )}
      </fieldset>
      {stoppable && (
        <div>
          <Button
            variant="outline"
            onClick={() => {
              importing.current?.abort();
              setStoppable(false);
              tell("Stopping after the current record");
            }}
          >
            Stop after current record
          </Button>
        </div>
      )}
      <p
        role="status"
        className={cn(
          "min-h-6 text-body",
          /^(Saved|Import complete|Unsaved rows exported)/.test(notice)
            ? "text-ok"
            : /^Stopped|not saved|Choose a CSV|Invalid/.test(notice)
              ? "text-danger"
              : "text-muted-foreground",
        )}
      >
        {busy ? notice || "Working" : notice}
      </p>
    </div>
  );
}

/** The desk in read-only emergency mode: nothing can be imported or exported. */
export function CsvDeskOff() {
  return (
    <div className="mx-auto grid max-w-5xl gap-6">
      <div className="min-w-0">
        <h1 className="text-display font-semibold tracking-tight text-foreground">
          Data import and export
        </h1>
        <p className="mt-1 text-body text-muted-foreground">
          Import and export are off in read-only mode. Records stay readable on
          their own screens.
        </p>
      </div>
    </div>
  );
}
