import { useNavigate, useParams } from "react-router";
import { Card } from "../components/ui/card";
import { SchemaForm } from "../components/SchemaForm";
import { useCreateRun, useReport } from "../api/hooks";
import { useEffect, useState } from "react";

export function ReportDetailPage() {
  const { id = "" } = useParams();
  const { data, isLoading } = useReport(id);
  const create = useCreateRun(id);
  const nav = useNavigate();
  const [format, setFormat] = useState<string>("");

  useEffect(() => {
    if (data && !format) setFormat(data.formats[0]!);
  }, [data, format]);

  if (isLoading || !data) return <div>Loading…</div>;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{data.title}</h1>
      <p className="text-sm text-zinc-600">{data.description}</p>
      <Card className="p-5 space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1">Format</label>
          <select
            className="h-9 px-3 rounded-md border bg-white"
            value={format}
            onChange={(e) => setFormat(e.target.value)}
          >
            {data.formats.map((f) => <option key={f} value={f}>{f.toUpperCase()}</option>)}
          </select>
        </div>
        <SchemaForm
          schema={data.paramsJsonSchema as never}
          submitting={create.isPending}
          onSubmit={(params) => {
            create.mutate({ params, format: format as "xlsx" | "pdf" }, {
              onSuccess: (res) => nav(`/runs/${res.runId}`),
            });
          }}
        />
      </Card>
    </div>
  );
}
