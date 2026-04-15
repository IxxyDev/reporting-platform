import { zodToJsonSchema } from "zod-to-json-schema";
import type {
  ReportDefinition,
  ReportDefinitionMeta,
} from "./types.js";

export function defineReport<P>(
  def: Omit<ReportDefinition<P>, "paramsJsonSchema">,
): ReportDefinition<P> {
  const paramsJsonSchema = zodToJsonSchema(def.paramsSchema, {
    target: "jsonSchema7",
    $refStrategy: "none",
  }) as Record<string, unknown>;
  return { ...def, paramsJsonSchema };
}

export class Registry {
  private readonly defs = new Map<string, ReportDefinition<unknown>>();
  private readonly order: string[] = [];

  register(def: ReportDefinition<unknown>): void {
    if (this.defs.has(def.id)) {
      throw new Error(`Report '${def.id}' is already registered`);
    }
    this.defs.set(def.id, def);
    this.order.push(def.id);
  }

  get(id: string): ReportDefinition<unknown> | undefined {
    return this.defs.get(id);
  }

  list(): ReportDefinitionMeta[] {
    return this.order.map((id) => {
      const d = this.defs.get(id)!;
      const { paramsSchema: _ps, execute: _ex, ...meta } = d;
      return meta;
    });
  }
}

export const registry = new Registry();
