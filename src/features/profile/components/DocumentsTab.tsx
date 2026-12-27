import { useMemo, useState } from "react";
import { FileText } from "lucide-react";
import { toast } from "@/shared/ui/toast";
import type { Profile, Document as Doc } from "../../../shared/api/generated";
import { request } from "../../../shared/api/client";
import { Button } from "../../../shared/ui/button";
import { Label } from "../../../shared/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../../shared/ui/select";
import { Tabs, TabsList, TabsTrigger } from "../../../shared/ui/tabs";
import { FileDrop, sizeText, type Uploaded } from "../../../shared/ui/FileDrop";
import { ImageViewer, type ViewerItem } from "../../../shared/ui/ImageViewer";
import { useMedia } from "../../../shared/ui/Attachments";
import { formatDate, joinParts, plural } from "../../../shared/format";

/** What a stored file is, in plain words. */
export const PURPOSE: Record<string, string> = {
  photo: "Child photo",
  lab_report: "Lab report",
  b_form: "B-Form or CRC scan",
  bform: "B-Form or CRC scan",
  identity: "Identity document",
  referral: "Referral letter",
  slip: "Transfusion slip",
  aid_receipt: "Aid receipt",
  prescription: "Prescription",
};
export const purposeLabel = (p: string) =>
  PURPOSE[p] ?? p.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());

/** Filter groups for the gallery; each lists the purposes it holds. */
const GROUPS: [key: string, label: string, purposes: string[]][] = [
  ["all", "All", []],
  ["lab", "Lab reports", ["lab_report"]],
  ["slip", "Slips", ["slip"]],
  ["receipt", "Receipts", ["aid_receipt"]],
  ["prescription", "Prescriptions", ["prescription"]],
  ["papers", "Papers", ["b_form", "bform", "identity", "referral"]],
  ["photo", "Photos", ["photo"]],
];

/** Purposes staff may add from the Documents tab (the API's patient-owned purposes). */
const ADDABLE: [string, string][] = [
  ["b_form", "B-Form or CRC scan"],
  ["identity", "Identity document"],
  ["referral", "Referral letter"],
];

function kind(mime: string) {
  return (mime.split("/").pop() ?? "").toUpperCase().replace("JPEG", "JPG");
}

/** Where a file belongs on the record: "CBC test on 9 Nov 2026", "Transfusion on 28 Nov 2026". */
export function documentContext(p: Profile, id: string) {
  const lab = p.reports?.find((r) => r.media_ids.includes(id));
  if (lab) {
    const test = p.categories.find((c) => c.id === lab.test_type_id)?.name;
    return (
      (test ? test + " test" : "Test") + " on " + formatDate(lab.test_date)
    );
  }
  const visit = p.consultations?.find((r) => r.media_ids.includes(id));
  if (visit)
    return (
      "Checkup with " +
      visit.doctor +
      " on " +
      formatDate(visit.completed_on ?? visit.scheduled_on)
    );
  const aid = p.assistance?.find((r) => r.media_ids.includes(id));
  if (aid) return "Payment on " + formatDate(aid.paid_on);
  const tx = p.transfusions?.find((r) => r.media_ids.includes(id));
  if (tx) return "Transfusion on " + formatDate(tx.performed_on ?? tx.due_on);
  return "";
}

/** Title, then one detail line, for the viewer and the cards. Never repeats the type. */
export function viewerItem(p: Profile, d: Doc): ViewerItem {
  const type = purposeLabel(d.purpose);
  const title = d.original_name?.trim() || type;
  return {
    id: d.id,
    mime: d.mime,
    title,
    detail: joinParts([
      title === type ? "" : type,
      documentContext(p, d.id),
      "added " + formatDate(d.created_at),
      kind(d.mime) + " " + sizeText(d.bytes),
    ]),
  };
}

function Thumb({ d }: { d: Doc }) {
  const image = d.mime.startsWith("image/");
  const m = useMedia(image ? d.id : undefined);
  if (image && m?.url)
    return (
      <img
        src={m.url}
        alt=""
        className={
          d.purpose === "photo"
            ? "size-full object-cover"
            : "size-full object-cover object-top"
        }
      />
    );
  return (
    <span className="flex h-24 w-[4.5rem] flex-col items-center justify-center gap-1 rounded-sm border border-image-border bg-card text-muted-foreground">
      <FileText className="size-6 opacity-70" aria-hidden />
      <span className="text-xs font-semibold">{kind(d.mime)}</span>
    </span>
  );
}

/**
 * Every file on the record (photo, lab reports, slips, receipts, prescriptions and
 * papers) as a gallery with a type filter, a preview with title and Download, and
 * drag and drop to add papers.
 */
export function DocumentsTab({
  p,
  canAdd,
  saved,
}: {
  p: Profile;
  canAdd: boolean;
  saved: () => Promise<void>;
}) {
  const [group, setGroup] = useState("all");
  const [index, setIndex] = useState<number>();
  const [purpose, setPurpose] = useState("b_form");
  const [files, setFiles] = useState<Uploaded[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);
  const docs = useMemo(
    () =>
      [...p.documents].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [p.documents],
  );
  const groups = GROUPS.filter(
    ([key, , purposes]) =>
      key === "all" || docs.some((d) => purposes.includes(d.purpose)),
  );
  const chosen = GROUPS.find(([k]) => k === group) ?? GROUPS[0];
  const shown =
    chosen[0] === "all"
      ? docs
      : docs.filter((d) => chosen[2].includes(d.purpose));
  const name = p.patient.full_name;
  async function save() {
    setBusy(true);
    setError("");
    try {
      await request(
        "/patients/" + p.patient.id + "/documents",
        "POST",
        { media_ids: files.map((f) => f.id) },
        p.patient.updated_at,
      );
      toast.success("Saved", {
        description: `${plural(files.length, "file", "files")} added to ${name}'s documents.`,
      });
      setFiles([]);
      setRound((n) => n + 1);
      await saved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-6">
      <section aria-labelledby="doc-list">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-3">
            <h2 id="doc-list" className="text-lg font-semibold">
              On file
            </h2>
            <span className="text-sm text-muted-foreground">
              {plural(shown.length, "file", "files")}
            </span>
          </div>
          {groups.length > 2 && (
            <Tabs value={group} onValueChange={setGroup}>
              <TabsList aria-label="Show documents of type">
                {groups.map(([key, label]) => (
                  <TabsTrigger key={key} value={key}>
                    {label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )}
        </div>
        {shown.length === 0 ? (
          <div className="rounded-lg border border-dashed px-6 py-12 text-center">
            <FileText
              className="mx-auto size-6 text-muted-foreground"
              aria-hidden
            />
            <h3 className="mt-2 font-semibold">No documents yet</h3>
            <p className="mx-auto mt-1 max-w-md text-muted-foreground">
              Add the B-Form, referral letter and other papers so they are kept
              with the child's record. Slips, lab reports and receipts added
              with a visit or a payment appear here too.
            </p>
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {shown.map((d, i) => {
              const item = viewerItem(p, d);
              const type = purposeLabel(d.purpose);
              const context = documentContext(p, d.id);
              return (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => setIndex(i)}
                    className="group block w-full overflow-hidden rounded-lg border bg-card text-left outline-none transition-colors hover:border-ring/50 focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={`Open ${item.title}${item.title === type ? "" : ", " + type}`}
                  >
                    <span className="flex aspect-[4/3] items-center justify-center overflow-hidden border-b bg-image-backdrop">
                      <Thumb d={d} />
                    </span>
                    <span className="block px-3 py-2.5">
                      <span className="line-clamp-2 text-sm font-semibold break-words group-hover:underline">
                        {item.title}
                      </span>
                      {item.title !== type && (
                        <span className="mt-0.5 block truncate text-caption">
                          {type}
                        </span>
                      )}
                      <span className="block truncate text-caption text-muted-foreground">
                        {context || "Added " + formatDate(d.created_at)}
                      </span>
                      <span className="block truncate text-caption text-muted-foreground">
                        {kind(d.mime)}, {sizeText(d.bytes)}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {canAdd && (
        <section aria-labelledby="add-docs" className="grid gap-3">
          <h2 id="add-docs" className="text-lg font-semibold">
            Add documents
          </h2>
          <div className="grid max-w-xs gap-1.5">
            <Label htmlFor="doc-purpose">What are these files</Label>
            <Select
              value={purpose}
              onValueChange={setPurpose}
              disabled={files.length > 0}
            >
              <SelectTrigger id="doc-purpose" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ADDABLE.map(([v, l]) => (
                  <SelectItem key={v} value={v}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <FileDrop
            key={round + purpose}
            label={`Add files to ${name}'s record`}
            purpose={purpose}
            ownerKind="patient"
            value={files}
            onChange={setFiles}
            onBusy={setUploading}
          />
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          {files.length > 0 && (
            <div className="flex flex-wrap justify-end gap-3">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setFiles([]);
                  setRound((n) => n + 1);
                }}
              >
                Clear
              </Button>
              <Button disabled={busy || uploading} onClick={() => void save()}>
                {busy
                  ? "Saving…"
                  : "Save " + plural(files.length, "file", "files")}
              </Button>
            </div>
          )}
        </section>
      )}

      <ImageViewer
        items={shown.map((d) => viewerItem(p, d))}
        index={index ?? 0}
        onIndexChange={setIndex}
        open={index !== undefined}
        onOpenChange={(o) => !o && setIndex(undefined)}
      />
    </div>
  );
}
