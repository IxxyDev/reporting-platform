import * as React from "react";
import { cn } from "../../lib/utils";

export function Progress({
  value,
  className,
  ...props
}: { value: number } & React.HTMLAttributes<HTMLDivElement>) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div
      className={cn("h-2 w-full overflow-hidden rounded-full bg-zinc-200", className)}
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      {...props}
    >
      <div
        className="h-full bg-zinc-900 transition-all"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}
