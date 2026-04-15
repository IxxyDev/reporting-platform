import { Link, Outlet, useLocation } from "react-router";
import { cn } from "../lib/utils";

const nav = [
  { to: "/reports", label: "Reports" },
  { to: "/runs", label: "Runs" },
];

export function Shell() {
  const loc = useLocation();
  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900">
      <header className="border-b bg-white">
        <div className="mx-auto max-w-6xl px-6 h-14 flex items-center gap-8">
          <div className="font-semibold">Report Platform</div>
          <nav className="flex gap-2">
            {nav.map((n) => {
              const active = loc.pathname.startsWith(n.to);
              return (
                <Link
                  key={n.to}
                  to={n.to}
                  className={cn(
                    "px-3 h-9 rounded-md flex items-center text-sm",
                    active ? "bg-zinc-100 font-medium" : "hover:bg-zinc-100",
                  )}
                >
                  {n.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl p-6">
        <Outlet />
      </main>
    </div>
  );
}
