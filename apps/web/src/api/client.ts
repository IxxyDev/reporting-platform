import type { paths } from "./types";

const BASE = import.meta.env.VITE_API_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown) {
    super(`API ${status}`);
    this.status = status;
    this.body = body;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
  return (await res.json()) as T;
}

type Reports = paths["/reports"]["get"]["responses"]["200"]["content"]["application/json"];
type Report  = paths["/reports/{id}"]["get"]["responses"]["200"]["content"]["application/json"];
type Runs    = paths["/runs"]["get"]["responses"]["200"]["content"]["application/json"];
type Run     = paths["/runs/{id}"]["get"]["responses"]["200"]["content"]["application/json"];
type CreateRunBody = paths["/reports/{id}/runs"]["post"]["requestBody"]["content"]["application/json"];
type CreateRunOut  = paths["/reports/{id}/runs"]["post"]["responses"]["202"]["content"]["application/json"];

export const api = {
  listReports:  () => request<Reports>("/reports"),
  getReport:    (id: string) => request<Report>(`/reports/${encodeURIComponent(id)}`),
  listRuns:     (q?: { reportId?: string; status?: string }) => {
    const s = new URLSearchParams();
    if (q?.reportId) s.set("reportId", q.reportId);
    if (q?.status) s.set("status", q.status);
    const qs = s.toString();
    return request<Runs>(`/runs${qs ? `?${qs}` : ""}`);
  },
  getRun:       (id: string) => request<Run>(`/runs/${id}`),
  createRun:    (id: string, body: CreateRunBody) =>
    request<CreateRunOut>(`/reports/${encodeURIComponent(id)}/runs`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  fileUrl:      (id: string) => `${BASE}/runs/${id}/file`,
};
