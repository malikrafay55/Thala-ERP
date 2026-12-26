import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import type { Document as Doc } from "../../../shared/api/generated";
import { request } from "../../../shared/api/client";
import { resize } from "../../../shared/ui/Attachments";
import { Button } from "../../../shared/ui/button";
import { PersonAvatar } from "../../../shared/ui/PersonAvatar";
import { MAX_BYTES } from "../../../shared/ui/FileDrop";

/**
 * The child's photo while registering: choose a JPG or PNG or take one with the webcam.
 * It is shrunk to 1080 px and uploaded straight away (staged until the child is saved).
 */
export function RegisterPhoto({
  name,
  photo,
  change,
  pending,
}: {
  name: string;
  photo?: Doc;
  change: (photo: Doc | undefined) => void;
  pending: (busy: boolean) => void;
}) {
  const [camera, setCamera] = useState<MediaStream>();
  const [local, setLocal] = useState<{ blob: Blob; url: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  useEffect(() => {
    if (video.current && camera) video.current.srcObject = camera;
    return () => camera?.getTracks().forEach((t) => t.stop());
  }, [camera]);
  useEffect(() => () => local && URL.revokeObjectURL(local.url), [local]);
  // A photo removed or replaced elsewhere (draft discarded) drops the local preview.
  useEffect(() => {
    if (!photo) setLocal(undefined);
  }, [photo]);

  async function upload(source: File | HTMLVideoElement) {
    setError("");
    setBusy(true);
    pending(true);
    try {
      let blob: Blob;
      if (source instanceof File) {
        if (!["image/jpeg", "image/png"].includes(source.type))
          throw Error("Choose a JPG or PNG photo.");
        if (source.size > MAX_BYTES) throw Error("Maximum size is 16 MB.");
        const image = await createImageBitmap(source);
        try {
          blob = await resize(image);
        } finally {
          image.close();
        }
      } else {
        blob = await resize(source);
        setCamera(undefined);
      }
      const data = new FormData();
      data.set("purpose", "photo");
      data.set("owner_kind", "patient");
      data.set(
        "file",
        blob,
        source instanceof File ? source.name : "Camera photo.jpg",
      );
      const r = await request<Doc>("/media", "POST", data);
      if (!alive.current) return;
      setLocal({ blob, url: URL.createObjectURL(blob) });
      change(r.data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      pending(false);
    }
  }

  return (
    <div className="grid gap-1.5 sm:col-span-2" data-field>
      <span className="text-sm font-semibold">
        Photo{" "}
        <span className="font-normal text-muted-foreground">(optional)</span>
      </span>
      <div className="flex flex-wrap items-start gap-4">
        {!local && !photo && !name.trim() ? (
          // A neutral camera until there is a name to draw initials from.
          <span
            role="img"
            aria-label="No photo yet"
            data-slot="avatar"
            className="photo-preview relative inline-flex h-28 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground ring-1 ring-image-border ring-inset"
          >
            <Camera className="size-7" aria-hidden />
          </span>
        ) : (
          <PersonAvatar
            name={name}
            src={local?.url}
            mediaId={local ? undefined : photo?.id}
            size="xl"
            alt={photo ? "Child photo preview" : "No photo yet"}
            className="photo-preview"
          />
        )}
        <div className="grid min-w-0 flex-1 content-start gap-2">
          <p className="text-sm text-muted-foreground">
            A clear face photo. JPG or PNG, or take it with the webcam.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={input}
              type="file"
              accept="image/jpeg,image/png"
              data-purpose="photo"
              aria-label="Child photo"
              tabIndex={-1}
              style={{
                position: "absolute",
                width: 1,
                height: 1,
                margin: -1,
                padding: 0,
                overflow: "hidden",
                clip: "rect(0,0,0,0)",
                border: 0,
              }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void upload(f);
              }}
            />
            <Button
              ref={choose}
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {photo ? "Choose another photo" : "Choose photo"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={busy}
              onClick={async () => {
                if (camera) return setCamera(undefined);
                try {
                  const stream = await navigator.mediaDevices.getUserMedia({
                    video: true,
                    audio: false,
                  });
                  if (alive.current) setCamera(stream);
                  else stream.getTracks().forEach((t) => t.stop());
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
            {photo && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-danger hover:text-danger"
                aria-label="Remove Child photo"
                disabled={busy}
                onClick={() => {
                  change(undefined);
                  choose.current?.focus();
                }}
              >
                Remove photo
              </Button>
            )}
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
              <Button
                type="button"
                size="sm"
                onClick={() => video.current && void upload(video.current)}
              >
                Capture photo
              </Button>
            </div>
          )}
          {busy && <p className="text-sm text-muted-foreground">Uploading…</p>}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
