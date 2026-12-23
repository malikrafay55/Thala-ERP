import {
  useId,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "./input";
import { cn } from "./utils";

/**
 * A password box with a button that shows or hides what was typed, and a plain warning
 * under it while Caps Lock is on. `className` sizes the whole field (for example max-w-xs);
 * `inputClassName` goes to the box itself (for example h-10).
 */
export function PasswordInput({
  className,
  inputClassName,
  onKeyDown,
  onKeyUp,
  onBlur,
  "aria-describedby": describedBy,
  ...props
}: Omit<ComponentProps<"input">, "type"> & { inputClassName?: string }) {
  const [shown, show] = useState(false),
    [caps, setCaps] = useState(false);
  const capsId = useId();
  const check = (e: KeyboardEvent<HTMLInputElement>) =>
    setCaps(!!e.getModifierState?.("CapsLock"));
  return (
    <div className={cn("grid w-full gap-1", className)}>
      <div className="relative">
        <Input
          {...props}
          type={shown ? "text" : "password"}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className={cn("pr-11", inputClassName)}
          aria-describedby={
            [describedBy, caps ? capsId : ""].filter(Boolean).join(" ") ||
            undefined
          }
          onKeyDown={(e) => {
            check(e);
            onKeyDown?.(e);
          }}
          onKeyUp={(e) => {
            check(e);
            onKeyUp?.(e);
          }}
          onBlur={(e) => {
            setCaps(false);
            onBlur?.(e);
          }}
        />
        <button
          type="button"
          aria-label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
          title={shown ? "Hide password" : "Show password"}
          onClick={() => show((v) => !v)}
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {shown ? (
            <EyeOff className="size-4" aria-hidden />
          ) : (
            <Eye className="size-4" aria-hidden />
          )}
        </button>
      </div>
      {caps && (
        <p
          id={capsId}
          role="status"
          className="text-caption font-medium text-warn"
          data-caps-warning
        >
          Caps Lock is on.
        </p>
      )}
    </div>
  );
}
