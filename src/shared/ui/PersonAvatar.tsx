import { useState } from "react";
import { useMedia } from "./Attachments";
import { cn } from "./utils";

const sizes = {
  xs: "size-7 text-[11px]",
  sm: "size-8 text-xs",
  md: "size-9 text-[13px]",
  lg: "size-12 text-base",
  xl: "h-28 w-24 text-2xl",
} as const;

/** "Ayesha Bibi" to "AB"; one word gives one letter. */
export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : "";
  return (first + last).toUpperCase();
}

/**
 * A person's photo in a hairline frame, or their initials when there is no photo or it
 * cannot be loaded. The photo comes through the media API (`mediaId`) or an object URL
 * the caller already holds (`src`). Decorative beside a visible name unless `alt` is given.
 */
export function PersonAvatar({
  name,
  mediaId,
  src,
  size = "sm",
  alt,
  className,
}: {
  name: string;
  mediaId?: string | null;
  src?: string;
  size?: keyof typeof sizes;
  alt?: string;
  className?: string;
}) {
  const file = useMedia(src ? undefined : (mediaId ?? undefined));
  const url = src ?? file?.url;
  const [broken, setBroken] = useState<string>();
  const rounded = size === "xl" ? "rounded-lg" : "rounded-full";
  const frame = cn(
    "relative inline-flex shrink-0 overflow-hidden ring-1 ring-image-border ring-inset",
    sizes[size],
    rounded,
    className,
  );
  if (url && broken !== url)
    return (
      <span className={cn(frame, "bg-image-backdrop")} data-slot="avatar">
        <img
          src={url}
          alt={alt ?? ""}
          onError={() => setBroken(url)}
          className="size-full object-cover"
          draggable={false}
        />
        <span
          className={cn(
            "pointer-events-none absolute inset-0 ring-1 ring-image-border ring-inset",
            rounded,
          )}
        />
      </span>
    );
  return (
    <span
      data-slot="avatar"
      aria-hidden={alt ? undefined : true}
      role={alt ? "img" : undefined}
      aria-label={alt}
      className={cn(
        frame,
        "items-center justify-center bg-muted font-semibold text-muted-foreground",
      )}
    >
      {initials(name)}
    </span>
  );
}
