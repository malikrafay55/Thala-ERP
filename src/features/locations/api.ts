import { request } from "../../shared/api/client";
import type { MapSummary } from "../../shared/api/generated";
export const mapSummary = () => request<MapSummary>("/locations/map-summary");
