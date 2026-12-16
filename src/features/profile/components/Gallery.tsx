import { useState } from "react";
import { useMedia } from "../../../shared/ui/Attachments";
import { Button } from "../../../shared/ui/button";
import type { Document as Doc } from "../../../shared/api/generated";
export function Gallery({ docs }: { docs: Doc[] }) {
  const [doc, choose] = useState<Doc>();
  const [zoom, scale] = useState(100);
  const file = useMedia(doc?.id);
  return (
    <>
      {!docs.length && <p>No documents linked.</p>}
      {docs.map((d) => (
        <div className="line" key={d.id}>
          <strong>{d.purpose.replace("_", " ")}</strong>
          <span>
            {new Date(d.created_at).toLocaleDateString()} · {d.mime} ·{" "}
            {Math.ceil(d.bytes / 1024)} KB
          </span>
          <Button
            variant="outline"
            onClick={() => {
              scale(100);
              choose(d);
            }}
          >
            View
          </Button>
        </div>
      ))}
      {doc && (
        <dialog
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onCancel={() => choose(undefined)}
          className="m-0 w-screen max-w-none! h-screen max-h-none!"
        >
          <section
            role="dialog"
            aria-label="Attachment"
            className="panel p-4 max-w-full"
          >
            <Button onClick={() => choose(undefined)}>Close</Button>
            <Button disabled={zoom <= 50} onClick={() => scale(zoom - 25)}>
              Zoom out
            </Button>{" "}
            {zoom}%{" "}
            <Button disabled={zoom >= 400} onClick={() => scale(zoom + 25)}>
              Zoom in
            </Button>
            <div className="overflow-auto h-[88vh]">
              {file?.error && <p role="alert">{file.error}</p>}
              {file?.url &&
                (doc.mime === "application/pdf" ? (
                  <iframe
                    title="PDF document"
                    style={{ width: zoom + "%", height: zoom + "%" }}
                    src={file.url}
                  />
                ) : (
                  <img
                    className="max-w-none!"
                    style={{ width: zoom + "%" }}
                    alt={doc.purpose}
                    src={file.url}
                  />
                ))}
            </div>
          </section>
        </dialog>
      )}
    </>
  );
}
