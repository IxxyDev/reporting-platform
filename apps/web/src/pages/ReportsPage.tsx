import { Link } from "react-router";
import { Card } from "../components/ui/card";
import { Skeleton } from "../components/ui/skeleton";
import { useReports } from "../api/hooks";

export function ReportsPage() {
  const { data, isLoading } = useReports();
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Available reports</h1>
      {isLoading ? (
        <div className="grid grid-cols-2 gap-4">{[1,2,3,4].map((i) => <Skeleton key={i} className="h-28" />)}</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {data?.map((r) => (
            <Link key={r.id} to={`/reports/${r.id}`}>
              <Card className="p-5 h-full hover:border-zinc-400 transition-colors">
                <div className="font-medium">{r.title}</div>
                <div className="text-sm text-zinc-600 mt-1">{r.description}</div>
                <div className="text-xs text-zinc-500 mt-3">Formats: {r.formats.join(", ")}</div>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
