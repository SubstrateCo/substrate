import "@/components/test-support";
import type { Lifecycle } from "@substrate/contracts/objects/variants";
import {
  standardTaskConfiguration,
  type ProjectTaskConfiguration,
} from "@substrate/contracts/tasks/configuration";

import { useState, type ReactNode } from "react";

import { useWorkflowHistory } from "./use-workflow-history";
import { arrangeWorkflowGraph } from "./workflow-arrangement";
import { appProviders } from "@/components/test-support";
import { fireEvent, render } from "@testing-library/react";
import type { FitViewOptions, ReactFlowProps } from "@xyflow/react";
import { expect, mock, test } from "bun:test";

const xyflow = await import("@xyflow/react");
const { Button } = await import("@/components/ui/button");
const cancelNative = mock(() => {});
const updateClickStart = mock(() => {});
const optionsStore = {
  getState: () => ({
    cancelConnection: cancelNative,
    updateConnectionClickStart: updateClickStart,
  }),
};
const connectionStore = { getState: () => ({ connectionClickStartHandle: null }) };
const fitRequests: FitViewOptions[] = [];
const flow = {
  fitView: async (options: FitViewOptions) => {
    fitRequests.push(options);
  },
  zoomIn: async () => {},
  zoomOut: async () => {},
};
await mock.module("@xyflow/react", () => ({
  ...xyflow,
  ReactFlowProvider: ({ children }: { children: ReactNode }) => children,
  useReactFlow: () => flow,
  useReactFlowStoreApi: () => ({ optionsStore, connectionStore }),
  Background: () => null,
  // Exercise our event handlers without testing React Flow's pointer geometry.
  ReactFlow: (props: ReactFlowProps) => (
    <div>
      {props.nodes?.map((node) => (
        <Button key={node.id} onClick={(event) => props.onNodeClick?.(event, node)}>
          {node.id}
        </Button>
      ))}
      <Button
        onClick={(event) => {
          const node = props.nodes?.[0];
          if (node)
            props.onNodeDragStop?.(
              event.nativeEvent,
              {
                ...node,
                position: { x: node.position.x + 80, y: node.position.y + 40 },
              },
              [node],
            );
        }}
      >
        Drag status
      </Button>
      <Button
        onClick={(event) => {
          const edge = props.edges?.[0];
          if (edge) props.onReconnectStart?.(event, edge, "source");
        }}
      >
        Start reconnect
      </Button>
      <Button
        onClick={() => {
          const edge = props.edges?.[0];
          if (edge)
            props.onReconnect?.(edge, {
              source: "todo",
              target: "done",
              sourceHandle: null,
              targetHandle: null,
            });
        }}
      >
        Finish reconnect
      </Button>
      <Button
        onClick={(event) => {
          props.onClickConnectStart?.(event.nativeEvent, {
            nodeId: "doing",
            handleId: null,
            handleType: "source",
          });
          props.onConnect?.({
            source: "doing",
            target: "done",
            sourceHandle: null,
            targetHandle: null,
          });
        }}
      >
        Connect handles
      </Button>
      <Button
        onClick={(event) =>
          props.onClickConnectStart?.(event.nativeEvent, {
            nodeId: "doing",
            handleId: null,
            handleType: "source",
          })
        }
      >
        Start handle connection
      </Button>
      <Button
        onClick={() =>
          props.onConnect?.({
            source: "doing",
            target: "done",
            sourceHandle: null,
            targetHandle: null,
          })
        }
      >
        Finish handle connection
      </Button>
      {props.children}
    </div>
  ),
}));
await mock.module("@/components/theme/theme-context", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));
const { WorkflowCanvas } = await import("./workflow-canvas");
const wrapper = await appProviders();

test.each([true, false])(
  "workflow canvas fits once after auto arrange (already arranged: %s), not after a later drag",
  (alreadyArranged) => {
    const configuration = {
      ...standardTaskConfiguration("00000000-0000-4000-8000-000000000000"),
      canEdit: true,
    };
    const workflow = configuration.catalog.lifecycles[0]!;
    const arranged = arrangeWorkflowGraph(workflow);
    const initialPositions = alreadyArranged
      ? arranged
      : { [workflow.initialStateId]: { x: -500, y: -500 } };
    const changes = mock((_value: ProjectTaskConfiguration) => {});
    function Fixture() {
      const [value, setValue] = useState({ ...configuration, positions: initialPositions });
      const { commit } = useWorkflowHistory(value, (next) => {
        changes(next);
        setValue(next);
      });
      return (
        <WorkflowCanvas
          workflow={workflow}
          positions={value.positions}
          editable
          onWorkflow={() => {}}
          onEdge={() => {}}
          onStatus={() => {}}
          onClear={() => {}}
          onPositions={(positions) => commit({ ...value, positions })}
        />
      );
    }
    fitRequests.length = 0;
    const ui = render(<Fixture />, { wrapper });
    try {
      fireEvent.click(ui.getByRole("button", { name: "Auto arrange" }));
      expect(fitRequests).toEqual([{ padding: "32px", maxZoom: 1 }]);
      expect(changes).toHaveBeenCalledTimes(alreadyArranged ? 0 : 1);
      if (!alreadyArranged) expect(changes.mock.calls[0]?.[0].positions).toEqual(arranged);

      fireEvent.click(ui.getByRole("button", { name: "Drag status" }));
      const first = workflow.states[0]!;
      expect(changes.mock.calls.at(-1)?.[0].positions[first.id]).toEqual({
        x: arranged[first.id]!.x + 80,
        y: arranged[first.id]!.y + 40,
      });
      expect(fitRequests).toHaveLength(1);
    } finally {
      ui.unmount();
    }
  },
);

function setup(overrides: Partial<Parameters<typeof WorkflowCanvas>[0]> = {}) {
  const workflow: Lifecycle = {
    id: "workflow",
    name: "Delivery",
    initialStateId: "todo",
    states: [
      { id: "todo", name: "To do", category: "not_started" },
      { id: "doing", name: "Doing", category: "in_progress" },
      { id: "done", name: "Done", category: "completed", terminal: true },
    ],
    transitions: [{ from: "todo", to: "doing", requiredFieldIds: ["estimate"] }],
  };
  const onWorkflow = mock((_next: Lifecycle) => {});
  const onEdge = mock((_id: string) => {});
  const onPositions = mock(() => {});
  const ui = render(
    <WorkflowCanvas
      workflow={workflow}
      positions={{}}
      editable
      onWorkflow={onWorkflow}
      onEdge={onEdge}
      onStatus={() => {}}
      onClear={() => {}}
      onPositions={onPositions}
      {...overrides}
    />,
    { wrapper },
  );
  return { ui, onWorkflow, onEdge, onPositions };
}

test("workflow canvas cancels an armed card source with Escape before the next connection", () => {
  const { ui, onWorkflow, onEdge } = setup();
  try {
    fireEvent.click(ui.getByRole("button", { name: "Connect" }));
    fireEvent.click(ui.getByRole("button", { name: "todo" }));
    fireEvent.keyDown(ui.getByRole("region"), { key: "Escape" });
    fireEvent.click(ui.getByRole("button", { name: "done" }));
    expect(onWorkflow).not.toHaveBeenCalled();
    fireEvent.click(ui.getByRole("button", { name: "Connect" }));
    fireEvent.click(ui.getByRole("button", { name: "doing" }));
    fireEvent.click(ui.getByRole("button", { name: "done" }));
    expect(onWorkflow.mock.calls[0]?.[0].transitions).toContainEqual({ from: "doing", to: "done" });
    expect(onEdge).toHaveBeenCalledWith("doing:done");
  } finally {
    ui.unmount();
  }
});

test("workflow canvas explains duplicate card connections without mutating the workflow", () => {
  const { ui, onWorkflow } = setup();
  try {
    fireEvent.click(ui.getByRole("button", { name: "Connect" }));
    fireEvent.click(ui.getByRole("button", { name: "todo" }));
    fireEvent.click(ui.getByRole("button", { name: "doing" }));
    expect(ui.getByRole("status").textContent).toBe("This transition already exists.");
    expect(onWorkflow).not.toHaveBeenCalled();
  } finally {
    ui.unmount();
  }
});

test("workflow canvas selects transitions created by handle connections", () => {
  const { ui, onWorkflow, onEdge } = setup();
  try {
    fireEvent.click(ui.getByRole("button", { name: "Connect handles" }));
    expect(onWorkflow.mock.calls[0]?.[0].transitions).toContainEqual({ from: "doing", to: "done" });
    expect(onEdge).toHaveBeenCalledWith("doing:done");
  } finally {
    ui.unmount();
  }
});

test("workflow canvas actual size focuses the selected transition without changing saved positions", () => {
  const { ui, onPositions } = setup({
    selectedEdge: "todo:doing",
    positions: { todo: { x: 42, y: 64 }, doing: { x: 420, y: 240 } },
  });
  try {
    fireEvent.click(ui.getByRole("button", { name: "Actual size (100%)" }));
    expect(fitRequests.at(-1)).toEqual({
      nodes: [{ id: "todo" }, { id: "doing" }],
      minZoom: 1,
      maxZoom: 1,
      padding: "32px",
    });
    expect(onPositions).not.toHaveBeenCalled();
  } finally {
    ui.unmount();
  }
});

test("workflow canvas ignores a late reconnect completion after Escape", () => {
  const { ui, onWorkflow } = setup();
  try {
    fireEvent.click(ui.getByRole("button", { name: "Start reconnect" }));
    fireEvent.keyDown(ui.getByRole("region"), { key: "Escape" });
    fireEvent.click(ui.getByRole("button", { name: "Finish reconnect" }));
    expect(ui.getByRole("button", { name: "Select" }).getAttribute("aria-pressed")).toBe("true");
    expect(onWorkflow).not.toHaveBeenCalled();
  } finally {
    ui.unmount();
  }
});

test("workflow canvas ignores a late handle completion after Escape", () => {
  const { ui, onWorkflow } = setup();
  try {
    fireEvent.click(ui.getByRole("button", { name: "Start handle connection" }));
    fireEvent.keyDown(ui.getByRole("region"), { key: "Escape" });
    fireEvent.click(ui.getByRole("button", { name: "Finish handle connection" }));
    expect(ui.getByRole("button", { name: "Select" }).getAttribute("aria-pressed")).toBe("true");
    expect(onWorkflow).not.toHaveBeenCalled();
  } finally {
    ui.unmount();
  }
});

test("workflow canvas selects the reconnected path and keeps its requirements", () => {
  const { ui, onWorkflow, onEdge } = setup();
  try {
    fireEvent.click(ui.getByRole("button", { name: "Start reconnect" }));
    expect(ui.getByRole("status").textContent).toBe(
      "Choose a new target endpoint. Requirements will be kept.",
    );
    fireEvent.click(ui.getByRole("button", { name: "Finish reconnect" }));
    expect(onWorkflow.mock.calls[0]?.[0].transitions).toEqual([
      { from: "todo", to: "done", requiredFieldIds: ["estimate"] },
    ]);
    expect(onEdge).toHaveBeenCalledWith("todo:done");
  } finally {
    ui.unmount();
  }
});
