import { ValidationError } from "../../../../errors";
import type { ExtensionColumn } from "../../extensions/types";
import { planWorkspaceFields } from "./plan";
import { expect, g, generated, host, test } from "@anomaly/tear/mbt";

type Edit = { op: "append" | "undo"; slot: number; upper: number };

const planner = host<ExtensionColumn[], Edit, string[], number>({
  open: () => [],
  act(fields, edit) {
    const uuid = `abcdefab-0000-4000-8000-${String(edit.slot).padStart(12, "0")}`;
    if (edit.op === "undo") fields.pop();
    else
      fields.push({ type: "checkbox", name: "Flag", id: edit.upper ? uuid.toUpperCase() : uuid });
    try {
      return planWorkspaceFields(fields).map(({ field }) => field.id.slice(-2));
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      return ["duplicate"];
    }
  },
  observe: (fields) => fields.length,
});

export default test<Edit, number[], { planner: typeof planner }>({
  id: "workspace-column-batches",
  hosts: { planner },
  maxSteps: 50,
  state: () => [],
  choices() {
    return [
      generated("append", g.object({ op: "append", slot: g.int(0, 15), upper: g.int(0, 1) })),
      generated("undo", g.object({ op: "undo", slot: 0, upper: 0 })),
    ];
  },
  act(w, edit) {
    if (edit.op === "undo") w.state.pop();
    else w.state.push(edit.slot);
    w.hosts.planner.send(edit);
  },
  reply(w, _sent, result) {
    const unique = new Set(w.state).size === w.state.length;
    expect(result, "editing-a-batch-preserves-order-and-rejects-physical-collisions").toEqual(
      unique ? w.state.map((n) => String(n).padStart(2, "0")) : ["duplicate"],
    );
  },
});
