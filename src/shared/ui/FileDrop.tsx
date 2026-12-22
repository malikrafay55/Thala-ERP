import { useId, useLayoutEffect, useRef, useState } from "react";
import { FileText, Upload } from "lucide-react";
import { request } from "../api/client";
import type { Document as Doc } from "../api/generated";
import { Button } from "./button";
import { cn } from "./utils";

export type Uploaded = Doc & { filename?: string };

/** Same limits the API and the 0.1.6 upload controls used. */
export const MAX_FILES = 10;
export const MAX_BYTES = 16 * 1024 * 1024;

const HIDDEN = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
} as const;

export function sizeText(bytes: number) {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}
function kind(mime: string) {
  return mime === "application/pdf"
    ? "PDF"
    : mime === "image/png"
      ? "PNG"
      : mime === "image/jpeg"
        ? "JPG"
        : (mime.split("/").pop() ?? "").toUpperCase();
}

/**
 * Drag files here or choose them. Each file is uploaded straight away through
 * `POST /media` (staged for this person until the record is saved) and listed with
 * its type, size and a Remove button. After a removal focus moves to the next Remove
 * button, or back to Choose files, so keyboard users keep their place.
 */
export function FileDrop({
  label,
  hint,
  purpose,
  ownerKind,
  accept = "image/jpeg,image/png,application/pdf",
  multiple = true,
  required = false,
  disabled = false,
  value,
  onChange,
  onBusy,
}: {
  label: string;
  hint?: string;
  purpose: string;
  ownerKind: string;
  accept?: string;
  multiple?: boolean;
  required?: boolean;
  disabled?: boolean;
  value: Uploaded[];
  onChange: (files: Uploaded[]) => void;
  onBusy?: (busy: boolean) => void;
}) {
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const focusAfter = useRef<number | null>(null);
  const latest = useRef(value);
  latest.current = value;
  const id = useId();
  const full = !multiple && value.length > 0;

  useLayoutEffect(() => {
    if (focusAfter.current === null) return;
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>(
      "button[data-remove]",
    );
    const target = buttons?.length
      ? buttons[Math.min(focusAfter.current, buttons.length - 1)]
      : undefined;
    (target ?? choose.current)?.focus();
    focusAfter.current = null;
  }, [value]);

  async function add(picked: File[]) {
    setError("");
    if (!picked.length || disabled) return;
    const next = multiple ? picked : picked.slice(0, 1);
    if (latest.current.length + next.length > (multiple ? MAX_FILES : 1))
      return setError(
        multiple ? "Choose up to ten files." : "Remove the file first.",
      );
    if (next.some((f) => f.size > MAX_BYTES))
      return setError("Maximum size is 16 MB per file.");
    setBusy(true);
    onBusy?.(true);
    try {
      for (const file of next) {
        const data = new FormData();
        data.set("owner_kind", ownerKind);
        data.set("purpose", purpose);
        data.set("file", file, file.name);
        const r = await request<Doc>("/media", "POST", data);
        const all = [...latest.current, { ...r.data, filename: file.name }];
        latest.current = all;
        onChange(all);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  }

  return (
    <div className="grid gap-2" data-field>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled && !full) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (!full) void add(Array.from(e.dataTransfer.files));
        }}
        className={cn(
          "relative flex flex-wrap items-center gap-3 rounded-lg border border-dashed px-4 py-3",
          over ? "border-primary bg-accent" : "border-input bg-muted/40",
        )}
      >
        <Upload className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <p
            id={`${id}-label`}
            className="text-body font-medium text-foreground"
          >
            {label}
          </p>
          <p className="text-sm text-muted-foreground">
            {busy
              ? "Uploading…"
              : (hint ??
                "Drag files here, or choose them. JPG, PNG or PDF, up to 16 MB each.")}
          </p>
        </div>
        <Button
          ref={choose}
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || busy || full}
          onClick={() => input.current?.click()}
          aria-describedby={`${id}-label`}
        >
          {multiple ? "Choose files" : "Choose file"}
        </Button>
        <input
          ref={input}
          type="file"
          className="sr-only"
          // Inline so the 0.1.6 field styles inside .legacy cannot widen it.
          style={HIDDEN}
          tabIndex={-1}
          aria-label={label}
          accept={accept}
          multiple={multiple}
          disabled={disabled || full}
          required={required && !value.length}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            void add(files);
          }}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {value.length > 0 && (
        <ul ref={list} className="grid gap-2" aria-label={label}>
          {value.map((f, i) => {
            const name = f.filename ?? f.original_name ?? "File " + (i + 1);
            return (
              <li
                key={f.id}
                className="flex items-center gap-3 rounded-md border px-2.5 py-2"
              >
                <span className="flex h-10 w-8 shrink-0 items-center justify-center rounded-sm border border-image-border bg-muted">
                  <FileText
                    className="size-4 text-muted-foreground"
                    aria-hidden
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{name}</div>
                  <div className="text-caption text-muted-foreground tabular-nums">
                    {kind(f.mime)}, {sizeText(f.bytes)}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-remove
                  aria-label={"Remove " + name}
                  disabled={disabled}
                  className="text-danger hover:text-danger"
                  onClick={() => {
                    focusAfter.current = i;
                    onChange(value.filter((x) => x.id !== f.id));
                  }}
                >
                  Remove
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
