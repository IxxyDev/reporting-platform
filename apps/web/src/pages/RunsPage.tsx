import { Link } from "react-router";
import { api } from "../api/client";
import { useRuns } from "../api/hooks";
import { RunStatusBadge } from "../components/RunStatusBadge";
import { Card } from "../components/ui/card";

function fmtDur(start: string | null, end: string | null) {
  if (!start) return "—";
  const endT = end ? new Date(end).getTime() : Date.now();
  const ms = endT - new Date(start).getTime();
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function RunsPage() {
  const { data } = useRuns();
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Runs</h1>
      <Card className="overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-zinc-100 text-zinc-700">
            <tr>
              <th className="p-3 text-left">Report</th>
              <th className="p-3 text-left">Format</th>
              <th className="p-3 text-left">Status</th>
              <th className="p-3 text-left">Started</th>
              <th className="p-3 text-left">Duration</th>
              <th className="p-3 text-left">File</th>
            </tr>
          </thead>
          <tbody>
            {data?.map((r) => (
              <tr key={r.id} className="border-t">
                <td className="p-3"><Link className="hover:underline" to={`/runs/${r.id}`}>{r.reportId}</Link></td>
                <td className="p-3">{r.format.toUpperCase()}</td>
                <td className="p-3"><RunStatusBadge status={r.status} /></td>
                <td className="p-3">{r.startedAt ? new Date(r.startedAt).toLocaleString() : "—"}</td>
                <td className="p-3">{fmtDur(r.startedAt, r.finishedAt)}</td>
                <td className="p-3">
                  {r.status === "succeeded" ? (
                    <a className="text-blue-700 hover:underline" href={api.fileUrl(r.id)}>Download</a>
                  ) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
