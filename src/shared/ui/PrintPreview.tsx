import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { request } from "../api/client";
import type { PrintData } from "../api/generated";
import { Button } from "./button";
import { Seal, useEmergency } from "./License";
import { Preview, Table } from "./Operations";

/**
 * The A4 print preview for screens that no longer sit inside the 0.1.6 layout. The
 * preview keeps the 0.1.6 paper styles (scoped to .legacy) until the print templates
 * are redone, and sits on the page body so printing shows only the paper.
 *
 * `open(template, id, filters)` loads POST /outputs/{template}; `preview` is the node to
 * render; `error` holds a refusal in plain words.
 */
export function usePrintPreview() {
  const emergency = useEmergency();
  const [result, setResult] = useState<{ data: PrintData; label: string }>();
  const [error, setError] = useState("");
  async function open(
    template: string,
    id: string,
    label: string,
    filters?: object,
  ) {
    setError("");
    try {
      const r = await request<PrintData>("/outputs/" + template, "POST", {
        id,
        filters,
        format: "a4",
      });
      setResult({ data: r.data, label });
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const preview: ReactNode =
    result &&
    createPortal(
      <div className="legacy" data-print-preview>
        <Preview
          label={result.label + " preview"}
          close={() => setResult(undefined)}
        >
          <div className="flex justify-center gap-2 print:hidden">
            <Button onClick={() => setResult(undefined)}>Close preview</Button>
            <Button onClick={() => window.print()}>Print A4</Button>
          </div>
          <article className="paper">
            <header>
              <Seal />
              {result.data.branding}, {result.data.as_of}
            </header>
            {result.data.sections.map((r, i) => (
              <Table key={i} r={r} />
            ))}
            {result.data.notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </article>
        </Preview>
      </div>,
      document.body,
    );
  return { open, preview, error, available: !emergency };
}
