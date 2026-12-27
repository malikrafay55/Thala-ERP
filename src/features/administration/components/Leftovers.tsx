import { useEffect, useState } from "react";
import { toast } from "@/shared/ui/toast";
import { request } from "../../../shared/api/client";
import type {
  Acknowledged,
  CleanupResult,
  Group,
  Inventory,
  Leftover,
} from "../../../shared/api/generated";
import { Button } from "../../../shared/ui/button";
import { Checkbox } from "../../../shared/ui/checkbox";
import { ConfirmDialog } from "../../../shared/ui/ConfirmDialog";
import { sizeText } from "../../../shared/ui/FileDrop";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../../shared/ui/table";
import { formatDateTime, plural } from "../../../shared/format";
import { Note } from "./bits";

const LEFTOVER_KIND: Record<string, string> = {
  pre_migration: "Copy from before an update",
  before_restore: "Records kept from before a restore",
  rejected: "Archive a restore check refused",
};

/** Sizes for staff: "0 KB" stays readable, larger ones in KB or MB. */
const size = (bytes: number) => (bytes > 0 ? sizeText(bytes) : "Empty");

/**
 * Copies Thalas keeps in its data folder after an update or a restore. They hold patient
 * records, so a Super Admin can remove the ones no longer needed; the newest copy from
 * before an update is always kept.
 */
export function Leftovers({ busy }: { busy: boolean }) {
  const [rows, setRows] = useState<Leftover[]>(),
    [chosen, choose] = useState<string[]>([]),
    [asking, ask] = useState(false),
    [working, work] = useState(false),
    [error, setError] = useState("");
  const load = () =>
    request<Leftover[]>("/backup/leftovers")
      .then((r) => {
        setRows(r.data);
        choose((c) => c.filter((n) => r.data.some((x) => x.name === n)));
      })
      .catch((e) => setError((e as Error).message));
  useEffect(() => {
    void load();
  }, []);
  const removable = rows?.filter((r) => !r.keep) ?? [];
  const total = rows
    ?.filter((r) => chosen.includes(r.name))
    .reduce((n, r) => n + r.bytes, 0);
  return (
    <div className="grid gap-3" data-leftovers>
      <h3 className="text-sm font-semibold">
        Copies kept after updates and restores
      </h3>
      <p className="text-sm text-muted-foreground">
        Each copy holds patient records. Remove the ones you no longer need. The
        newest copy from before an update is always kept.
      </p>
      {error && <Note tone="danger">{error}</Note>}
      {rows === undefined ? (
        !error && <p className="text-sm text-muted-foreground">Checking</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No copies are kept.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table aria-label="Copies kept after updates and restores">
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="w-10">
                  <span className="sr-only">Choose</span>
                </TableHead>
                <TableHead scope="col">Copy</TableHead>
                <TableHead scope="col">Date</TableHead>
                <TableHead scope="col" className="text-right">
                  Size
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.name}>
                  <TableCell>
                    {!r.keep && (
                      <Checkbox
                        aria-label={
                          "Choose " +
                          (LEFTOVER_KIND[r.kind] ?? r.kind).toLowerCase() +
                          ", " +
                          formatDateTime(r.modified_at)
                        }
                        checked={chosen.includes(r.name)}
                        onCheckedChange={(on) =>
                          choose((c) =>
                            on ? [...c, r.name] : c.filter((n) => n !== r.name),
                          )
                        }
                      />
                    )}
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {LEFTOVER_KIND[r.kind] ?? r.kind}
                    {r.keep && (
                      <span className="block text-caption text-muted-foreground">
                        Always kept
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    {r.modified_at
                      ? formatDateTime(r.modified_at)
                      : "Not recorded"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {size(r.bytes)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {removable.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            disabled={busy || working}
            onClick={() =>
              choose(
                chosen.length === removable.length
                  ? []
                  : removable.map((r) => r.name),
              )
            }
          >
            {chosen.length === removable.length
              ? "Clear choice"
              : "Choose all that can go"}
          </Button>
          <Button
            variant="subtleDanger"
            disabled={busy || working || chosen.length === 0}
            onClick={() => ask(true)}
          >
            Remove chosen copies
          </Button>
        </div>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={ask}
        destructive
        busy={working}
        title={"Remove " + plural(chosen.length, "copy", "copies") + "?"}
        description={
          "This frees " +
          size(total ?? 0) +
          ". The copies cannot be brought back. Your current records and backups are not touched."
        }
        confirmLabel="Remove"
        onConfirm={async () => {
          work(true);
          setError("");
          try {
            const r = (
              await request<CleanupResult>(
                "/backup/leftovers/cleanup",
                "POST",
                {
                  names: chosen,
                },
              )
            ).data;
            setRows(r.remaining);
            choose([]);
            ask(false);
            toast.success(
              "Removed " + plural(r.removed.length, "copy", "copies"),
            );
          } catch (e) {
            ask(false);
            setError((e as Error).message);
            void load();
          } finally {
            work(false);
          }
        }}
      />
    </div>
  );
}

function groupText(g: Group) {
  if (!g.count) return "None";
  return plural(g.count, "item", "items") + ", " + size(g.bytes);
}

/**
 * A read-only look at what restores, updates and attachments left in the data folder, with a
 * way to record in the audit log that a Super Admin reviewed it. Nothing is removed here.
 */
export function RecoveryInventory({ busy }: { busy: boolean }) {
  const [data, setData] = useState<Inventory>(),
    [checking, check] = useState(false),
    [error, setError] = useState(""),
    [noted, note] = useState(false);
  const run = async () => {
    check(true);
    setError("");
    note(false);
    try {
      setData((await request<Inventory>("/backup/inventory")).data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      check(false);
    }
  };
  const live = data?.live_media;
  const rows: [string, string, boolean?][] = data
    ? [
        ["Records kept from restores", groupText(data.restore_evidence)],
        [
          "Restore that did not finish",
          groupText(data.interrupted_restore),
          data.interrupted_restore.count > 0,
        ],
        ["Unfinished temporary files", groupText(data.staging_leftovers)],
        ["Copies from before an update", groupText(data.pre_migration_copies)],
        ["Attachment files with no record", groupText(data.orphan_media)],
        ["Attachments not linked to a record", groupText(data.unlinked_media)],
        [
          "Attachments checked",
          live
            ? live.verified +
              " of " +
              live.referenced +
              " open correctly" +
              (live.missing ? ", " + live.missing + " missing" : "") +
              (live.damaged ? ", " + live.damaged + " damaged" : "")
            : "",
          !!live && live.missing + live.damaged > 0,
        ],
        ["Browser data folders", groupText(data.webview_profiles)],
      ]
    : [];
  return (
    <div className="grid gap-3" data-inventory>
      <h3 className="text-sm font-semibold">Check the data folder</h3>
      <p className="text-sm text-muted-foreground">
        Counts what updates, restores and attachments left behind. It only
        reads, and can take a few minutes when there are many attachments.
      </p>
      {error && <Note tone="danger">{error}</Note>}
      {data && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          {rows.map(([label, value, warn]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className={warn ? "font-medium text-warn" : undefined}>
                {value}
              </dd>
            </div>
          ))}
          {data.links_skipped > 0 && (
            <>
              <dt className="text-muted-foreground">Links not followed</dt>
              <dd>{data.links_skipped}</dd>
            </>
          )}
        </dl>
      )}
      {noted && (
        <Note tone="ok">Recorded in the audit log that you reviewed this.</Note>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={busy || checking}
          onClick={() => void run()}
        >
          {checking
            ? "Checking…"
            : data
              ? "Check again"
              : "Check the data folder"}
        </Button>
        {data && (
          <Button
            variant="outline"
            disabled={busy || checking || noted}
            onClick={() =>
              request<Acknowledged>("/backup/inventory/acknowledge", "POST")
                .then(() => note(true))
                .catch((e) => setError((e as Error).message))
            }
          >
            Mark as reviewed
          </Button>
        )}
      </div>
    </div>
  );
}
