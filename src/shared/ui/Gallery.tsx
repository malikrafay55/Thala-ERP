import { useState } from "react";
import { useMedia } from "./Attachments";
import { Button } from "./button";
import type { Profile, Document as Doc } from "../api/generated";
export function documentLabel(d: Doc) {
  const labels: Record<string, string> = {
    lab_report: "Lab Report",
    b_form: "B-Form",
    bform: "B-Form",
    aid_receipt: "Aid Receipt",
    slip: "Transfusion Slip",
  };
  return (
    labels[d.purpose] ??
    d.purpose.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase())
  );
}
function context(p: Profile | undefined, id: string) {
  const lab = p?.reports?.find((r) => r.media_ids.includes(id));
  if (lab)
    return [
      p?.categories.find((c) => c.id === lab.test_type_id)?.name,
      lab.test_date,
    ].join(" · ");
  const visit = p?.consultations?.find((r) => r.media_ids.includes(id));
  if (visit)
    return visit.doctor + " · " + (visit.completed_on ?? visit.scheduled_on);
  const aid = p?.assistance?.find((r) => r.media_ids.includes(id));
  if (aid) return "Aid · " + aid.paid_on;
  const tx = p?.transfusions?.find((r) => r.media_ids.includes(id));
  return tx ? "Transfusion · " + (tx.performed_on ?? tx.due_on) : "";
}
export function Gallery({
  docs,
  profile,
  action = "View",
}: {
  docs: Doc[];
  profile?: Profile;
  action?: string;
}) {
  const [doc, choose] = useState<Doc>();
  const [zoom, scale] = useState(100);
  const file = useMedia(doc?.id);
  return (
    <>
      {!docs.length && <p>No documents linked.</p>}
      {docs.map((d) => (
        <div className="line" key={d.id}>
          <strong>{d.original_name || documentLabel(d)}</strong>
          <span className="badge">{documentLabel(d)}</span>
          <span>{context(profile, d.id)}</span>
          <span>
            {new Date(d.created_at).toLocaleDateString()},{" "}
            <span className="reg">
              {d.mime.split("/").pop()?.toUpperCase().replace("JPEG", "JPG")}
            </span>
            , {Math.ceil(d.bytes / 1024)} KB
          </span>
          <Button
            variant="outline"
            onClick={() => {
              scale(100);
              choose(d);
            }}
          >
            {action}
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
            <div className="flex items-center gap-3 mb-3">
              <Button onClick={() => choose(undefined)}>Close</Button>
              {doc.mime !== "application/pdf" && (
                <>
                  <Button
                    disabled={zoom <= 50}
                    onClick={() => scale(zoom - 25)}
                  >
                    Zoom out
                  </Button>{" "}
                  {zoom}%{" "}
                  <Button
                    disabled={zoom >= 400}
                    onClick={() => scale(zoom + 25)}
                  >
                    Zoom in
                  </Button>
                </>
              )}
            </div>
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
