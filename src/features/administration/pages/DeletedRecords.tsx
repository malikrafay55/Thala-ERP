import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import type { DeletedRecord } from "../../../shared/api/generated";
import { Button } from "../../../shared/ui/button";
import { useEmergency } from "../../../shared/ui/License";
import { deletedRecords, restoreRecord } from "../api";

const kinds: Record<string, string> = {
  patient: "Child",
  blood_donor: "Blood donor",
  financial_donor: "NGO donor",
};

/** Administration → Deleted Records: archived children and donors, restorable by Super Admin. */
export function DeletedRecords({ superAdmin }: { superAdmin: boolean }) {
  const emergency = useEmergency(),
    [rows, setRows] = useState<DeletedRecord[]>(),
    [filter, setFilter] = useState(""),
    [busy, setBusy] = useState(""),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const load = () =>
    deletedRecords()
      .then((r) => setRows(r.data))
      .catch((e) => setError(e.message));
  useEffect(() => {
    void load();
  }, []);
  const shown = (rows ?? []).filter((r) => !filter || r.kind === filter);
  return (
    <>
      <h1>Deleted Records</h1>
      <p>
        Children and donors removed with a reason. They no longer appear in
        lists, search, alerts, blood demand or the area map. Posted donations
        and vouchers are never changed.
        {superAdmin
          ? " Restore puts a record back exactly as it was."
          : " Only a Super Admin can restore."}
      </p>
      <div className="toolbar">
        <label className="w-56">
          Show
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All deleted records</option>
            <option value="patient">Children</option>
            <option value="blood_donor">Blood donors</option>
            <option value="financial_donor">NGO donors</option>
          </select>
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      {rows && !shown.length && (
        <div className="panel empty-state">
          <h3>Nothing here</h3>
          <p>No deleted records{filter ? " of this kind" : ""}.</p>
        </div>
      )}
      {shown.length > 0 && (
        <div className="panel table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Record</th>
                <th scope="col">Type</th>
                <th scope="col">Area</th>
                <th scope="col">Deleted</th>
                <th scope="col">Deleted by</th>
                <th scope="col">Reason</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.kind + r.id}>
                  <td>
                    <strong>{r.name}</strong>
                    <small className="block">{r.detail}</small>
                  </td>
                  <td>{kinds[r.kind] ?? r.kind}</td>
                  <td>{r.area ?? "—"}</td>
                  <td>{new Date(r.deleted_at).toLocaleString()}</td>
                  <td>{r.deleted_by ?? "—"}</td>
                  <td className="reason">{r.reason ?? "—"}</td>
                  <td className="text-right">
                    {superAdmin && (
                      <Button
                        variant="outline"
                        disabled={!!busy || emergency}
                        title={
                          emergency
                            ? "Unavailable in read-only emergency mode"
                            : undefined
                        }
                        onClick={async () => {
                          setBusy(r.id);
                          setError("");
                          setMessage("");
                          try {
                            await restoreRecord(r);
                            setMessage(`${r.name} was restored.`);
                            await load();
                          } catch (e) {
                            setError((e as Error).message);
                          } finally {
                            setBusy("");
                          }
                        }}
                      >
                        <RotateCcw size={15} aria-hidden />
                        {busy === r.id ? "Restoring…" : "Restore"}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
