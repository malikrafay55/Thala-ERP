import { useState, useEffect, type ReactNode } from "react";

import { ChevronLeft } from "lucide-react";
import { Button } from "../ui/button";
import { Dialog, DialogPortal, DialogTitle } from "../ui/dialog";
import { Dialog as Primitive } from "radix-ui";
import { formatDate, isoToday } from "../format";

/** CSS string literal for an @page margin box. */
function cssText(value: string) {
  return '"' + value.replace(/[\\"]/g, "\\$&").replace(/[\r\n]+/g, " ") + '"';
}

// Longest footer reference, in characters, that fits the middle of the footer at 8 pt.
const REFERENCE_MAX = 60;

/** The footer reference cut at a word to fit one line: "Salary slip, December 2026, Ali…". */
export function footerReference(reference: string) {
  const text = reference.replace(/\s+/g, " ").trim();
  if (text.length <= REFERENCE_MAX) return text;
  const cut = text.slice(0, REFERENCE_MAX - 1);
  const space = cut.lastIndexOf(" ");
  return (
    (space > REFERENCE_MAX / 2 ? cut.slice(0, space) : cut).replace(
      /[ ,]+$/,
      "",
    ) + "\u2026"
  );
}

/**
 * A4 page rule for the open preview: margins, the print date bottom left, the document
 * reference in the middle and "Page X of Y" bottom right. Chromium 131 and later (WebView2
 * on Windows) draws @page margin boxes; the date and reference are written into the rule
 * because margin boxes cannot read the page's text. The date and page number keep fixed
 * widths on one line, and the reference is cut to one line between them.
 */
export function pageRule(reference: string, printed = isoToday()) {
  const box =
    "font-family: 'Segoe UI', system-ui, sans-serif; font-size: 8pt; color: #4f5d60;" +
    " vertical-align: top; padding-top: 4mm; white-space: nowrap;";
  return (
    "@page { size: A4; margin: 14mm 14mm 16mm 14mm;" +
    " @bottom-left { content: " +
    cssText("Printed " + formatDate(printed)) +
    "; " +
    box +
    " width: 36mm; text-align: left; }" +
    " @bottom-center { content: " +
    cssText(footerReference(reference)) +
    "; " +
    box +
    " text-align: center; }" +
    ' @bottom-right { content: "Page " counter(page) " of " counter(pages); ' +
    box +
    " width: 36mm; text-align: right; } }"
  );
}

/**
 * Full-screen print preview on the page body, announced as a named modal dialog (focus
 * moves to Back and stays inside, Escape closes, focus returns to the opener). While it is
 * open the document title is the saved PDF name Windows offers in "Save as PDF", and the
 * page rule adds the footer to every printed page. Printing shows only the paper.
 */
export function PrintFrame({
  label,
  fileName,
  reference,
  close,
  backLabel = "Back",
  opener,
  tools,
  busy = false,
  children,
}: {
  /** Dialog name, for example "Complete file preview". */
  label: string;
  /** Document title while open: the Save as PDF file name without ".pdf". */
  fileName: string;
  /** Short line in the middle of every page footer (name and number of the record). */
  reference: string;
  close: () => void;
  backLabel?: string;
  opener?: Element | null;
  /** Date range, Donor-safe copy and the like, between Back and Print. */
  tools?: ReactNode;
  busy?: boolean;
  children: ReactNode;
}) {
  const [trigger] = useState(() => opener ?? document.activeElement);
  useEffect(() => {
    const before = document.title;
    document.title = fileName;
    return () => {
      document.title = before;
    };
  }, [fileName]);
  useEffect(() => {
    const style = document.createElement("style");
    style.dataset.printPage = "";
    style.textContent = pageRule(reference);
    document.head.append(style);
    return () => style.remove();
  }, [reference]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPortal>
        <Primitive.Content
          data-print-preview
          className="print-frame"
          aria-label={label}
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            if (trigger instanceof HTMLElement && trigger.isConnected) {
              event.preventDefault();
              trigger.focus({ preventScroll: true });
            }
          }}
        >
          <DialogTitle className="sr-only print:hidden">{label}</DialogTitle>
          <div className="print-toolbar">
            <Button variant="outline" onClick={close}>
              <ChevronLeft aria-hidden="true" />
              {backLabel}
            </Button>
            {tools}
            <span className="print-spacer" />
            <span className="print-hint">
              To keep a file, choose Save as PDF in the printer list.
            </span>
            <Button onClick={() => window.print()} disabled={busy}>
              Print or save as PDF
            </Button>
          </div>
          <div className="print-stage" aria-busy={busy}>
            {children}
          </div>
        </Primitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
