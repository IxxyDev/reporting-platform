import { Badge } from "./ui/badge";

const tone: Record<string, string> = {
  pending:   "bg-zinc-200 text-zinc-800",
  running:   "bg-blue-200 text-blue-900",
  succeeded: "bg-emerald-200 text-emerald-900",
  failed:    "bg-red-200 text-red-900",
  cancelled: "bg-zinc-300 text-zinc-800",
};

export function RunStatusBadge({ status }: { status: string }) {
  return <Badge className={tone[status] ?? tone.pending}>{status}</Badge>;
}
