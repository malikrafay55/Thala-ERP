import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The five-step type scale in index.css (text-caption to text-display) is a font size. Without
// this, tailwind-merge reads `text-lead` as a text colour and drops the colour beside it, such as
// a filled button's `text-primary-foreground`.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: ["caption", "body", "lead", "title", "display"] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
