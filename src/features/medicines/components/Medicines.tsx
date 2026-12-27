import { NativeSelect } from "@/shared/ui/native-select";
import { FundWarning } from "../../../shared/ui/FundWarning";
import { useState } from "react";
import { Button } from "../../../shared/ui/button";
import { FormSheet } from "../../../shared/ui/FormSheet";
import { field, today, val, type Props } from "../../../shared/ui/Care";
import type {
  Profile,
  IssueInput,
  Repeat,
} from "../../../shared/api/generated";
import { request } from "../../../shared/api/client";
import {
  formatDate,
  formatMonth,
  plural,
  spaceUnits,
} from "../../../shared/format";
import { SectionTitle, SimpleTable } from "../../profile/components/parts";
import { type Item, label, source, useItems, whole } from "./shared";
export function IssueLog({ p }: { p: Profile }) {
  return (
    <>
      {p.issues?.map((r) => (
        <div
          className="my-3 border-l-[3px] border-l-primary/30 px-3 py-1 text-sm wrap-anywhere"
          key={r.id}
        >
          <strong>
            {formatDate(r.issued_on)}: {r.name} {spaceUnits(r.strength)}
          </strong>
          <p>
            {r.quantity} {r.unit} from batch {r.batch_no}, {r.dosage} for{" "}
            {r.duration_days} days
          </p>
          <p>
            {source(r.funding)}, issued by {r.issuer}
          </p>
        </div>
      ))}
    </>
  );
}
function Line({
  profile,
  remove,
  rows,
  item,
  i,
}: {
  profile: Profile;
  remove?: import("react").ReactNode;
  rows: Item[];
  item?: IssueInput;
  i: number;
}) {
  const [fund, setFund] = useState(
    item?.funding === "zakat" ? "zakat" : "general",
  );
  const [med, set] = useState(
      rows.find((m) => m.batches.some((b) => b.id === item?.batch_id))?.id ??
        (item ? "" : rows[0]?.id),
    ),
    [id, pick] = useState(item?.batch_id ?? "");
  const m = rows.find((m) => m.id === med);
  const options =
    m?.batches.filter((b) => b.remaining > 0 && b.expires_on >= today()) ?? [];
  const batch = options.find((b) => b.id === id) ?? options[0],
    donated = batch?.source === "in_kind";
  return (
    <div className="grid gap-3 border-t pt-3">
      {item ? (
        <div className="flex justify-between items-center gap-3">
          <strong>
            {m ? label(m) : "Original item retired or unavailable"}
          </strong>
          {remove}
        </div>
      ) : (
        <label>
          Catalog item
          <NativeSelect
            required
            value={med}
            onChange={(e) => {
              set(e.target.value);
              pick("");
            }}
          >
            {rows.map((x) => (
              <option key={x.id} value={x.id}>
                {label(x)}
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
      {item && !options.some((x) => x.id === item.batch_id) && (
        <p role="alert">
          Prior batch unavailable. Review the replacement batch.
        </p>
      )}
      <label>
        Batch
        <NativeSelect
          required
          name={"batch" + i}
          value={batch?.id ?? ""}
          onChange={(e) => pick(e.target.value)}
        >
          {!batch && <option value="">No usable stock</option>}
          {options.map((x) => (
            <option key={x.id} value={x.id}>
              {x.batch_no} ({source(x.source)}), {x.remaining} left, expires{" "}
              {x.expires_on}
            </option>
          ))}
        </NativeSelect>
      </label>
      {field("dosage" + i, "Dosage as recorded", "text", false, item?.dosage)}
      {whole("quantity" + i, "Quantity", item?.quantity, 1, batch?.remaining)}
      {whole("duration" + i, "Duration (days)", item?.duration_days)}
      <label>
        Funding
        <NativeSelect
          key={batch?.id}
          name={"funding" + i}
          value={donated ? "in_kind" : fund}
          onChange={(e) => setFund(e.target.value)}
        >
          {donated ? (
            <option value="in_kind">Donated in-kind</option>
          ) : (
            <>
              <option value="general">General</option>
              <option value="zakat">Zakat</option>
            </>
          )}
        </NativeSelect>
      </label>
      {!donated && (
        <FundWarning profile={profile} fund={fund} name={"zakat_reason" + i} />
      )}
    </div>
  );
}
export function Medicines({ p, add, close, saved }: Props) {
  const [preview, set] = useState<(IssueInput & { lineId: string })[]>(),
    [error, fail] = useState(""),
    [month, period] = useState(today().slice(0, 7));
  const { rows, error: problem, refresh } = useItems();
  const patient_id = p.patient.id,
    path = "/patients/" + patient_id + "/repeat";
  const list = preview ?? [undefined];
  async function save(f: FormData) {
    if (!rows?.length || !list.length) throw Error("No items available.");
    const items: IssueInput[] = list.map((_, i) => ({
      patient_id,
      issued_on: val(f, "issued_on"),
      batch_id: val(f, "batch" + i),
      quantity: Number(val(f, "quantity" + i)),
      duration_days: Number(val(f, "duration" + i)),
      dosage: val(f, "dosage" + i),
      funding: val(f, "funding" + i),
      zakat_reason:
        val(f, "funding" + i) === "zakat"
          ? val(f, "zakat_reason" + i) || null
          : null,
    }));
    if (preview)
      await request(
        path,
        "POST",
        { month, items } satisfies Repeat,
        undefined,
        val(f, "submission_id"),
      );
    else
      await request(
        "/issues",
        "POST",
        items[0],
        undefined,
        val(f, "submission_id"),
      );
    set(undefined);
    refresh();
    await saved();
  }
  const issued = [...(p.issues ?? [])].sort((a, b) =>
    b.issued_on.localeCompare(a.issued_on),
  );
  return (
    <section aria-labelledby="medicines-given">
      <SectionTitle
        id="medicines-given"
        aside={
          p.editable.includes("medicines") && (
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  fail("");
                  refresh();
                  const target = today().slice(0, 7);
                  period(target);
                  const items = (
                    await request<IssueInput[]>(
                      path + "-preview?month=" + target,
                    )
                  ).data;
                  if (!items.length)
                    fail("No medicines issued last calendar month.");
                  else
                    set(
                      items.map((item) => ({
                        ...item,
                        lineId: crypto.randomUUID(),
                      })),
                    );
                } catch (e) {
                  fail((e as Error).message);
                }
              }}
            >
              Repeat last month's medicines
            </Button>
          )
        }
      >
        Medicines given
      </SectionTitle>
      {(error || problem) && (
        <p role="alert" className="mb-3 text-sm text-danger">
          {error || problem}
        </p>
      )}
      <SimpleTable
        label="Medicines given"
        empty="No medicines given yet."
        head={[
          "Medicine",
          "Dose",
          "Given on",
          "Amount given",
          "Lasts",
          "Paid from",
        ]}
        rowKeys={issued.map((r) => r.id)}
        rows={issued.map((r) => [
          <span>
            {r.name} {spaceUnits(r.strength)}
            <span className="block text-sm text-muted-foreground">
              Batch {r.batch_no}, given by {r.issuer}
            </span>
          </span>,
          r.dosage,
          <span className="whitespace-nowrap">{formatDate(r.issued_on)}</span>,
          r.quantity + " " + r.unit,
          plural(r.duration_days, "day", "days"),
          source(r.funding),
        ])}
      />
      {(add || preview) && (
        <FormSheet
          title={
            preview
              ? "Repeat medicines for " + formatMonth(month)
              : "Give medicine"
          }
          close={() => {
            set(undefined);
            close();
          }}
          save={save}
        >
          {problem && <p role="alert">{problem}</p>}
          {field("issued_on", "Issue date", "date", false, today())}
          {!rows ? (
            <p>Loading stock…</p>
          ) : !rows.length ? (
            <p>Add items and receive batches in Medicine stock first.</p>
          ) : (
            list.map((x, i) => (
              <div key={x?.lineId ?? "new"}>
                <Line
                  profile={p}
                  rows={rows}
                  item={x}
                  i={i}
                  remove={
                    preview && (
                      <Button
                        type="button"
                        variant="subtleDanger"
                        className="whitespace-nowrap"
                        onClick={() => set(preview.filter((_, j) => j !== i))}
                        disabled={preview.length === 1}
                      >
                        Remove from repeat
                      </Button>
                    )
                  }
                />
              </div>
            ))
          )}
        </FormSheet>
      )}
    </section>
  );
}
