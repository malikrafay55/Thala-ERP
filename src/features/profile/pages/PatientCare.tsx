import { File } from "../components/File";
import { useEffect, useState } from "react";
import type { Profile, PatientHit } from "../types";
import { profile, search } from "../api";
import { Button } from "../../../shared/ui/button";
export function PatientCare({
  id,
  select,
  edit,
  start,
}: {
  id: string;
  select: (v: string) => void;
  edit: boolean;
  start: (family?: string) => void;
}) {
  const [p, set] = useState<Profile>(),
    [rows, list] = useState<PatientHit[]>([]),
    [error, fail] = useState(""),
    [tab, choose] = useState("Overview");
  useEffect(() => {
    let active = true;
    set(undefined);
    fail("");
    choose("Overview");
    if (id)
      profile(id)
        .then((r) => {
          if (active) set(r.data);
        })
        .catch((e) => fail(e.message));
    else
      search("")
        .then((r) => {
          if (active) list(r.data);
        })
        .catch((e) => fail(e.message));
    return () => {
      active = false;
    };
  }, [id]);
  if (error) return <p role="alert">{error}</p>;
  if (!id)
    return (
      <>
        <p className="kicker">PATIENT CARE</p>
        <div className="flex justify-between flex-wrap">
          <h1>Recent registrations</h1>
          {edit && <Button onClick={() => start()}>Register child</Button>}
        </div>
        <div className="panel mt-6">
          {!rows.length && <p className="p-6">No children registered yet.</p>}
          {rows.map((r) => (
            <button
              key={r.id}
              className="line w-full hover:bg-teal-50"
              onClick={() => select(r.id)}
            >
              <strong>{r.reg_no}</strong>
              <span>{r.full_name}</span>
              {r.blood_group}
            </button>
          ))}
        </div>
      </>
    );
  if (!p) return <p>Loading profile…</p>;
  return <File initial={p} edit={edit} start={start} select={select} />;
}
