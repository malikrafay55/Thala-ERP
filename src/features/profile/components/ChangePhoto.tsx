import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { toast } from "@/shared/ui/toast";
import type { Document as Doc, Profile } from "../../../shared/api/generated";
import { request } from "../../../shared/api/client";
import { resize } from "../../../shared/ui/Attachments";
import { Button } from "../../../shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../shared/ui/dialog";
import { PersonAvatar } from "../../../shared/ui/PersonAvatar";
import { MAX_BYTES } from "../../../shared/ui/FileDrop";

/**
 * Add or change the child's photo: choose a JPG or PNG, or take one with the webcam.
 * The photo is shrunk to 1080 px, uploaded through POST /media and linked to the
 * child; the newest photo is the one shown.
 */
export function ChangePhoto({
  p,
  photoId,
  open,
  onOpenChange,
  saved,
}: {
  p: Profile;
  photoId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  saved: () => Promise<void>;
}) {
  const [camera, setCamera] = useState<MediaStream>();
  const [blob, setBlob] = useState<Blob>();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const name = p.patient.full_name;

  useEffect(() => {
    if (!blob) return setUrl("");
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  useEffect(() => {
    if (video.current && camera) video.current.srcObject = camera;
    return () => camera?.getTracks().forEach((t) => t.stop());
  }, [camera]);
  useEffect(() => {
    if (open) return;
    setCamera(undefined);
    setBlob(undefined);
    setError("");
  }, [open]);

  async function pick(file?: File) {
    setError("");
    if (!file) return;
    if (!["image/jpeg", "image/png"].includes(file.type))
      return setError("Choose a JPG or PNG photo.");
    if (file.size > MAX_BYTES) return setError("Maximum size is 16 MB.");
    try {
      const image = await createImageBitmap(file);
      try {
        setBlob(await resize(image));
      } finally {
        image.close();
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function capture() {
    try {
      setBlob(await resize(video.current!));
      setCamera(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function save() {
    if (!blob) return setError("Choose a photo or take one first.");
    setBusy(true);
    setError("");
    try {
      const data = new FormData();
      data.set("purpose", "photo");
      data.set("owner_kind", "patient");
      data.set("file", blob, "Child photo.jpg");
      const up = await request<Doc>("/media", "POST", data);
      await request(
        "/patients/" + p.patient.id + "/documents",
        "POST",
        { media_ids: [up.data.id] },
        p.patient.updated_at,
      );
      toast.success("Saved", { description: `${name}'s photo is updated.` });
      onOpenChange(false);
      await saved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{photoId ? "Change photo" : "Add photo"}</DialogTitle>
          <DialogDescription>
            A clear photo of {name}'s face helps staff know the child at the
            desk.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-start gap-4">
          <PersonAvatar
            name={name}
            mediaId={blob ? undefined : photoId}
            src={url || undefined}
            size="xl"
            alt={
              blob ? "New photo" : photoId ? "Current photo" : "No photo yet"
            }
          />
          <div className="grid min-w-0 flex-1 gap-2">
            <input
              ref={input}
              type="file"
              accept="image/jpeg,image/png"
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                void pick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button
              type="button"
              variant="outline"
              className="justify-self-start"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              Choose photo
            </Button>
            <Button
              type="button"
              variant="outline"
              className="justify-self-start gap-1.5"
              disabled={busy}
              onClick={async () => {
                if (camera) return setCamera(undefined);
                try {
                  setCamera(
                    await navigator.mediaDevices.getUserMedia({
                      video: true,
                      audio: false,
                    }),
                  );
                } catch {
                  setError(
                    "Camera unavailable. Check permissions or choose a photo.",
                  );
                }
              }}
            >
              <Camera className="size-4" aria-hidden />
              {camera ? "Close camera" : "Use webcam"}
            </Button>
            <p className="text-sm text-muted-foreground">JPG or PNG.</p>
          </div>
        </div>
        {camera && (
          <div className="grid justify-items-start gap-2">
            <video
              ref={video}
              className="w-64 max-w-full rounded-md border border-image-border"
              muted
              autoPlay
              playsInline
            />
            <Button type="button" onClick={() => void capture()}>
              Capture photo
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button disabled={busy || !blob} onClick={() => void save()}>
            {busy ? "Saving…" : "Save photo"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
