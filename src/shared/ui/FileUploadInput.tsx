import type { ComponentProps } from "react";

export function FileUploadInput(props: ComponentProps<"input">) {
  return <input {...props} className="upload-control" type="file" />;
}
