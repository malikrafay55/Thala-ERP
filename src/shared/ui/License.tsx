import { createContext, useContext, useEffect, useState } from "react";
import { request } from "../api/client";
import type { License } from "../api/generated";
export const Mode = createContext("active");
export const useEmergency = () => useContext(Mode) === "emergency";
export function useBrand() {
  const [brand, set] =
    useState<Pick<License, "organization" | "logo_url" | "mode">>();
  useEffect(() => {
    void request<License>("/branding")
      .then((r) => set(r.data))
      .catch(() => {});
  }, []);
  return brand;
}
/** Object URL of the clinic logo from branding, or undefined while loading or when none is set. */
export function useLogo() {
  const brand = useBrand();
  const [image, show] = useState<string>();
  useEffect(() => {
    if (brand?.logo_url !== "/branding/logo") return;
    const controller = new AbortController();
    let url: string | undefined;
    void fetch(window.__CLINIC__!.url + brand.logo_url, {
      signal: controller.signal,
      cache: "no-store",
      redirect: "error",
    })
      .then(async (response) => {
        if (!response.ok) return;
        const blob = await response.blob();
        if (controller.signal.aborted || blob.type !== "image/png") return;
        url = URL.createObjectURL(blob);
        show(url);
      })
      .catch(() => {});
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [brand?.logo_url]);
  return image && brand?.logo_url ? image : undefined;
}
export function Seal({ className = "w-12 h-12" }: { className?: string }) {
  const image = useLogo();
  return image ? (
    <img
      className={className + " inline-block shrink-0 object-contain"}
      alt="Organization logo"
      src={image}
    />
  ) : null;
}
