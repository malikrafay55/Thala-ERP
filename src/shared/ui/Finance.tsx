import { Input } from "@/shared/ui/input";
import { decimalPkr, toPaisa } from "../api/money";
import { useMedia } from "./Attachments";
import { val } from "./Care";
import { request } from "../api/client";
export const funds = ["general", "zakat", "sadaqah"];
export function money(n: number) {
  return "PKR " + decimalPkr(n, true);
}
export function amount(name: string, label: string, n?: number) {
  return (
    <label>
      {label} (PKR)
      <Input
        required
        name={name}
        type="number"
        min={0}
        step=".01"
        defaultValue={n === undefined ? "" : decimalPkr(n)}
      />
    </label>
  );
}
export function paisa(f: FormData, k: string) {
  return toPaisa(val(f, k));
}
export const opt = (x: { id: string; name: string }): [string, string] => [
  x.id,
  x.name,
];
export const post = <T,>(path: string, f: FormData, data: unknown) =>
  request<T>(path, "POST", data, undefined, val(f, "submission_id"));
export function Photo({ id, bill = false }: { id?: string; bill?: boolean }) {
  const doc = useMedia(id);
  return doc?.error ? (
    <span role="alert">{doc.error}</span>
  ) : doc?.url ? (
    bill ? (
      <iframe title="Attached bill" className="w-full h-96" src={doc.url} />
    ) : (
      <img alt="Staff photo" className="w-20" src={doc.url} />
    )
  ) : null;
}
