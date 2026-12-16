import { useState } from "react";
import { Locations } from "../../features/locations";
import { Dashboard } from "../../features/dashboard";
import { Donors } from "../../features/blood_donors";
import { Board } from "../../features/demand";
import { Queues } from "../../features/alerts";
import { type Access, can, edit } from "../ui/Operations";
import { Button } from "../ui/button";
export function Planning({ p }: { p: Access }) {
  const buttons = [
    ["locations", "Locations"],
    ["blood_donors", "Blood donors"],
    ["demand", "Blood demand"],
    ["alerts", "Alerts"],
    ["dashboard", "Dashboard"],
  ].filter(([k]) => can(p, k));
  const [tab, choose] = useState(buttons[0]?.[0]);
  return (
    <>
      <div className="flex gap-2 mb-4 flex-wrap">
        {buttons.map(([k, label]) => (
          <Button
            variant={tab === k ? "default" : "outline"}
            key={k}
            onClick={() => choose(k)}
          >
            {label}
          </Button>
        ))}
      </div>
      {tab === "locations" ? (
        <Locations edit={edit(p, "locations")} />
      ) : tab === "blood_donors" ? (
        <Donors p={p} />
      ) : tab === "demand" ? (
        <Board p={p} />
      ) : tab === "alerts" ? (
        <Queues p={p} />
      ) : tab === "dashboard" ? (
        <Dashboard p={p} />
      ) : null}
    </>
  );
}
