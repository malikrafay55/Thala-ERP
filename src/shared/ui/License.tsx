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
export function Seal() {
  const brand = useBrand();
  return brand?.logo_url ? (
    <img
      className="w-12 h-12 inline-block object-contain"
      alt="Organization logo"
      src={window.__CLINIC__?.url + brand.logo_url}
    />
  ) : null;
}
