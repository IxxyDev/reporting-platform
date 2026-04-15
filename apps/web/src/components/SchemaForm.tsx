import { useState } from "react";
import { Button } from "./ui/button";

type JsonSchema = {
  type: "object";
  required?: string[];
  properties: Record<string, PropSchema>;
};
type PropSchema =
  | { type: "string"; format?: "date"; enum?: string[]; default?: string; description?: string }
  | { type: "number" | "integer"; default?: number; description?: string }
  | { type: "boolean"; default?: boolean; description?: string }
  | { type: "array"; items: { type: "string"; enum?: string[] }; default?: string[]; description?: string };

function initial(schema: JsonSchema): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(schema.properties)) {
    if ("default" in p && p.default !== undefined) out[k] = p.default;
    else if (p.type === "array") out[k] = [];
    else if (p.type === "boolean") out[k] = false;
    else out[k] = "";
  }
  return out;
}

function humanize(k: string) {
  return k.replace(/^./, (c) => c.toUpperCase());
}

export function SchemaForm({
  schema,
  submitting,
  onSubmit,
}: {
  schema: JsonSchema;
  submitting?: boolean;
  onSubmit: (values: Record<string, unknown>) => void;
}) {
  const [values, setValues] = useState(() => initial(schema));

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => { e.preventDefault(); onSubmit(values); }}
    >
      {Object.entries(schema.properties).map(([key, prop]) => {
        const id = `f-${key}`;
        const label = <label htmlFor={id} className="block text-sm font-medium mb-1">{humanize(key)}</label>;
        const v = values[key];

        if (prop.type === "string" && prop.enum) {
          return (
            <div key={key}>
              {label}
              <select
                id={id}
                className="h-9 px-3 rounded-md border bg-white w-full"
                value={String(v ?? "")}
                onChange={(e) => setValues({ ...values, [key]: e.target.value })}
              >
                {prop.enum.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </div>
          );
        }

        if (prop.type === "string") {
          return (
            <div key={key}>
              {label}
              <input
                id={id}
                type={prop.format === "date" ? "date" : "text"}
                className="h-9 px-3 rounded-md border bg-white w-full"
                value={String(v ?? "")}
                onChange={(e) => setValues({ ...values, [key]: e.target.value })}
              />
            </div>
          );
        }

        if (prop.type === "number" || prop.type === "integer") {
          return (
            <div key={key}>
              {label}
              <input
                id={id}
                type="number"
                className="h-9 px-3 rounded-md border bg-white w-full"
                value={v == null ? "" : Number(v)}
                onChange={(e) => setValues({ ...values, [key]: e.target.value === "" ? null : Number(e.target.value) })}
              />
            </div>
          );
        }

        if (prop.type === "array") {
          const selected = new Set(Array.isArray(v) ? (v as string[]) : []);
          const options = prop.items.enum ?? [];
          return (
            <div key={key}>
              {label}
              <div className="flex flex-wrap gap-2">
                {options.map((o) => {
                  const on = selected.has(o);
                  return (
                    <button
                      key={o}
                      type="button"
                      onClick={() => {
                        const next = new Set(selected);
                        if (on) next.delete(o); else next.add(o);
                        setValues({ ...values, [key]: [...next] });
                      }}
                      className={
                        "h-8 px-3 rounded-full border text-sm " +
                        (on ? "bg-zinc-900 text-white border-zinc-900" : "bg-white hover:bg-zinc-50")
                      }
                    >
                      {o}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        }

        if (prop.type === "boolean") {
          return (
            <label key={key} className="flex items-center gap-2">
              <input
                id={id}
                type="checkbox"
                checked={!!v}
                onChange={(e) => setValues({ ...values, [key]: e.target.checked })}
              />
              {humanize(key)}
            </label>
          );
        }

        return null;
      })}
      <Button type="submit" disabled={!!submitting}>{submitting ? "Running…" : "Run"}</Button>
    </form>
  );
}
