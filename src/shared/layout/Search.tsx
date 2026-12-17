import type { PatientHit } from "../api/generated";
import { Search as Icon } from "lucide-react";
import { useState, useEffect } from "react";
import { request } from "../api/client";
export function Search({ allowed }: { allowed: boolean }) {
  const [hits, show] = useState<PatientHit[]>([]);
  const [q, setQ] = useState(""),
    [msg, setMsg] = useState("");
  useEffect(() => {
    setMsg("");
    show([]);
    if (!q.trim() || !allowed) return;
    let active = true;
    const timer = setTimeout(
      () =>
        request<PatientHit[]>("/patients?q=" + encodeURIComponent(q))
          .then(({ data }) => {
            if (active && data.length) {
              show(data);
              return;
            }
            if (active) setMsg("No patient records found");
          })
          .catch(() => {
            if (active) setMsg("Search unavailable");
          }),
      250,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [q, allowed]);
  return (
    <div className="search">
      <Icon size={18} />
      <input
        aria-label="Search patients"
        disabled={!allowed}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setQ("");
        }}
        placeholder={
          allowed
            ? "Search by Reg #, child, father or phone"
            : "Patient search restricted"
        }
      />
      {hits.length > 0 && (
        <span className="max-h-80 overflow-auto">
          {hits.map((x) => (
            <button
              key={x.id}
              className="block p-2 text-left hover:bg-teal-50 w-full"
              onClick={() => {
                window.dispatchEvent(
                  new CustomEvent("open-patient", { detail: x.id }),
                );
                setQ("");
              }}
            >
              <strong className="block">
                {x.full_name} ({x.reg_no})
              </strong>
              <small className="block text-slate-600">
                Father {x.father_name}. {x.area}
              </small>
            </button>
          ))}
        </span>
      )}
      {msg && <span role="status">{msg}</span>}
    </div>
  );
}
