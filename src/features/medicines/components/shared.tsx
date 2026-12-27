import { Input } from "@/shared/ui/input";
import { useEffect, useState } from "react";
import type { Medicine, Stock } from "../../../shared/api/generated";
import { inventory } from "../api";
import { spaceUnits } from "../../../shared/format";
/** Helpers shared by the stock screen and the profile's medicine issue form. */
export type Item = Medicine & Stock;
export const strength = (m: Medicine) =>
  m.strength.trim().toUpperCase() === "N/A"
    ? ""
    : spaceUnits(m.strength.trim());
export const label = (m: Medicine) =>
  [m.name, strength(m)].filter(Boolean).join(" ") +
  (m.unit ? " (" + m.unit + ")" : "");
export const source = (s: string) =>
  s === "in_kind"
    ? "Donated in-kind"
    : s === "purchased"
      ? "Purchased"
      : s === "general"
        ? "General"
        : "Zakat";
export function whole(
  name: string,
  title: string,
  value?: number,
  min = 1,
  max = 2147483647,
) {
  return (
    <label>
      {title}
      <Input
        name={name}
        defaultValue={value}
        required
        type="number"
        step={1}
        min={min}
        max={max}
      />
    </label>
  );
}
export function useItems() {
  const [rows, set] = useState<Item[]>(),
    [error, fail] = useState(""),
    [version, bump] = useState(0);
  useEffect(() => {
    let alive = true;
    fail("");
    inventory()
      .then((r) => {
        if (alive) set(r);
      })
      .catch((e) => {
        if (alive) fail(e.message);
      });
    return () => {
      alive = false;
    };
  }, [version]);
  return { rows, error, refresh: () => bump((n) => n + 1) };
}
