import { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Minus,
  Plus,
  X,
} from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { toast } from "@/shared/ui/toast";
import { request } from "../api/client";
import { useMedia } from "./Attachments";
import { Button } from "./button";
import { cn } from "./utils";

export type ViewerItem = {
  /** Media ID, read through GET /media/{id}. */
  id: string;
  title: string;
  /** One plain line under the title: what it belongs to, date, type and size. */
  detail?: string;
  mime: string;
};

const ZOOM_MIN = 50;
const ZOOM_MAX = 400;
const ZOOM_STEP = 25;

/**
 * Full-window preview of photos, scans and PDFs. Zoom 50 to 400 percent for images
 * (+ and - keys), Previous and Next with the arrow keys when there are several,
 * Escape or Close to leave. Download saves a copy through the backend save dialog
 * (POST /media/{id}/save); the page never handles file paths.
 */
export function ImageViewer({
  items,
  index,
  onIndexChange,
  open,
  onOpenChange,
}: {
  items: ViewerItem[];
  index: number;
  onIndexChange: (i: number) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [zoom, setZoom] = useState(100);
  const [saving, setSaving] = useState(false);
  const item = items[index] as ViewerItem | undefined;
  const file = useMedia(open ? item?.id : undefined);
  const many = items.length > 1;
  const pdf = item?.mime === "application/pdf";

  useEffect(() => setZoom(100), [index, open]);

  const go = (d: number) =>
    onIndexChange((index + d + items.length) % items.length);

  async function download() {
    if (!item) return;
    setSaving(true);
    try {
      const r = await request<string>(`/media/${item.id}/save`, "POST");
      if (r.data) toast.success("Saved", { description: r.data });
    } catch (e) {
      toast.error("Could not save the file", {
        description: (e as Error).message,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <DialogPrimitive.Root open={open && !!item} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[var(--overlay)] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          data-image-viewer
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement)
              .querySelector<HTMLElement>("[data-viewer-close]")
              ?.focus();
          }}
          onKeyDown={(e) => {
            if (many && e.key === "ArrowRight") go(1);
            if (many && e.key === "ArrowLeft") go(-1);
            if (!pdf && (e.key === "+" || e.key === "="))
              setZoom((z) => Math.min(ZOOM_MAX, z + ZOOM_STEP));
            if (!pdf && e.key === "-")
              setZoom((z) => Math.max(ZOOM_MIN, z - ZOOM_STEP));
          }}
          className="fixed inset-2 z-50 mx-auto flex max-w-6xl flex-col overflow-hidden rounded-lg border bg-card shadow-lg outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 sm:inset-x-8 sm:inset-y-6"
        >
          {item && (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3">
                <div className="min-w-0 flex-1">
                  <DialogPrimitive.Title className="truncate text-lead font-semibold">
                    {item.title}
                  </DialogPrimitive.Title>
                  {item.detail && (
                    <p className="truncate text-sm text-muted-foreground">
                      {item.detail}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {!pdf && (
                    <>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Zoom out"
                        disabled={zoom <= ZOOM_MIN}
                        onClick={() => setZoom(zoom - ZOOM_STEP)}
                      >
                        <Minus className="size-4" aria-hidden />
                      </Button>
                      <span
                        className="w-12 text-center text-sm text-muted-foreground tabular-nums"
                        aria-live="polite"
                      >
                        {zoom}%
                      </span>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Zoom in"
                        disabled={zoom >= ZOOM_MAX}
                        onClick={() => setZoom(zoom + ZOOM_STEP)}
                      >
                        <Plus className="size-4" aria-hidden />
                      </Button>
                    </>
                  )}
                  {many && (
                    <>
                      <span className="mx-2 h-5 w-px bg-border" aria-hidden />
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Previous"
                        onClick={() => go(-1)}
                      >
                        <ChevronLeft className="size-4" aria-hidden />
                      </Button>
                      <span className="text-sm text-muted-foreground tabular-nums">
                        {index + 1} of {items.length}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Next"
                        onClick={() => go(1)}
                      >
                        <ChevronRight className="size-4" aria-hidden />
                      </Button>
                    </>
                  )}
                  <span className="mx-2 h-5 w-px bg-border" aria-hidden />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={saving}
                    onClick={() => void download()}
                  >
                    <Download className="size-4" aria-hidden />
                    {saving ? "Saving…" : "Download"}
                  </Button>
                  <DialogPrimitive.Close asChild>
                    <Button variant="outline" size="sm" data-viewer-close>
                      <X className="size-4" aria-hidden />
                      Close
                    </Button>
                  </DialogPrimitive.Close>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-auto bg-muted/60 p-4">
                {file?.error && (
                  <p
                    role="alert"
                    className="rounded-md border border-danger-border bg-danger-surface px-3 py-2 text-sm text-danger"
                  >
                    {file.error}
                  </p>
                )}
                {!file && (
                  <p role="status" className="text-sm text-muted-foreground">
                    Loading…
                  </p>
                )}
                {file?.url &&
                  (pdf ? (
                    <iframe
                      title={item.title}
                      src={file.url}
                      style={{ width: "100%", height: "100%" }}
                      className="rounded-sm border border-image-border bg-[var(--paper)]"
                    />
                  ) : (
                    <div
                      className={cn(
                        "flex min-h-full",
                        zoom <= 100 && "items-center justify-center",
                      )}
                    >
                      <img
                        src={file.url}
                        alt={item.title}
                        style={
                          zoom === 100
                            ? undefined
                            : { width: `${zoom}%`, maxWidth: "none" }
                        }
                        className={cn(
                          "rounded-sm border border-image-border bg-[var(--paper)] shadow-sm",
                          zoom === 100 &&
                            "max-h-[calc(100svh-9rem)] max-w-full object-contain",
                        )}
                      />
                    </div>
                  ))}
              </div>
            </>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
