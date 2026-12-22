import { useEffect, useState } from "react";
import { all, request } from "../api/client";

/**
 * A list or record read from the API that also says whether it is still loading.
 * `paged` follows every server page (lists); otherwise one GET. An empty path reads
 * nothing. Changing the path or calling refresh cancels the request in flight.
 */
export function useList<T>(path: string, paged = true) {
  const [state, set] = useState<{ path: string; data?: T; error?: string }>();
  const [tick, bump] = useState(0);
  useEffect(() => {
    if (!path) return;
    let live = true;
    const lookup = new AbortController();
    (paged
      ? (all<unknown>(path, lookup.signal) as Promise<unknown> as Promise<T>)
      : request<T>(
          path,
          "GET",
          undefined,
          undefined,
          undefined,
          lookup.signal,
        ).then((r) => r.data)
    )
      .then((data) => live && set({ path, data }))
      .catch((e) => live && set({ path, error: (e as Error).message }));
    return () => {
      live = false;
      lookup.abort();
    };
  }, [path, tick, paged]);
  const current = state?.path === path ? state : undefined;
  return {
    data: current?.data,
    error: current?.error,
    loading: !!path && !current,
    refresh: () => bump((n) => n + 1),
  };
}
