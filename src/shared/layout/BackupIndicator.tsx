import { HardDrive, Cloud } from "lucide-react";
import { useEffect, useState } from "react";
import { request } from "../api/client";
import type { BackupStatus } from "../api/generated";
export function BackupIndicator() {
  const [data, set] = useState<BackupStatus>();
  useEffect(() => {
    let live = true;
    const poll = () =>
      request<BackupStatus>("/backup/status")
        .then((x) => {
          if (live) set(x.data);
        })
        .catch(() => set(undefined));
    void poll();
    const t = setInterval(poll, 10000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);
  function status(color?: string, at?: string | null, enabled = true) {
    const date = at ? new Date(at) : null;
    return (
      <b
        className={
          color === "red"
            ? "text-red-700"
            : color === "amber"
              ? "text-amber-700"
              : color === "green"
                ? "text-teal-800"
                : ""
        }
        title={date?.toLocaleString()}
      >
        {!data
          ? "Unavailable"
          : !enabled
            ? "Off"
            : !date
              ? "Never"
              : color === "red"
                ? "7d+ overdue"
                : color === "amber"
                  ? "3d+ overdue"
                  : date.toDateString() === new Date().toDateString()
                    ? "Today"
                    : date.toLocaleDateString()}
      </b>
    );
  }
  return (
    <div className="backups">
      <span>
        <HardDrive size={15} />
        Local · {status(data?.local_color, data?.local_at)}
      </span>
      <span>
        <Cloud size={15} />
        Cloud ·{" "}
        {status(
          data?.cloud_color,
          data?.cloud_at,
          data?.cloud_configured || data?.sync_configured,
        )}
        {data?.pending ? " · " + data.pending + " pending" : ""}
      </span>
    </div>
  );
}
