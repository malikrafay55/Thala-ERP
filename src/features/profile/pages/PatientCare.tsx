import { File } from "../components/File";
import { useEffect, useRef, useState } from "react";
import { Eye, Trash2, UserPlus } from "lucide-react";
import type { Profile, PatientHit } from "../types";
import { archive, directory, DIRECTORY_QUERY_MAX, profile } from "../api";
import { ApiError } from "../../../shared/api/client";
import { Button } from "../../../shared/ui/button";
import { ArchiveDialog } from "../../../shared/components/ArchiveDialog";
import { useEmergency } from "../../../shared/ui/License";
import { GroupBadge, LifecycleBadge } from "../../../shared/ui/Badges";

const packages: [keyof PatientHit, string][] = [
  ["free_medicines", "Medicines"],
  ["free_lab_tests", "Lab Tests"],
  ["blood_transfusion_support", "Transfusion"],
  ["financial_assistance", "Financial Aid"],
];

/** Patients: the directory (landing screen) or one child's unified profile. */
export function PatientCare({
  id,
  select,
  edit,
  remove,
  start,
  title,
}: {
  id: string;
  select: (v: string) => void;
  edit: boolean;
  /** Full void on registration or Super Admin: may delete (archive) a child. */
  remove: boolean;
  start: (family?: string) => void;
  title: (t: string) => void;
}) {
  const generation = useRef(0);
  const emergency = useEmergency(),
    [p, set] = useState<Profile>(),
    [rows, list] = useState<PatientHit[]>(),
    [next, setNext] = useState<string | null>(null),
    [q, setQ] = useState(""),
    [error, fail] = useState(""),
    [notice, tell] = useState(""),
    [target, setTarget] = useState<PatientHit>(),
    [tick, refresh] = useState(0);
  useEffect(() => {
    if (!id) return;
    let active = true;
    set(undefined);
    fail("");
    profile(id)
      .then((r) => {
        if (!active) return;
        set(r.data);
        title(`${r.data.patient.full_name} (${r.data.patient.reg_no})`);
      })
      .catch((e) => active && fail(e.message));
    return () => {
      active = false;
    };
  }, [id]);
  useEffect(() => {
    generation.current++;
    setNext(null);
    if (id) return;
    let active = true;
    // A newer query or leaving the list cancels the lookup still in flight.
    const lookup = new AbortController();
    const timer = setTimeout(
      () =>
        directory(q.trim(), null, lookup.signal)
          .then((r) => {
            if (!active) return;
            list(r.data);
            setNext(r.meta.next_cursor);
          })
          .catch((e) => active && fail(e.message)),
      q ? 250 : 0,
    );
    return () => {
      active = false;
      generation.current++;
      clearTimeout(timer);
      lookup.abort();
    };
  }, [id, q, tick]);
  if (error) return <p role="alert">{error}</p>;
  if (id) {
    if (!p) return <p>Loading profile…</p>;
    return (
      <File
        initial={p}
        edit={edit}
        remove={remove && !emergency}
        start={start}
        select={select}
        removed={() => select("")}
      />
    );
  }
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Patients</h1>
          <p>
            Every registered child. Search by registration number, name, father,
            phone or village.
          </p>
        </div>
        {edit && !emergency && (
          <Button onClick={() => start()}>
            <UserPlus size={17} aria-hidden />
            Register Child
          </Button>
        )}
      </div>
      <div className="toolbar">
        <label className="grow">
          Filter patient list
          <input
            type="search"
            value={q}
            placeholder="REG-2026-0001, child, father, phone or village"
            maxLength={DIRECTORY_QUERY_MAX}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
      </div>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {rows && !rows.length && (
        <div className="panel empty-state">
          <h3>{q ? "No matching children" : "No children registered yet"}</h3>
          <p>
            {q
              ? "Check the spelling or search by registration number or phone."
              : "Registered children appear here with their area, status and next transfusion."}
          </p>
          {edit && !q && !emergency && (
            <Button onClick={() => start()}>Register Child</Button>
          )}
        </div>
      )}
      {!!rows?.length && (
        <div className="panel table-wrap">
          <table className="data patients">
            <thead>
              <tr>
                <th scope="col">Reg #</th>
                <th scope="col">Name</th>
                <th scope="col">Blood Group</th>
                <th scope="col">Village / Tehsil</th>
                <th scope="col">Status</th>
                <th scope="col">Support</th>
                <th scope="col">Next Transfusion</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="nowrap">
                    <button className="link" onClick={() => select(r.id)}>
                      {r.reg_no}
                    </button>
                  </td>
                  <td>
                    <strong>{r.full_name}</strong>
                    <small className="block">Father {r.father_name}</small>
                  </td>
                  <td>
                    <GroupBadge group={r.blood_group} />
                  </td>
                  <td>{r.area}</td>
                  <td>
                    <LifecycleBadge status={r.lifecycle_status} />
                  </td>
                  <td>
                    <div className="pills">
                      {packages
                        .filter(([k]) => r[k] === true)
                        .map(([k, label]) => (
                          <span className="pill" key={k}>
                            {label}
                          </span>
                        ))}
                    </div>
                  </td>
                  <td className="nowrap">{r.next_due ?? "—"}</td>
                  <td className="actions">
                    <Button variant="outline" onClick={() => select(r.id)}>
                      <Eye size={15} aria-hidden />
                      View
                    </Button>
                    {remove && !emergency && (
                      <Button
                        variant="subtleDanger"
                        aria-label={"Delete " + r.full_name}
                        onClick={() => setTarget(r)}
                      >
                        <Trash2 size={15} aria-hidden />
                        Delete
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {next && (
            <div className="p-4">
              <Button
                variant="outline"
                onClick={() => {
                  const page = ++generation.current;
                  void directory(q.trim(), next)
                    .then((r) => {
                      if (page !== generation.current) return;
                      list((prev) => [...(prev ?? []), ...r.data]);
                      setNext(r.meta.next_cursor);
                    })
                    .catch((e) => {
                      if (page !== generation.current) return;
                      // A cursor from before a restart: reload the first page.
                      if (e instanceof ApiError && e.code === "STALE_CURSOR")
                        refresh((n) => n + 1);
                      else fail(e.message);
                    });
                }}
              >
                Load more
              </Button>
            </div>
          )}
        </div>
      )}
      {target && (
        <ArchiveDialog
          title="Delete child record"
          subject={`${target.full_name} (${target.reg_no})`}
          close={() => setTarget(undefined)}
          confirm={async (reason) => {
            await archive(target.id, target.updated_at, reason);
            tell(
              `${target.full_name} (${target.reg_no}) was deleted. A Super Admin can restore it from Deleted Records.`,
            );
            setTarget(undefined);
            refresh((n) => n + 1);
          }}
        />
      )}
    </>
  );
}
