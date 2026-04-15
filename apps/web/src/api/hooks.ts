import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

export function useReports() {
  return useQuery({ queryKey: ["reports"], queryFn: api.listReports });
}

export function useReport(id: string) {
  return useQuery({ queryKey: ["report", id], queryFn: () => api.getReport(id), enabled: !!id });
}

export function useRuns(q?: { reportId?: string; status?: string }) {
  return useQuery({
    queryKey: ["runs", q],
    queryFn: () => api.listRuns(q),
    refetchInterval: 3_000,
  });
}

export function useRun(id: string) {
  return useQuery({
    queryKey: ["run", id],
    queryFn: () => api.getRun(id),
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      return s === "pending" || s === "running" ? 1500 : false;
    },
    enabled: !!id,
  });
}

export function useCreateRun(reportId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Parameters<typeof api.createRun>[1]) => api.createRun(reportId, body),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["runs"] }); },
  });
}
