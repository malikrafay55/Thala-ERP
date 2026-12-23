import { useEffect, useRef, useState } from "react";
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
 * `lazy` reads the photo only once the avatar comes near the screen, so a long list does not
 * download every photo at once.
 */
export function PersonAvatar({
  name,
  mediaId,
  src,
  size = "sm",
  alt,
  lazy = false,
  className,
}: {
  name: string;
  mediaId?: string | null;
  src?: string;
  size?: keyof typeof sizes;
  alt?: string;
  lazy?: boolean;
  className?: string;
}) {
  const near = useNearScreen(lazy && !src && !!mediaId);
  const file = useMedia(src || !near.seen ? undefined : (mediaId ?? undefined));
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
      <span
        ref={near.ref}
        className={cn(frame, "bg-image-backdrop")}
        data-slot="avatar"
      >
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
      ref={near.ref}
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

/**
 * Whether an element has come within a screen's height of the viewport. Always true when
 * `watch` is off or the browser has no IntersectionObserver.
 */
function useNearScreen(watch: boolean) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(
    !watch || typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (seen || !watch) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: "100% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [seen, watch]);
  return { ref, seen: seen || !watch };
}
