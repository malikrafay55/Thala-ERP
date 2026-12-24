import { FileUploadInput } from "./FileUploadInput";
import { useEffect, useLayoutEffect, useState, useRef } from "react";
import { request, media } from "../api/client";
import type { Document as Doc } from "../api/generated";
import { Button } from "./button";
import { Camera } from "lucide-react";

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
/** A photo or camera frame as a JPEG of at most 1080 px on its long side. */
export async function resize(image: ImageBitmap | HTMLVideoElement) {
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
  const [local, setLocal] = useState<{ blob: Blob; id?: string }>();
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!local) return;
    const next = URL.createObjectURL(local.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [local]);
  const names = useRef(new Map<string, string>());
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
      if (purpose === "photo") setLocal({ blob });
      const data = new FormData();
      data.set("purpose", purpose);
      data.set("owner_kind", "patient");
      data.set("file", blob, file?.name ?? "Camera photo.jpg");
      const r = await request<Doc>("/media", "POST", data);
      names.current.set(r.data.id, file?.name ?? "Camera photo.jpg");
      if (purpose === "photo") setLocal({ blob, id: r.data.id });
      change([
        ...ids.filter((x) => purpose !== "photo" || x.purpose !== "photo"),
        r.data,
      ]);
    } catch (e) {
      if (purpose === "photo") setLocal(undefined);
      fail((e as Error).message);
    } finally {
      pending(false);
      setBusy(false);
    }
  }
  const photo = ids.find((x) => x.purpose === "photo"),
    preview = useMedia(local ? undefined : photo?.id);
  useEffect(() => {
    if (local?.id && photo?.id !== local.id) setLocal(undefined);
  }, [local, photo?.id]);
  const source = local ? url : preview?.url;
  const box = useRef<HTMLFieldSetElement>(null);
  const focusAfterRemoval = useRef<string | null>(null);
  useLayoutEffect(() => {
    const purpose = focusAfterRemoval.current;
    if (!purpose || busy) return;
    focusAfterRemoval.current = null;
    const inputs = Array.from(
      box.current?.querySelectorAll<HTMLInputElement>("input[type=file]") ?? [],
    );
    (
      inputs.find((input) => input.dataset.purpose === purpose) ?? inputs[0]
    )?.focus();
  }, [ids, busy]);
  const file = (x: string, label: string, accept: string) => (
    <label key={x}>
      {label}
      <FileUploadInput
        data-purpose={x}
        accept={accept}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(x, f);
          e.target.value = "";
        }}
      />
    </label>
  );
  return (
    <fieldset ref={box} disabled={busy} className="col-span-full attachments">
      <div className="flex flex-wrap items-start gap-4">
        <div
          className="grid h-[116px] w-24 shrink-0 place-items-center overflow-hidden rounded-lg border border-dashed border-input bg-muted text-center text-caption text-muted-foreground [&_img]:size-full [&_img]:object-cover"
          aria-live="polite"
        >
          {source ? (
            <img src={source} alt="Child photo preview" />
          ) : (
            <span>No photo</span>
          )}
        </div>
        <div className="flex flex-[1_1_260px] flex-wrap items-end gap-2.5">
          {file("photo", "Child Photo", "image/png,image/jpeg")}
          <Button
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
                fail(
                  "Camera unavailable. Check permissions or select a photo.",
                );
              }
            }}
          >
            <Camera size={16} aria-hidden />
            {camera ? "Close camera" : "Use webcam"}
          </Button>
        </div>
        {camera && (
          <div className="grid w-full gap-2">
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
          </div>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-3 mt-4">
        {file(
          "b_form",
          "B-Form / CRC Scan",
          "image/png,image/jpeg,application/pdf",
        )}
        {file(
          "identity",
          "Identity Document",
          "image/png,image/jpeg,application/pdf",
        )}
        {file(
          "referral",
          "Referral Letter",
          "image/png,image/jpeg,application/pdf",
        )}
      </div>
      {ids.map((doc) => {
        const kind =
            {
              photo: "Child photo",
              b_form: "B-Form / CRC scan",
              identity: "Identity document",
              referral: "Referral letter",
            }[doc.purpose] ?? doc.purpose,
          name = names.current.get(doc.id) ?? doc.original_name ?? "Attachment";
        return (
          <div className="flex flex-wrap items-center gap-2.5" key={doc.id}>
            {kind}
            {", "}
            <bdi>{name}</bdi> ({Math.ceil(doc.bytes / 1024)} KB)
            <Button
              type="button"
              variant="ghost"
              aria-label={"Remove " + kind + " " + name}
              onClick={() => {
                focusAfterRemoval.current = doc.purpose;
                change(ids.filter((x) => x.id !== doc.id));
              }}
            >
              Remove
            </Button>
          </div>
        );
      })}
      {busy && <p>Uploading…</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
