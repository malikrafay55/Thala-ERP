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
import { Trash2 } from "lucide-react";
import { ArchiveDialog } from "../../../shared/components/ArchiveDialog";
import { archive } from "../api";
import { GroupBadge, LifecycleBadge } from "../../../shared/ui/Badges";
export function File({
  initial,
  edit,
  remove,
  start,
  select,
  removed,
  visit = false,
}: {
  initial: Profile;
  /** Open on the Transfusions tab with the new transfusion form showing. */
  visit?: boolean;
  edit: boolean;
  remove: boolean;
  start: (family?: string) => void;
  select: (v: string) => void;
  removed: () => void;
}) {
  const recording =
    visit &&
    !!initial.transfusions &&
    initial.editable.includes("transfusions");
  const [p, set] = useState(initial),
    [tab, choose] = useState(recording ? "Transfusions" : "Overview"),
    [mode, open] = useState<Mode>(),
    [deleting, setDeleting] = useState(false);
  const [add, quick] = useState(recording);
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
      <section className="panel summary p-5">
        <div className="flex flex-wrap gap-4 items-center">
          {photo?.url ? (
            <img
              className="rounded-xl w-20 h-24 object-cover"
              src={photo.url}
              alt="Child photo"
            />
          ) : (
            <div className="avatar" aria-hidden>
              {c.full_name.slice(0, 1)}
            </div>
          )}
          <div className="flex-1 min-w-0">
            <div className="identity-line">
              <span className="reg">{c.reg_no}</span>
              <LifecycleBadge status={c.lifecycle_status} />
              <GroupBadge group={c.blood_group} />
            </div>
            <h1>{c.full_name}</h1>
            <p>
              {Math.floor(p.age_months / 12)} years {p.age_months % 12} months,{" "}
              {c.phone}
              <br />
              {p.area}
            </p>
          </div>
          <dl className="vitals">
            <div>
              <dt>Last Lab Hb</dt>
              <dd>
                {[...(p.reports ?? [])]
                  .sort((a, b) => b.test_date.localeCompare(a.test_date))
                  .flatMap((r) =>
                    r.values.filter((v) =>
                      p.metrics.some(
                        (m) =>
                          m.id === v.metric_id &&
                          m.name.toLowerCase() === "hb" &&
                          m.unit === "g/dL" &&
                          p.categories.some(
                            (t) => t.id === m.test_type_id && t.name === "CBC",
                          ),
                      ),
                    ),
                  )[0]?.value ?? "Not recorded"}
              </dd>
            </div>
            <div>
              <dt>Last Pre-Tx Hb</dt>
              <dd>{p.last_hb ?? "Not recorded"}</dd>
            </div>
            <div>
              <dt>Next transfusion</dt>
              <dd>{p.next_due ?? "Not recorded"}</dd>
            </div>
            <div>
              <dt>Next visit</dt>
              <dd>{p.next_checkup ?? "Not recorded"}</dd>
            </div>
          </dl>
          {remove && (
            <Button variant="subtleDanger" onClick={() => setDeleting(true)}>
              <Trash2 size={15} aria-hidden />
              Delete
            </Button>
          )}
        </div>
        {photo?.error && <p role="alert">{photo.error}</p>}
        <div className="flex flex-wrap gap-2 mt-3">
          {badges(p.support).map((x) => (
            <span className="badge" key={x}>
              {x}
            </span>
          ))}
          {!p.warnings.some((x) => x.startsWith("Allergies:")) && (
            <span className="badge muted">
              Allergies:{" "}
              {["none", "nil"].includes(c.allergies?.trim().toLowerCase() ?? "")
                ? "No known allergies"
                : "Not recorded"}
            </span>
          )}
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
              Status since {c.status_date}
              {c.status_note ? `: ${c.status_note}` : ""}
            </p>
            <h3 className="mt-5">Linked siblings</h3>
            {p.siblings.map((r) => (
              <Button key={r.id} variant="outline" onClick={() => select(r.id)}>
                {r.full_name}
              </Button>
            ))}
            {edit && (
              <Button onClick={() => start(c.family_id)}>Add sibling</Button>
            )}
            <h3 className="mt-5">Activity</h3>
            {p.activity.map((x, i) => (
              <div className="event" key={i}>
                {x.date}: {x.event} by {x.actor}
              </div>
            ))}
            <h3 className="mt-5">Support history</h3>
            <History items={p.history} />
          </>
        ) : tab === "Documents" ? (
          <>
            {action("documents", "Add documents")}
            <Gallery profile={p} docs={p.documents} />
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
      {deleting && (
        <ArchiveDialog
          title="Delete child record"
          subject={`${c.full_name} (${c.reg_no})`}
          close={() => setDeleting(false)}
          confirm={async (reason) => {
            await archive(c.id, c.updated_at, reason);
            removed();
          }}
        />
      )}
      <Print
        blood={!!p.transfusions}
        id={c.id}
        photo={photo?.url}
        slip={!!p.family}
      />
    </>
  );
}
