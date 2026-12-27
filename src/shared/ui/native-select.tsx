import type { ComponentProps } from "react";
import { ChevronDown } from "lucide-react";
import { minusOption } from "../format/text";
import { cn } from "./utils";

/**
 * A native select drawn like the shadcn inputs. It keeps the browser's own keyboard and
 * screen reader behaviour, and forms and tests can read it by name. A typed "-" moves a blood
 * group from "B+" to "B−", which the browser's own type-to-select cannot reach.
 */
export function NativeSelect({
  className,
  children,
  onKeyDown,
  ...props
}: ComponentProps<"select">) {
  return (
    <div className={cn("relative min-w-0", className)}>
      <select
        className="h-9 w-full min-w-0 appearance-none rounded-md border border-input bg-card py-1 pr-9 pl-3 text-sm text-foreground shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30"
        {...props}
        onKeyDown={(e) => {
          onKeyDown?.(e);
          if (e.defaultPrevented || (e.key !== "-" && e.key !== "Subtract"))
            return;
          const el = e.currentTarget;
          const next = minusOption(
            el.value,
            Array.from(el.options, (o) => o.value),
          );
          if (!next) return;
          e.preventDefault();
          el.value = next;
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  );
}
