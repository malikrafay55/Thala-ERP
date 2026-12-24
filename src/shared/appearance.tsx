import { useLayoutEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";
import { NativeSelect } from "./ui/native-select";
import { Button } from "./ui/button";

const choices = {
  font: ["Segoe UI", "Google Sans Flex"],
  weight: ["Regular", "Medium", "Bold"],
  size: ["Small", "Normal", "Large"],
} as const;
const defaults = { font: "Segoe UI", weight: "Regular", size: "Normal" };
type Preferences = typeof defaults;
const fields = Object.keys(defaults) as (keyof Preferences)[];
const labels = { font: "Font", weight: "Weight", size: "Text size" };

function read(key: string) {
  const pref = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    for (const field of fields)
      if (choices[field].some((value) => value === saved?.[field]))
        pref[field] = saved[field];
  } catch {
    /* Missing or unavailable browser storage. */
  }
  return pref;
}

// Shell remounts on account changes. Portals share these root variables.
export function useAppearance(userId: string) {
  const key = "thalas-appearance:" + userId;
  const [pref, setPref] = useState(() => read(key));
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.font = pref.font;
    root.dataset.weight = pref.weight;
    root.dataset.size = pref.size;
    return () => {
      delete root.dataset.font;
      delete root.dataset.weight;
      delete root.dataset.size;
    };
  }, [pref]);
  function change(next: Preferences) {
    setPref(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* Session only. */
    }
  }
  return { pref, change };
}

export function Appearance({
  open,
  onOpenChange,
  pref,
  change,
}: ReturnType<typeof useAppearance> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Appearance</DialogTitle>
          <DialogDescription>
            These choices apply to your account on this computer. Printed pages
            stay the same.
          </DialogDescription>
        </DialogHeader>
        {fields.map((field) => (
          <label key={field} className="grid gap-2 text-sm">
            {labels[field]}
            <NativeSelect
              aria-label={labels[field]}
              value={pref[field]}
              onChange={(e) => change({ ...pref, [field]: e.target.value })}
            >
              {choices[field].map((value) => (
                <option key={value}>{value}</option>
              ))}
            </NativeSelect>
          </label>
        ))}
        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="outline" onClick={() => change(defaults)}>
            Use defaults
          </Button>
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
