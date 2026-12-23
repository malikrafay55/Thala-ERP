import { useRef, useState, type ReactNode } from "react";
import { request } from "../api/client";
import type { PrintData } from "../api/generated";
import { useEmergency } from "./License";
import { ReportPreview } from "../print/ReportDocument";

/**
 * The A4 print preview for receipts, statements, vouchers, salary slips and payroll sheets.
 * `open(template, id, label, filters)` loads POST /outputs/{template}; `preview` is the node
 * to render; `error` holds a refusal in plain words.
 */
export function usePrintPreview() {
  const emergency = useEmergency();
  const [result, setResult] = useState<{ data: PrintData; label: string }>();
  const [error, setError] = useState("");
  const opener = useRef<Element | null>(null);
  async function open(
    template: string,
    id: string,
    label: string,
    filters?: object,
  ) {
    setError("");
    // A menu item that started the print is gone once the menu closes; remember its trigger.
    opener.current = document.activeElement;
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
  const preview: ReactNode = result && (
    <ReportPreview
      data={result.data}
      label={result.label}
      close={() => setResult(undefined)}
      opener={opener.current}
    />
  );
  return { open, preview, error, available: !emergency };
}
