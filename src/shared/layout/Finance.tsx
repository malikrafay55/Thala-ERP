import { useState } from "react";
import { Button } from "../ui/button";
import { type Access, can, edit } from "../ui/Operations";
import { Ledger, PaymentSetup } from "../../features/accounting";
import { Giving } from "../../features/donations";
import { Team, AttendanceGrid, Payroll } from "../../features/hr";
export function Finance({ p }: { p: Access }) {
  const hr = edit(p, "hr");
  const tabs = [
    [
      "Payment setup",
      "accounting",
      <PaymentSetup edit={edit(p, "accounting")} />,
    ],
    ["Cash book", "accounting", <Ledger p={p} />],
    ["Donations", "donations", <Giving write={edit(p, "donations")} />],
    ["Staff", "hr", <Team write={hr} />],
    ["Attendance", "hr", <AttendanceGrid write={hr} />],
    ["Payroll", "hr", <Payroll write={hr} />],
  ] as const;
  const allowed = tabs.filter((t) => can(p, t[1])),
    [tab, set] = useState<string>();
  return (
    <>
      <div className="flex flex-wrap gap-2 mb-5">
        {allowed.map(([name]) => (
          <Button
            key={name}
            variant={name === (tab ?? allowed[0]?.[0]) ? "default" : "outline"}
            onClick={() => set(name)}
          >
            {name}
          </Button>
        ))}
      </div>
      {(allowed.find((t) => t[0] === tab) ?? allowed[0])?.[2]}
    </>
  );
}
