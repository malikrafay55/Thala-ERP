import { useEffect, useState, useRef } from "react";
import { request, media } from "../api/client";
import type { Document as Doc } from "../api/generated";
import { Button } from "./button";

export function useMedia(id?: string) {
  const [state, set] = useState<{ id: string; url?: string; error?: string }>();
  useEffect(() => {
    if (!id) return;
    let active = true,
      url = "";
    media(id)
      .then((blob) => {
        if (active) {
          url = URL.createObjectURL(blob);
          set({ id, url });
        }
      })
      .catch((e) => {
        if (active) set({ id, error: e.message });
      });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);
  return state?.id === id ? state : undefined;
}
async function resize(image: ImageBitmap | HTMLVideoElement) {
  const w = image instanceof HTMLVideoElement ? image.videoWidth : image.width,
    h = image instanceof HTMLVideoElement ? image.videoHeight : image.height;
  if (!w || !h) throw Error("Wait for the camera image.");
  const scale = Math.min(1, 1080 / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = w * scale;
  c.height = h * scale;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(image, 0, 0, c.width, c.height);
  return new Promise<Blob>((resolve, reject) =>
    c.toBlob(
      (b) => (b ? resolve(b) : reject(Error("Photo conversion failed."))),
      "image/jpeg",
      0.88,
    ),
  );
}
export function Attachments({
  ids,
  change,
  pending,
}: {
  ids: Doc[];
  change: (v: Doc[]) => void;
  pending: (v: boolean) => void;
}) {
  const [camera, setCamera] = useState<MediaStream>(),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false);
  const video = useRef<HTMLVideoElement>(null),
    alive = useRef(true);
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
  async function upload(purpose: string, file?: File) {
    fail("");
    pending(true);
    setBusy(true);
    try {
      if (ids.length >= 10) throw Error("Attach up to ten files at a time.");
      if (file && file.size > 16 * 1024 * 1024)
        throw Error("Maximum size is 16 MB.");
      let blob: Blob;
      if (!file) {
        blob = await resize(video.current!);
        setCamera(undefined);
      } else if (purpose === "photo") {
        const image = await createImageBitmap(file);
        try {
          blob = await resize(image);
        } finally {
          image.close();
        }
      } else blob = file;
      const data = new FormData();
      data.set("purpose", purpose);
      data.set("owner_kind", "patient");
      data.set("file", blob, "upload");
      const r = await request<Doc>("/media", "POST", data);
      change([
        ...ids.filter((x) => purpose !== "photo" || x.purpose !== "photo"),
        r.data,
      ]);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      pending(false);
      setBusy(false);
    }
  }
  return (
    <fieldset disabled={busy} className="col-span-full">
      <div className="grid gap-3 sm:grid-cols-2">
        {["photo", "b_form", "identity", "referral"].map((x, i) => (
          <label key={x}>
            {
              [
                "Child photo",
                "B-Form scan",
                "Identity document",
                "Referral letter",
              ][i]
            }
            <input
              type="file"
              accept={
                i
                  ? "image/png,image/jpeg,application/pdf"
                  : "image/png,image/jpeg"
              }
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(x, f);
                e.target.value = "";
              }}
            />
          </label>
        ))}
      </div>
      <Button
        className="mt-3"
        type="button"
        variant="outline"
        onClick={async () => {
          if (camera) {
            setCamera(undefined);
            return;
          }
          try {
            const stream = await navigator.mediaDevices.getUserMedia({
              video: true,
              audio: false,
            });
            if (alive.current) setCamera(stream);
            else stream.getTracks().forEach((t) => t.stop());
          } catch {
            fail("Camera unavailable. Check permissions or select a photo.");
          }
        }}
      >
        {camera ? "Close camera" : "Use webcam"}
      </Button>
      {camera && (
        <>
          <video
            className="max-w-full w-64"
            ref={video}
            muted
            autoPlay
            playsInline
          />
          <Button type="button" onClick={() => upload("photo")}>
            Capture photo
          </Button>
        </>
      )}
      {ids.map((doc) => (
        <div className="line" key={doc.id}>
          {doc.purpose.replace("_", " ")} · {Math.ceil(doc.bytes / 1024)} KB
          <Button
            type="button"
            variant="ghost"
            onClick={() => change(ids.filter((x) => x.id !== doc.id))}
          >
            Remove
          </Button>
        </div>
      ))}
      {busy && <p>Uploading…</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
