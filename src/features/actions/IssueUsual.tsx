import { useEffect, useState } from "react";
import type {
  IssueInput,
  IssueUsual as IssueUsualInput,
  Profile,
  Stock,
  UsualMedicine,
} from "../../shared/api/generated";
import { request } from "../../shared/api/client";
import { formatDate, plural, spaceUnits } from "../../shared/format";
import { Button } from "../../shared/ui/button";
import { field, today, val } from "../../shared/ui/Care";
import { FormSheet } from "../../shared/ui/FormSheet";
import { FundWarning } from "../../shared/ui/FundWarning";
import { NativeSelect } from "../../shared/ui/native-select";
import { recordToast } from "../../shared/ui/recordToast";
import { profile as loadProfile } from "../profile/api";
import { source, whole } from "../medicines/components/shared";

type Line = UsualMedicine & { key: string };

/**
 * Issue usual medicines: the child's last dose of each medicine, prefilled with the batch that
 * expires soonest. Every line can be changed or left out; one Save issues them all together, or
 * none if stock ran short in the meantime.
 */
export function IssueUsual({
  patient,
  close,
}: {
  patient: string;
  close: () => void;
}) {
  const [p, setProfile] = useState<Profile>();
  const [lines, setLines] = useState<Line[]>();
  const [stock, setStock] = useState<Stock[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    Promise.all([
      loadProfile(patient),
      request<UsualMedicine[]>("/patients/" + patient + "/usual-medicines"),
      request<Stock[]>("/stock"),
    ])
      .then(([pr, usual, st]) => {
        if (!live) return;
        setProfile(pr.data);
        setStock(st.data);
        setLines(usual.data.map((x) => ({ ...x, key: crypto.randomUUID() })));
      })
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [patient]);
  const name = p?.patient.full_name ?? "";
  const day = today();
  const available = (x: Line) =>
    stock
      .find((s) => s.medicine_id === x.medicine_id)
      ?.batches.filter((b) => b.remaining > 0 && b.expires_on >= day) ?? [];
  const usable = (lines ?? []).filter((x) => available(x).length > 0);

  async function save(f: FormData) {
    if (!usable.length)
      throw Error("None of these medicines is in stock. Receive stock first.");
    const items: IssueInput[] = usable.map((x) => {
      const funding = val(f, "funding:" + x.key);
      return {
        patient_id: patient,
        issued_on: val(f, "issued_on"),
        batch_id: val(f, "batch:" + x.key),
        quantity: Number(val(f, "quantity:" + x.key)),
        duration_days: Number(val(f, "duration:" + x.key)),
        dosage: val(f, "dosage:" + x.key),
        funding,
        zakat_reason:
          funding === "zakat" ? val(f, "zakat:" + x.key) || null : null,
      };
    });
    await request(
      "/patients/" + patient + "/usual-medicines",
      "POST",
      { items } satisfies IssueUsualInput,
      undefined,
      val(f, "submission_id"),
    );
    close();
    recordToast(
      "Saved",
      plural(items.length, "medicine", "medicines") +
        " issued to " +
        name +
        ".",
    );
  }

  return (
    <FormSheet
      title={name ? "Usual medicines for " + name : "Usual medicines"}
      description={
        lines?.length
          ? "Last given " +
            formatDate(lines[0].last_issued_on) +
            ". Change a dose or quantity, or leave a medicine out."
          : undefined
      }
      submitLabel={
        usable.length > 1
          ? "Issue " + usable.length + " medicines"
          : "Issue medicine"
      }
      canSave={usable.length > 0}
      close={close}
      save={save}
    >
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {!lines && !error && <p role="status">Loading medicines…</p>}
      {lines && !lines.length && (
        <p>
          No medicines were given to {name} before. Give the first one from the
          child's profile, on the Medicines tab.
        </p>
      )}
      {lines && lines.length > 0 && (
        <>
          {!usable.length && (
            <p role="status">
              None of these medicines has unexpired stock. Receive stock before
              issuing.
            </p>
          )}
          {field("issued_on", "Issue date", "date", false, today())}
          {lines.map((x) => (
            <UsualLine
              key={x.key}
              line={x}
              profile={p}
              options={available(x)}
              remove={() => setLines(lines.filter((y) => y.key !== x.key))}
              only={!usable.includes(x) || usable.length === 1}
            />
          ))}
        </>
      )}
    </FormSheet>
  );
}

function UsualLine({
  line: x,
  profile,
  options,
  remove,
  only,
}: {
  line: Line;
  profile?: Profile;
  options: Stock["batches"];
  remove: () => void;
  only: boolean;
}) {
  const remaining = options.reduce((total, b) => total + b.remaining, 0);
  const [batchId, pickBatch] = useState(x.batch_id ?? "");
  const batch = options.find((b) => b.id === batchId) ?? options[0];
  const donated = batch?.source === "in_kind";
  const [fund, setFund] = useState(
    x.funding === "in_kind" ? "general" : x.funding,
  );
  const title = x.name + (x.strength ? " " + spaceUnits(x.strength) : "");
  return (
    <section
      aria-label={title}
      className="grid gap-3 border-t pt-3 first-of-type:border-t-0"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-semibold">{title}</h3>
          <p
            className={
              remaining > 0
                ? "text-caption text-muted-foreground"
                : "text-caption font-semibold text-danger"
            }
          >
            {remaining > 0
              ? remaining + " " + x.unit + " in stock"
              : "Out of stock, so this medicine is left out."}
          </p>
        </div>
        {!only && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={remove}
            aria-label={"Leave out " + title}
          >
            Leave out
          </Button>
        )}
      </div>
      {batch && (
        <>
          <label>
            Batch
            <NativeSelect
              required
              name={"batch:" + x.key}
              value={batch.id}
              onChange={(e) => pickBatch(e.target.value)}
            >
              {options.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.batch_no}, {b.remaining} left, expires{" "}
                  {formatDate(b.expires_on)}
                </option>
              ))}
            </NativeSelect>
          </label>
          <div className="grid grid-cols-[minmax(0,1fr)_7rem_7rem] gap-3 max-sm:grid-cols-1">
            {field("dosage:" + x.key, "Dose", "text", false, x.dosage)}
            <div key={batch.id}>
              {whole(
                "quantity:" + x.key,
                "Quantity",
                Math.min(x.quantity, batch.remaining),
                1,
                batch.remaining,
              )}
            </div>
            {whole("duration:" + x.key, "Days", x.duration_days)}
          </div>
          {batch.remaining < x.quantity && (
            <p role="alert" className="text-sm text-danger">
              Only {batch.remaining} {x.unit} left in this batch. The usual
              quantity is {x.quantity}. Check the quantity before issuing.
            </p>
          )}
          <label>
            Paid from
            <NativeSelect
              key={batch.id}
              name={"funding:" + x.key}
              value={donated ? "in_kind" : fund}
              onChange={(e) => setFund(e.target.value)}
            >
              {donated ? (
                <option value="in_kind">{source("in_kind")}</option>
              ) : (
                <>
                  <option value="general">General</option>
                  <option value="zakat">Zakat</option>
                </>
              )}
            </NativeSelect>
          </label>
          {!donated && profile && (
            <FundWarning
              profile={profile}
              fund={fund}
              name={"zakat:" + x.key}
            />
          )}
        </>
      )}
    </section>
  );
}
