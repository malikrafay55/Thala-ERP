import { Seal, useBrand } from "../../../shared/ui/License";

/** Thalas drop mark, used when the clinic has not uploaded its own logo. */
function ThalasMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <path
        d="M16 3c4.6 6.1 9 11.1 9 16.2A9 9 0 0 1 7 19.2C7 14.1 11.4 9.1 16 3Z"
        fill="var(--primary)"
      />
      <path
        d="M10.5 19.5h3l1.6-3.2 2.4 6 1.6-2.8h2.4"
        fill="none"
        stroke="var(--primary-foreground)"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Clinic logo and name for the sidebar and the sign-in screen. The logo is the
 * PNG uploaded under Backups and licence; without one the Thalas mark shows.
 */
export function Brand() {
  const brand = useBrand();
  const logo = brand?.logo_url ? (
    <Seal className="size-9 group-data-[collapsible=icon]:size-8" />
  ) : (
    <ThalasMark className="size-9 shrink-0 group-data-[collapsible=icon]:size-8" />
  );
  return (
    <div className="flex items-center gap-2.5 group-data-[collapsible=icon]:justify-center">
      {logo}
      <div className="min-w-0 group-data-[collapsible=icon]:hidden">
        <div
          className="line-clamp-2 text-body leading-tight font-semibold break-words"
          title={brand?.organization || undefined}
        >
          {brand?.organization || "Thalas"}
        </div>
        {/* The product name once: under the clinic's own name, unless that name already has it. */}
        {!/\bthalas\b/i.test(brand?.organization ?? "") ? (
          <div className="truncate text-caption text-muted-foreground">
            Thalas
          </div>
        ) : (
          !brand?.organization && (
            <div className="truncate text-caption text-muted-foreground">
              NGO operations
            </div>
          )
        )}
      </div>
    </div>
  );
}
