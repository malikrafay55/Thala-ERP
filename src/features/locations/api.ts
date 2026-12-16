import { all, request } from "../../shared/api/client";
import type { Location, Level } from "./types";
export const directory = async () =>
  Promise.all([
    all<Location>("/districts"),
    all<Location>("/tehsils"),
    all<Location>("/villages"),
  ]);
export function save(
  level: Level,
  name: string,
  parent?: string,
  row?: Location,
) {
  const body = row
    ? { name }
    : {
        name,
        district_id: level === "tehsils" ? parent : null,
        tehsil_id: level === "villages" ? parent : null,
      };
  return request<Location>(
    "/" + level + (row ? "/" + row.id : ""),
    row ? "PATCH" : "POST",
    body,
    row?.updated_at,
  );
}
export const retire = (level: Level, row: Location, reason: string) =>
  request(
    "/" + level + "/" + row.id + "/retire",
    "POST",
    { reason },
    row.updated_at,
  );
import type { Counts } from "../../shared/api/generated";
export const counts = () => request<Counts[]>("/locations/counts");
