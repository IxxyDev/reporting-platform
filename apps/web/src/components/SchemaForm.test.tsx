import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SchemaForm } from "./SchemaForm";

const schema = {
  type: "object",
  required: ["from", "to"],
  properties: {
    from:     { type: "string", format: "date" },
    to:       { type: "string", format: "date" },
    groupBy:  { type: "string", enum: ["day", "week", "month"], default: "day" },
    currency: { type: "string", enum: ["USD"], default: "USD" },
  },
} as const;

describe("SchemaForm", () => {
  it("renders one field per property, including enums as selects", () => {
    render(<SchemaForm schema={schema as never} onSubmit={() => {}} />);
    expect(screen.getByLabelText(/from/i)).toHaveAttribute("type", "date");
    expect(screen.getByLabelText(/to/i)).toHaveAttribute("type", "date");
    expect(screen.getByLabelText(/groupby/i).tagName).toBe("SELECT");
  });

  it("passes defaults into submit payload", async () => {
    const submit = vi.fn();
    render(<SchemaForm schema={schema as never} onSubmit={submit} />);
    await userEvent.type(screen.getByLabelText(/from/i), "2026-01-01");
    await userEvent.type(screen.getByLabelText(/to/i), "2026-02-01");
    await userEvent.click(screen.getByRole("button", { name: /run/i }));
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({ from: "2026-01-01", to: "2026-02-01", groupBy: "day", currency: "USD" }),
    );
  });
});
