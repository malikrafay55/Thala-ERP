import { Cloud, HardDrive } from "lucide-react";
import { useEffect, useState } from "react";
import { isPaused, request } from "../api/client";
import type { BackupStatus as Status } from "../api/generated";
import { formatDate, formatDateTime, isoToday } from "../format/date";
import { plural } from "../format/text";
import { Button } from "../ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { cn } from "../ui/utils";

/** The calendar day of a backup in Karachi time, "22 Dec 2026". */
const backupDay = (at: string) => formatDateTime(at).split(",")[0];
/** The time of a backup in Karachi time, "9:10 am". */
const backupTime = (at: string) => formatDateTime(at).split(", ")[1] ?? "";

type Tone = "" | "warn" | "danger";
const tone = (color?: string): Tone =>
  color === "red" ? "danger" : color === "amber" ? "warn" : "";

function place(at: string | null | undefined, color?: string, on = true) {
  if (!on) return "Off, not set up";
  if (!at) return "Never";
  const when = formatDateTime(at);
  if (color === "red") return when + ", more than 7 days ago";
  if (color === "amber") return when + ", more than 3 days ago";
  return when;
}

/**
 * One quiet line in the header that turns amber or red only when a backup is
 * late, and a popover with both places and their times.
 */
export function BackupStatus({ settings }: { settings?: () => void }) {
  const [data, set] = useState<Status>();
  const [failed, fail] = useState(false);
  const [open, setOpen] = useState(false);
  const [tick, again] = useState(0);
  useEffect(() => {
    let live = true;
    const poll = async () => {
      // Skipped while the screen is locked; the next turn after unlocking reads it again.
      if (isPaused()) return;
      return request<Status>("/backup/status")
        .then((x) => {
          if (!live) return;
          set(x.data);
          fail(false);
        })
        .catch(() => {
          if (live) fail(true);
        });
    };
    void poll();
    const t = setInterval(poll, 10000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [tick]);
  const t: Tone =
    failed || !data ? "" : data.local_at ? tone(data.local_color) : "danger";
  const short =
    failed || !data
      ? "Backup status unavailable"
      : !data.local_at
        ? "Never backed up"
        : t === "danger"
          ? "Backup more than 7 days old"
          : t === "warn"
            ? "Backup more than 3 days old"
            : backupDay(data.local_at) === formatDate(isoToday())
              ? "Backed up today at " + backupTime(data.local_at)
              : "Backed up " + backupDay(data.local_at);
  const cloudOn = !!(data?.cloud_configured || data?.sync_configured);
  // Copies made here but not yet sent to the cloud or sync folder.
  const waiting =
    !failed && data && cloudOn && data.pending > 0
      ? plural(data.pending, "copy", "copies") + " waiting to upload"
      : "";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            "h-9 gap-2 px-2.5 font-normal text-muted-foreground",
            t === "warn" && "text-warn",
            t === "danger" && "text-danger",
          )}
          aria-label={
            "Backup status: " + short + (waiting ? ", " + waiting : "")
          }
          data-backup-state={
            failed || !data ? "unavailable" : waiting ? "pending" : t || "ok"
          }
        >
          <HardDrive className="size-4" aria-hidden />
          <span className="max-md:hidden">
            {short}
            {waiting && <span className="max-lg:hidden">, {waiting}</span>}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <h3 className="font-semibold">Backups</h3>
        {!data ? (
          <>
            <p className="mt-3 text-sm text-muted-foreground">
              {failed
                ? "Backup status unavailable. Thalas could not read it and tries again every few seconds."
                : "Checking backups"}
            </p>
            {failed && (
              <Button
                variant="outline"
                size="sm"
                className="mt-3 mr-2"
                onClick={() => again((n) => n + 1)}
              >
                Check now
              </Button>
            )}
          </>
        ) : (
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <HardDrive className="size-4" aria-hidden />
              This computer
            </dt>
            <dd
              className={cn(
                t === "warn" && "font-medium text-warn",
                t === "danger" && "font-medium text-danger",
              )}
            >
              {place(data.local_at, data.local_color)}
            </dd>
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <Cloud className="size-4" aria-hidden />
              Cloud
            </dt>
            <dd
              className={cn(
                cloudOn && tone(data.cloud_color) === "warn" && "text-warn",
                cloudOn && tone(data.cloud_color) === "danger" && "text-danger",
              )}
            >
              {place(data.cloud_at, data.cloud_color, cloudOn)}
              {waiting && ", " + waiting}
            </dd>
          </dl>
        )}
        {settings && (
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => {
              setOpen(false);
              settings();
            }}
          >
            Open backup settings
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
