import { useState } from "react";
import { Button } from "./button";
import { ImageViewer, type ViewerItem } from "./ImageViewer";
import { formatDate, joinParts } from "../format";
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
function kind(mime: string) {
  return (mime.split("/").pop() ?? "").toUpperCase().replace("JPEG", "JPG");
}
function context(p: Profile | undefined, id: string) {
  const lab = p?.reports?.find((r) => r.media_ids.includes(id));
  if (lab)
    return [
      p?.categories.find((c) => c.id === lab.test_type_id)?.name,
      lab.test_date,
    ].join(", ");
  const visit = p?.consultations?.find((r) => r.media_ids.includes(id));
  if (visit)
    return visit.doctor + ", " + (visit.completed_on ?? visit.scheduled_on);
  const aid = p?.assistance?.find((r) => r.media_ids.includes(id));
  if (aid) return "Aid, " + aid.paid_on;
  const tx = p?.transfusions?.find((r) => r.media_ids.includes(id));
  return tx ? "Transfusion, " + (tx.performed_on ?? tx.due_on) : "";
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
  const [index, choose] = useState<number>();
  const items: ViewerItem[] = docs.map((d) => ({
    id: d.id,
    mime: d.mime,
    title: d.original_name || documentLabel(d),
    detail: joinParts([
      documentLabel(d),
      context(profile, d.id),
      formatDate(d.created_at),
      kind(d.mime) + ", " + Math.ceil(d.bytes / 1024) + " KB",
    ]),
  }));
  return (
    <>
      {!docs.length && <p>No documents linked.</p>}
      {docs.map((d, i) => (
        <div className="flex flex-wrap items-center gap-2.5" key={d.id}>
          <strong>{d.original_name || documentLabel(d)}</strong>
          <span className="text-sm font-medium">{documentLabel(d)}</span>
          <span>{context(profile, d.id)}</span>
          <span>
            {formatDate(d.created_at)},{" "}
            <span className="text-sm text-muted-foreground">
              {kind(d.mime)}
            </span>
            , {Math.ceil(d.bytes / 1024)} KB
          </span>
          <Button variant="outline" onClick={() => choose(i)}>
            {action}
          </Button>
        </div>
      ))}
      <ImageViewer
        items={items}
        index={index ?? 0}
        onIndexChange={choose}
        open={index !== undefined}
        onOpenChange={(o) => !o && choose(undefined)}
      />
    </>
  );
}
