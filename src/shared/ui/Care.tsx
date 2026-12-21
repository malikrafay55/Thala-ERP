import { FileUploadInput } from "./FileUploadInput";
import { useState, useRef, useEffect, type ReactNode } from "react";
import type { Profile, Document as Doc } from "../api/generated";
import { request } from "../api/client";
import { Button } from "./button";
export type Props = {
  p: Profile;
  add: boolean;
  close: () => void;
  saved: () => Promise<void>;
};
export const today = () =>
  new Date(Date.now() + 18000000).toISOString().slice(0, 10);
export const val = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
export const num = (f: FormData, k: string) =>
  val(f, k) ? Number(val(f, k)) : null;
export function field(
  name: string,
  label: string,
  type = "text",
  optional = false,
  value?: string | number | null,
) {
  return (
    <label>
      {label}
      <input
        name={name}
        type={type}
        dir={type === "text" ? "auto" : undefined}
        autoComplete={type === "password" ? "off" : undefined}
        required={!optional}
        step={type === "number" ? "any" : undefined}
        defaultValue={value ?? ""}
      />
    </label>
  );
}
export function Drawer({
  submitLabel = "Save record",
  title,
  children,
  close,
  save,
  purpose,
}: {
  submitLabel?: string;
  title: string;
  children: ReactNode;
  close: () => void;
  save: (data: FormData, media: string[]) => Promise<void>;
  purpose?:
    | "staff_photo"
    | "bill"
    | "aid_receipt"
    | "slip"
    | "prescription"
    | "lab_report";
}) {
  const dirty = useRef(false);
  function cancel() {
    if (!busy && (!dirty.current || confirm("Discard unsaved changes?")))
      close();
  }
  const [submissionId] = useState(() => crypto.randomUUID());
  const ref = useRef<HTMLDialogElement>(null),
    [busy, set] = useState(false),
    [error, fail] = useState(""),
    [docs, list] = useState<(Doc & { filename?: string })[]>([]);
  useEffect(() => {
    const modal = ref.current;
    const previous = document.activeElement;
    modal?.showModal();
    return () => {
      modal?.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);
  async function run(work: () => Promise<void>) {
    set(true);
    fail("");
    try {
      await work();
    } catch (e) {
      fail((e as Error).message);
    } finally {
      set(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="careDrawer"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <form
        onChange={() => {
          dirty.current = true;
        }}
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          f.set("submission_id", submissionId);
          void run(() => save(f, purpose ? docs.map((d) => d.id) : []));
        }}
      >
        <h2>{title}</h2>
        <fieldset disabled={busy} className="grid gap-4 my-4">
          {children}
          {purpose && (
            <>
              <label>
                {purpose === "lab_report"
                  ? "Report files (required)"
                  : purpose === "slip"
                    ? "Slip or receipt"
                    : purpose === "aid_receipt"
                      ? "Signed receipt (optional)"
                      : purpose === "staff_photo"
                        ? "Staff photo"
                        : purpose === "bill"
                          ? "Bill or receipt"
                          : "Prescription"}
                <FileUploadInput
                  multiple={purpose !== "staff_photo"}
                  disabled={purpose === "staff_photo" && !!docs.length}
                  accept={
                    purpose === "staff_photo"
                      ? "image/jpeg,image/png"
                      : "image/jpeg,image/png,application/pdf"
                  }
                  required={purpose === "lab_report" && !docs.length}
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    void run(async () => {
                      if (files.length + docs.length > 10)
                        throw Error("Choose up to ten files.");
                      for (const file of files) {
                        if (file.size > 16 * 1024 * 1024)
                          throw Error("Maximum size is 16 MB per file.");
                        const data = new FormData();
                        data.set(
                          "owner_kind",
                          {
                            aid_receipt: "aid",
                            bill: "voucher",
                            staff_photo: "staff",
                            slip: "transfusion",
                            lab_report: "report",
                            prescription: "consultation",
                          }[purpose],
                        );
                        data.set("purpose", purpose);
                        data.set("file", file, file.name);
                        const r = await request<Doc>("/media", "POST", data);
                        list((prev) => [
                          ...prev,
                          { ...r.data, filename: file.name },
                        ]);
                      }
                    });
                  }}
                />
              </label>
              {docs.map((d, i) => (
                <div key={d.id}>
                  {d.filename ?? "File " + (i + 1)}: {d.mime},{" "}
                  {Math.ceil(d.bytes / 1024)} KB{" "}
                  <Button
                    type="button"
                    aria-label={"Remove " + (d.filename ?? "File " + (i + 1))}
                    variant="subtleDanger"
                    onClick={(e) => {
                      // Keep keyboard focus in the drawer after the file goes.
                      const form = e.currentTarget.form;
                      list(docs.filter((x) => x.id !== d.id));
                      requestAnimationFrame(() =>
                        form
                          ?.querySelector<HTMLElement>("input[type=file]")
                          ?.focus(),
                      );
                    }}
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </>
          )}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="flex gap-2">
          <Button disabled={busy}>{busy ? "Working…" : submitLabel}</Button>
          <Button
            disabled={busy}
            variant="outline"
            type="button"
            onClick={cancel}
          >
            Cancel
          </Button>
        </div>
      </form>
    </dialog>
  );
}
export function Trend({
  title,
  points,
}: {
  title: string;
  points: [string, number | null][];
}) {
  const data = points
    .filter((d): d is [string, number] => d[1] !== null)
    .sort(([a], [b]) => a.localeCompare(b));
  if (!data.length) return null;
  const values = data.map((x) => x[1]),
    low = Math.min(...values),
    high = Math.max(...values),
    start = Date.parse(data[0][0]),
    span = Date.parse(data[data.length - 1][0]) - start;
  const coords = data.map(([date, n], i) => [
    18 +
      324 *
        (span
          ? (Date.parse(date) - start) / span
          : i / Math.max(1, data.length - 1)),
    high === low ? 48 : 80 - (60 * (n - low)) / (high - low),
  ]);
  return (
    <figure className="max-w-md my-3">
      <figcaption className="font-semibold">{title}</figcaption>
      <svg viewBox="0 0 360 96" role="img" aria-label={title}>
        <path d="M10 84H350" stroke="#cbd5e1" />
        <polyline
          fill="none"
          stroke="#08766c"
          strokeWidth="2"
          points={coords.map((c) => c.join(",")).join(" ")}
        />
        {coords.map(([x, y], i) => (
          <g key={i}>
            <circle cx={x} cy={y} r="3.5" fill="#08766c">
              <title>{data[i].join(", ")}</title>
            </circle>
            {(coords.length <= 5 || i === 0 || i === coords.length - 1) && (
              <text x={x} y={y - 8} textAnchor="middle" fontSize="11">
                {values[i]}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div className="flex justify-between text-xs">
        <span>{data[0][0]}</span>
        {data.length > 1 && data[data.length - 1][0]}
      </div>
    </figure>
  );
}
