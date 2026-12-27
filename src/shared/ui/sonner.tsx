import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useTheme } from "@/shared/theme";
import { Toaster as Sonner, type ToasterProps } from "sonner";

const Toaster = ({ ...props }: ToasterProps) => {
  const { resolved } = useTheme();

  return (
    <Sonner
      theme={resolved}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
          // 380 px: room for a name and a date, and little more of the page covered than Sonner's 356 px.
          "--width": "380px",
        } as React.CSSProperties
      }
      toastOptions={{
        // Sonner's own rules outrank utility classes, hence the "!" on each one.
        classNames: {
          // Room on the right for the close button, which sits inside the card.
          toast: "pr-10!",
          // An action (Open, Change) looks like the app's outline button, not a black fill.
          actionButton:
            "h-7! rounded-md! border! border-border! bg-card! px-2.5! text-sm! font-medium! text-foreground! shadow-xs! hover:bg-accent! dark:border-input! dark:bg-input/30! dark:hover:bg-input/50!",
          closeButton:
            "top-2! right-2! left-auto! transform-none! border-0! bg-transparent! text-muted-foreground! hover:bg-accent! hover:text-foreground!",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
