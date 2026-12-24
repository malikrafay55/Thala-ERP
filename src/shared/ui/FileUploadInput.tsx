import type { ComponentProps } from "react";

export function FileUploadInput(props: ComponentProps<"input">) {
  return (
    <input
      {...props}
      className="w-full text-transparent file:cursor-pointer file:rounded-md file:bg-accent file:px-3 file:py-2 file:text-primary"
      type="file"
    />
  );
}
