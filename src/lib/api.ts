import { QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Activity, AiStatus, Phase, Project, User } from "../../shared/types.ts";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  let r: Response;
  try {
    r = await fetch(`/api${path}`, { method, headers: body && !form ? { "Content-Type": "application/json" } : undefined, body: form ? body : body ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, "Bonsai can't reach its server. Check that it's still running.");
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 401 && path !== "/login") client.setQueryData(["me"], (m: Me | undefined) => m && { ...m, user: null });
    throw new ApiError(r.status, data?.error ?? "Something went wrong. Try again.");
  }
  return data as T;
}

/** Fetches a recording and returns a local address the player can seek in. */
export async function sound(path: string, body?: unknown): Promise<string> {
  const r = await fetch(`/api${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
  if (!r.ok) throw new ApiError(r.status, "The recording could not be loaded.");
  return URL.createObjectURL(await r.blob());
}

export const client = new QueryClient({
  defaultOptions: { queries: { retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500), staleTime: 2000 } },
});

export type Me = { user: User | null; ai: AiStatus; signups: boolean };
export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => api<Me>("GET", "/me"), staleTime: 60_000 });

export const useProject = (id: string) =>
  useQuery({
    queryKey: ["project", id],
    queryFn: () => api<Project>("GET", `/projects/${id}`),
    refetchInterval: (q) => {
      const p = q.state.data;
      return p && (p.mapStatus === "building" || p.sources.some((s) => s.status === "processing")) ? 1500 : false;
    },
  });

export const useActivity = (id: string, phase: Phase) =>
  useQuery({
    queryKey: ["activity", id, phase],
    queryFn: () => api<Activity | null>("GET", `/projects/${id}/journey/${phase}`),
    refetchInterval: (q) => {
      const a = q.state.data;
      return a?.status === "generating" ? 1200 : a?.view?.kind === "lecture" && a.view.audio.status === "recording" ? 2000 : false;
    },
  });

/** Any change to a project: call the server, then refresh what is on screen. */
export function useAct<V = void, R = unknown>(id: string, fn: (v: V) => Promise<R>, opts: { phase?: Phase; onDone?: (r: R) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (r) => {
      if (opts.phase && r && typeof r === "object" && "view" in r) qc.setQueryData(["activity", id, opts.phase], r);
      else await qc.invalidateQueries({ queryKey: ["activity", id] });
      await qc.invalidateQueries({ queryKey: ["project", id] });
      void qc.invalidateQueries({ queryKey: ["projects"] });
      opts.onDone?.(r);
    },
  });
}
