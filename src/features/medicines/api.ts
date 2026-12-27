import { all, request } from "../../shared/api/client";
import type { Medicine, Stock } from "../../shared/api/generated";
export async function inventory() {
  const [catalog, { data: stock }] = await Promise.all([
    all<Medicine>("/medicines"),
    request<Stock[]>("/stock"),
  ]);
  return catalog.map((m) => ({
    ...m,
    ...(stock.find((x) => x.medicine_id === m.id) ?? {
      medicine_id: m.id,
      batches: [],
      remaining: 0,
      low: true,
      expired_ids: [],
      expiring_ids: [],
      days_left: null,
    }),
  }));
}
