import { useParams } from "react-router";
import { api } from "../api/client";
import { useRun } from "../api/hooks";
import { Card } from "../components/ui/card";
import { Progress } from "../components/ui/progress";
import { RunStatusBadge } from "../components/RunStatusBadge";

export function RunDetailPage() {
  const { id = "" } = useParams();
  const { data, isLoading } = useRun(id);
  if (isLoading || !data) return <div>Loading…</div>;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-semibold">{data.reportId}</h1>
        <RunStatusBadge status={data.status} />
        <span className="text-zinc-500 text-sm">{data.format.toUpperCase()}</span>
      </div>

      {data.status === "pending" || data.status === "running" ? (
        <Card className="p-5 space-y-3">
          <div className="text-sm text-zinc-600">Running…</div>
          <Progress value={data.progress} />
        </Card>
      ) : data.status === "succeeded" ? (
        <Card className="p-5 space-y-3">
          <div className="text-sm">Done — {data.artifactSize ? (data.artifactSize / 1024).toFixed(1) : "?"} KB</div>
          <a
            className="inline-flex items-center h-9 px-4 rounded-md bg-zinc-900 text-white text-sm"
            href={api.fileUrl(data.id)}
          >
            Download
          </a>
        </Card>
      ) : (
        <Card className="p-5 border-red-300 bg-red-50">
          <div className="text-sm font-medium text-red-900 mb-1">Run failed</div>
          <pre className="text-xs text-red-900 whitespace-pre-wrap">{data.error ?? "(no details)"}</pre>
        </Card>
      )}

      <Card className="p-5">
        <div className="text-sm font-medium mb-2">Parameters</div>
        <pre className="text-xs bg-zinc-50 p-3 rounded border">{JSON.stringify(data.params, null, 2)}</pre>
      </Card>
    </div>
  );
}
