import { Medicines } from "../../medicines";
import { Assistance } from "../../aid";
import { Labs } from "../../labs";
import { Visits } from "../../consultations";
import { Blood } from "../../transfusions";
import { useState } from "react";
import { profile } from "../api";
import { useMedia } from "../../../shared/ui/Attachments";
import { Button } from "../../../shared/ui/button";
import type { Profile } from "../types";
import { Print } from "../print/Print";
import { badges, Details, History } from "./Details";
import { Gallery } from "./Gallery";
import { Editor, type Mode } from "./Editor";
export function File({
  initial,
  edit,
  start,
  select,
}: {
  initial: Profile;
  edit: boolean;
  start: (family?: string) => void;
  select: (v: string) => void;
}) {
  const [p, set] = useState(initial),
    [tab, choose] = useState("Overview"),
    [mode, open] = useState<Mode>();
  const [add, quick] = useState(false);
  const props = {
    p,
    add,
    close: () => quick(false),
    saved: async () => {
      set((await profile(p.patient.id)).data);
      quick(false);
    },
  };
  const c = p.patient,
    photo = useMedia(p.documents.find((x) => x.purpose === "photo")?.id);
  const action = (key: Mode, title: string) =>
    edit && (
      <Button variant="outline" onClick={() => open(key)}>
        {title}
      </Button>
    );
  return (
    <>
      <Button variant="ghost" onClick={() => select("")}>
        ← Recent registrations
      </Button>
      <section className="panel summary p-5">
        <div className="flex flex-wrap gap-4 items-center">
          {photo?.url ? (
            <img
              className="rounded-xl w-20 h-24 object-cover"
              src={photo.url}
              alt="Child photo"
            />
          ) : (
            <div className="avatar">{c.full_name.slice(0, 1)}</div>
          )}
          <div className="flex-1">
            <p className="kicker">
              {c.reg_no} · {c.lifecycle_status.replaceAll("_", " ")}
            </p>
            <h1>
              {c.full_name} · {c.blood_group}
            </h1>
            <p>
              {Math.floor(p.age_months / 12)} years {p.age_months % 12} months ·{" "}
              {c.phone}
            </p>
          </div>
          <p>
            Last Hb · {p.last_hb ?? "—"}
            <br />
            Next transfusion · {p.next_due ?? "—"}
            <br />
            Next visit · {p.next_checkup ?? "—"}
          </p>
        </div>
        {photo?.error && <p role="alert">{photo.error}</p>}
        <div className="flex flex-wrap gap-2 mt-3">
          {badges(p.support).map((x) => (
            <span className="badge" key={x}>
              {x}
            </span>
          ))}
          {p.warnings.map((x) => (
            <span className="badge warning" key={x}>
              {x}
            </span>
          ))}
        </div>
        <div className="flex gap-2 flex-wrap mt-3">
          {[
            ["transfusions", "Transfusions", "Transfusion"],
            ["labs", "Lab reports", "Lab report"],
            ["consultations", "Checkups", "Checkup"],
            ["medicines", "Medicines", "Medicine"],
            ["aid", "Financial aid", "Financial Aid"],
          ].map(
            ([m, t, n]) =>
              p.editable.includes(m) && (
                <Button
                  key={m}
                  onClick={() => {
                    open(undefined);
                    choose(t);
                    quick(true);
                  }}
                >
                  + {n}
                </Button>
              ),
          )}
        </div>
      </section>
      <div className="flex gap-2 my-4 flex-wrap">
        {[
          "Overview",
          "Medical history",
          ...(p.family ? ["Family & financials"] : []),
          ...(p.transfusions ? ["Transfusions"] : []),
          ...(p.reports ? ["Lab reports"] : []),
          ...(p.issues ? ["Medicines"] : []),
          ...(p.assistance ? ["Financial aid"] : []),
          ...(p.consultations ? ["Checkups"] : []),
          ...(p.family || p.documents.length ? ["Documents"] : []),
        ].map((n) => (
          <Button
            key={n}
            variant={tab === n ? "default" : "outline"}
            onClick={() => {
              choose(n);
              quick(false);
              open(undefined);
            }}
          >
            {n}
          </Button>
        ))}
      </div>
      {mode && (
        <Editor
          key={mode}
          mode={mode}
          p={p}
          close={() => open(undefined)}
          saved={async () => {
            set((await profile(c.id)).data);
            open(undefined);
          }}
        />
      )}
      <section className="panel p-5">
        {tab === "Medicines" ? (
          <Medicines key={String(add)} {...props} />
        ) : tab === "Financial aid" ? (
          <Assistance key={String(add)} {...props} />
        ) : tab === "Transfusions" ? (
          <Blood key={String(add)} {...props} />
        ) : tab === "Lab reports" ? (
          <Labs
            key={String(add)}
            {...props}
            view={(ids) => (
              <Gallery docs={p.documents.filter((d) => ids.includes(d.id))} />
            )}
          />
        ) : tab === "Checkups" ? (
          <Visits key={String(add)} {...props} />
        ) : tab === "Overview" ? (
          <>
            <div className="flex gap-2 flex-wrap mb-4">
              {action("support", "Update support status")}
              {action("lifecycle", "Change lifecycle")}
              {action("child", "Edit child details")}
            </div>
            <h3>{c.diagnosis}</h3>
            <p>
              {c.address}, {p.area}
            </p>
            <p>
              Status since {c.status_date} · {c.status_note}
            </p>
            <h3 className="mt-5">Linked siblings</h3>
            {p.siblings.map((r) => (
              <Button key={r.id} variant="ghost" onClick={() => select(r.id)}>
                {r.full_name}
              </Button>
            ))}
            {edit && (
              <Button onClick={() => start(c.family_id)}>Add sibling</Button>
            )}
            <h3 className="mt-5">Activity</h3>
            {p.activity.map((x, i) => (
              <div className="event" key={i}>
                {x.date} · {x.event} · {x.actor}
              </div>
            ))}
            <h3 className="mt-5">Support history</h3>
            <History items={p.history} />
          </>
        ) : tab === "Documents" ? (
          <>
            {action("documents", "Add documents")}
            <Gallery docs={p.documents} />
          </>
        ) : tab === "Medical history" ? (
          <>
            <Details record={c} />
            {action("child", "Edit child details")}
          </>
        ) : (
          p.family && (
            <>
              <Details record={p.family} />
              {action("family", "Edit shared household")}
            </>
          )
        )}
      </section>
      <Print
        blood={!!p.transfusions}
        id={c.id}
        photo={photo?.url}
        slip={!!p.family}
      />
    </>
  );
}
