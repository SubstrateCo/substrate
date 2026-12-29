import type { Lifecycle, LifecycleState } from "@substrate/contracts/objects/variants";
import { taskStatusLabels, taskStatusValues } from "@substrate/contracts/tasks";
import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import {
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";

import "@xyflow/react/base.css";
import { arrangeWorkflowGraph } from "./workflow-arrangement";
import { statusColorStyle } from "./workflow-color";
import {
  addTransition,
  autoPositions,
  canConnect,
  connectionIssue,
  edgeId,
  reconnectTransition,
} from "./workflow-model";
import { routeWorkflowEdge } from "./workflow-routing";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PageToolbar } from "@/components/layout/page-layout";
import { TaskStatusIcon } from "@/components/tasks/task-cues/task-status-icon";
import { useTheme } from "@/components/theme/theme-context";
import { Button } from "@/components/ui/button";
import {
  Background,
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodes,
  useReactFlow,
  useReactFlowStoreApi,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { cn } from "cn";
import { Flag, GitBranch, LayoutGrid, Maximize2, ZoomIn, ZoomOut } from "lucide-react";

type StatusNode = Node<
  {
    state: LifecycleState;
    initial: boolean;
    restricted: boolean;
    editable: boolean;
    connectionState?: "source" | "target" | "unavailable";
    connectionLabel?: string;
  },
  "status"
>;
type WorkflowEdge = Edge<{ requirements: number; onInspect: () => void }, "transition">;
const nodeTypes = { status: Status };
const edgeTypes = { transition: TransitionEdge };

function Status({ data, selected }: NodeProps<StatusNode>) {
  const { state, restricted, editable, connectionState } = data;
  const connectable = editable && !state.retired;
  return (
    <div
      className={cn(
        "relative w-56 rounded-lg border bg-card p-4 text-card-foreground shadow-sm",
        selected ? "border-primary ring-2 ring-primary/20" : "border-border",
        (state.retired || connectionState === "unavailable") && "opacity-50",
        connectionState === "source" && "ring-2 ring-primary",
        connectionState === "target" && "border-dashed border-primary",
      )}
    >
      {restricted && (
        <Handle
          type="target"
          position={Position.Left}
          isConnectable={connectable}
          isConnectableStart={false}
          aria-label={`Connect to ${state.name}`}
          className="!size-5 !border-4 !border-background !bg-muted-foreground"
        />
      )}
      <StatusDetails state={state} initial={data.initial} />
      {restricted && (
        <Handle
          type="source"
          position={Position.Right}
          isConnectable={connectable && !state.terminal}
          aria-label={`Connect from ${state.name}`}
          className="!size-5 !border-4 !border-background !bg-muted-foreground"
        />
      )}
      {connectionState && (
        <p className="pointer-events-none absolute -top-6 left-0 bg-background px-1 text-xs text-muted-foreground">
          {
            {
              source: "From here",
              target: data.connectionLabel ?? "Choose destination",
              unavailable: "Unavailable",
            }[connectionState]
          }
        </p>
      )}
    </div>
  );
}

function StatusDetails({ state, initial }: { state: LifecycleState; initial: boolean }) {
  const category =
    taskStatusValues.find((category) => category === state.category) ?? "not_started";
  const required = state.requiredFieldIds?.length ?? 0;
  return (
    <>
      <div className="flex items-center gap-2">
        {/* oxlint-disable shadcn/no-inline-styles -- This helper sets only a CSS custom property for the saved, user-selected status color. */}
        <span
          className="text-(--workflow-status-color) [&_svg]:text-inherit"
          style={statusColorStyle(state.color)}
          aria-hidden
        >
          <TaskStatusIcon status={category} />
        </span>
        {/* oxlint-enable shadcn/no-inline-styles */}
        <span className="min-w-0 flex-1 truncate text-base font-medium">
          {state.name || "Untitled status"}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>{taskStatusLabels[category]}</span>
        {initial && (
          <span className="flex items-center gap-1">
            <Flag className="size-3" />
            Initial
          </span>
        )}
        {state.terminal && <span>Terminal</span>}
        {state.retired && <span>Retired</span>}
      </div>
      {required > 0 && (
        <p className="mt-2 text-sm text-muted-foreground">
          {required} required {required === 1 ? "field" : "fields"}
        </p>
      )}
    </>
  );
}

function TransitionEdge(props: EdgeProps<WorkflowEdge>) {
  const nodes = useNodes<StatusNode>();
  const { path, label } = routeWorkflowEdge({
    source: { x: props.sourceX, y: props.sourceY },
    target: { x: props.targetX, y: props.targetY },
    sourceId: props.source,
    targetId: props.target,
    obstacles: nodes.map((node) => ({
      id: node.id,
      x: node.position.x,
      y: node.position.y,
      width: node.measured?.width ?? 224,
      height: node.measured?.height ?? 96,
    })),
  });
  const labelStyle: CSSProperties & { "--edge-x": string; "--edge-y": string } = {
    "--edge-x": `${label.x}px`,
    "--edge-y": `${label.y}px`,
  };
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        markerEnd={props.markerEnd}
        className={
          props.selected ? "!stroke-primary !stroke-3" : "!stroke-muted-foreground !stroke-2"
        }
        interactionWidth={24}
      />
      {!!props.data?.requirements && (
        <EdgeLabelRenderer>
          {/* oxlint-disable shadcn/no-unknown-classes -- React Flow uses these classes to exclude edge controls from drag and pan. */}
          <div
            className="nodrag nopan pointer-events-auto absolute top-(--edge-y) left-(--edge-x) -translate-x-1/2 -translate-y-1/2"
            style={labelStyle}
          >
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={props.data.onInspect}
              aria-label={`Edit ${props.data.requirements} transition requirements`}
            >
              {props.data.requirements} required
            </Button>
          </div>
          {/* oxlint-enable shadcn/no-unknown-classes */}
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export type WorkflowCanvasHandle = { cancelConnection: () => void };

type CanvasProps = {
  ref?: Ref<WorkflowCanvasHandle>;
  workflow: Lifecycle;
  positions: ProjectTaskConfiguration["positions"];
  editable: boolean;
  selectedStatus?: string;
  selectedEdge?: string;
  onStatus: (id: string) => void;
  onEdge: (id: string) => void;
  onClear: () => void;
  onWorkflow: (workflow: Lifecycle) => void;
  onPositions: (positions: ProjectTaskConfiguration["positions"]) => void;
};

export function WorkflowCanvas(props: CanvasProps) {
  return (
    <ReactFlowProvider
      key={`${props.workflow.id}:${props.editable}:${props.workflow.transitions !== undefined}`}
    >
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}

const fitOptions = { padding: "32px", maxZoom: 1 } as const;

function ViewActions({
  workflow,
  positions,
  editable,
  selectedStatus,
  selectedEdge,
  onPositions,
}: Pick<
  CanvasProps,
  "workflow" | "positions" | "editable" | "selectedStatus" | "selectedEdge" | "onPositions"
>) {
  const flow = useReactFlow<StatusNode, WorkflowEdge>();
  const fitAfterLayout = useRef<CanvasProps["positions"] | null>(null);
  useEffect(() => {
    if (fitAfterLayout.current === positions) {
      void flow.fitView(fitOptions);
      fitAfterLayout.current = null;
    }
  }, [positions, flow]);
  const arrange = () => {
    const arranged = arrangeWorkflowGraph(workflow);
    const changed = Object.entries(arranged).some(
      ([id, position]) => positions[id]?.x !== position.x || positions[id].y !== position.y,
    );
    if (!changed) {
      fitAfterLayout.current = null;
      void flow.fitView(fitOptions);
      return;
    }
    const next = { ...positions, ...arranged };
    fitAfterLayout.current = next;
    onPositions(next);
  };
  const actualSize = () => {
    const edge = workflow.transitions?.find(({ from, to }) => edgeId(from, to) === selectedEdge);
    const selected = workflow.states.find((state) => state.id === selectedStatus);
    const ids = edge ? [edge.from, edge.to] : [selected?.id ?? workflow.initialStateId];
    void flow.fitView({ ...fitOptions, nodes: ids.map((id) => ({ id })), minZoom: 1 });
  };
  return (
    <div className="flex items-center gap-0.5" role="group" aria-label="Workflow view">
      <IconAction type="button" label="Auto arrange" disabled={!editable} onClick={arrange}>
        <LayoutGrid />
      </IconAction>
      <IconAction type="button" label="Fit workflow" onClick={() => void flow.fitView(fitOptions)}>
        <Maximize2 />
      </IconAction>
      <IconAction type="button" size="xs" label="Actual size (100%)" onClick={actualSize}>
        100%
      </IconAction>
      <IconAction type="button" label="Zoom out" onClick={() => void flow.zoomOut()}>
        <ZoomOut />
      </IconAction>
      <IconAction type="button" label="Zoom in" onClick={() => void flow.zoomIn()}>
        <ZoomIn />
      </IconAction>
    </div>
  );
}

type Mode = "select" | "connect";

function CanvasToolbar({
  mode,
  onMode,
  editable,
  transitions,
  source,
  message,
  actions,
}: {
  actions: ReactNode;
  mode: Mode;
  onMode: (mode: Mode) => void;
  editable: boolean;
  transitions?: number;
  source?: string;
  message: string;
}) {
  let hint = "Select or drag cards.";
  if (mode === "connect") hint = "Click a source card, then a destination. Escape cancels.";
  if (source !== undefined)
    hint = `Choose a destination for ${source}. Dashed cards are valid. Escape cancels.`;
  return (
    <>
      <PageToolbar variant="pane" label="Workflow canvas actions" actions={actions}>
        <div
          className="flex items-center gap-2"
          role="group"
          aria-label="Workflow interaction mode"
        >
          <Button
            type="button"
            variant="outline"
            size="xs"
            aria-pressed={mode === "select"}
            onClick={() => onMode("select")}
          >
            Select
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            aria-pressed={mode === "connect"}
            disabled={!editable || transitions === undefined}
            onClick={() => onMode("connect")}
          >
            Connect
          </Button>
          {(source !== undefined || mode === "connect") && (
            <Button type="button" variant="ghost" size="xs" onClick={() => onMode("select")}>
              Cancel
            </Button>
          )}
          <GitBranch className="size-3 text-muted-foreground" />
          <span className="text-xs text-muted-foreground">
            {transitions === undefined ? "Free movement" : `${transitions} transitions`}
          </span>
        </div>
      </PageToolbar>
      <p className="px-4 py-2 text-xs text-muted-foreground" role="status" aria-live="polite">
        {message || hint}
      </p>
    </>
  );
}

const directions = new Map([
  ["ArrowLeft", { x: -1, y: 0 }],
  ["ArrowRight", { x: 1, y: 0 }],
  ["ArrowUp", { x: 0, y: -1 }],
  ["ArrowDown", { x: 0, y: 1 }],
]);

function Canvas({
  ref,
  workflow,
  positions,
  editable,
  selectedStatus,
  selectedEdge,
  onStatus,
  onEdge,
  onClear,
  onWorkflow,
  onPositions,
}: CanvasProps) {
  const { resolvedTheme } = useTheme();
  const { optionsStore, connectionStore } = useReactFlowStoreApi();
  const [mode, setMode] = useState<Mode>("select");
  const [sourceId, setSourceId] = useState<string>();
  const [message, setMessage] = useState("");
  const connectionActive = useRef(false);
  const reconnecting = useRef<WorkflowEdge | null>(null);
  const [reconnectingView, setReconnectingView] = useState<{
    edge: WorkflowEdge;
    endpoint: "source" | "target";
  }>();
  const cancelConnection = () => {
    optionsStore.getState().cancelConnection();
    optionsStore.getState().updateConnectionClickStart(null);
    setSourceId(undefined);
    connectionActive.current = false;
    reconnecting.current = null;
    setReconnectingView(undefined);
    setMessage("");
  };
  const changeMode = (next: Mode) => {
    cancelConnection();
    setMode(next);
  };
  useImperativeHandle(ref, () => ({ cancelConnection: () => changeMode("select") }));
  const connect = (source: string, target: string) => {
    if (!editable) return;
    const previous = reconnecting.current;
    const next = previous
      ? reconnectTransition(workflow, previous.id, source, target)
      : addTransition(workflow, source, target);
    if (next === workflow) {
      setMessage(connectionIssue(workflow, source, target) ?? "Transition unchanged.");
      return;
    }
    onWorkflow(next);
    cancelConnection();
    onEdge(edgeId(source, target));
    setMessage(previous ? "Transition updated. Requirements kept." : "Transition added.");
  };
  const [dragPositions, setDragPositions] = useState<ProjectTaskConfiguration["positions"]>({});
  const defaults = useMemo(() => autoPositions(workflow), [workflow]);
  const savedPositions = new Map(Object.entries({ ...defaults, ...positions }));
  const currentPositions = new Map(Object.entries(dragPositions));
  const names = new Map(workflow.states.map((state) => [state.id, state.name]));
  const connectionState = (state: LifecycleState): StatusNode["data"]["connectionState"] => {
    if (reconnectingView) {
      const { edge: previous, endpoint } = reconnectingView;
      const source = endpoint === "source" ? state.id : previous.source;
      const target = endpoint === "target" ? state.id : previous.target;
      return reconnectTransition(workflow, previous.id, source, target) !== workflow
        ? "target"
        : "unavailable";
    }
    if (sourceId) {
      if (state.id === sourceId) return "source";
      if (canConnect(workflow, sourceId, state.id)) return "target";
      return "unavailable";
    }
    if (mode === "connect" && (state.terminal || state.retired)) return "unavailable";
  };
  const nodes: StatusNode[] = workflow.states.map((state) => ({
    id: state.id,
    type: "status",
    position: currentPositions.get(state.id) ?? savedPositions.get(state.id)!,
    selected: selectedStatus === state.id,
    selectable: mode === "select",
    ariaLabel: `${state.name}, ${state.retired ? "retired, " : ""}${state.id === workflow.initialStateId ? "initial, " : ""}${state.terminal ? "terminal, " : ""}${state.category}`,
    data: {
      state,
      initial: state.id === workflow.initialStateId,
      restricted: workflow.transitions !== undefined,
      editable,
      connectionState: connectionState(state),
      connectionLabel: reconnectingView?.endpoint === "source" ? "Choose source" : undefined,
    },
  }));
  const edges: WorkflowEdge[] = (workflow.transitions ?? []).map(
    ({ from, to, requiredFieldIds }) => {
      const id = edgeId(from, to);
      return {
        id,
        source: from,
        target: to,
        type: "transition",
        selected: selectedEdge === id,
        markerEnd: { type: MarkerType.ArrowClosed, color: "var(--muted-foreground)" },
        ariaLabel: `Transition from ${names.get(from)} to ${names.get(to)}`,
        data: {
          requirements: requiredFieldIds?.length ?? 0,
          onInspect: () => onEdge(id),
        },
      };
    },
  );
  return (
    <div
      className="flex h-128 min-w-0 flex-col overflow-hidden bg-inset"
      role="region"
      aria-label={`${workflow.name} workflow canvas`}
      onKeyDownCapture={(event) => {
        const target = event.target;
        if (event.key === "Escape") {
          changeMode("select");
          onClear();
          event.stopPropagation();
          return;
        }
        const direction = directions.get(event.key);
        if (!editable || mode !== "select" || !direction) return;
        if (!(target instanceof HTMLElement)) return;
        const statusId = target.closest<HTMLElement>(".react-flow__node")?.dataset.id;
        if (!statusId) return;
        const position = savedPositions.get(statusId);
        if (!position) return;
        event.preventDefault();
        event.stopPropagation();
        const step = event.shiftKey ? 20 : 5;
        const x = position.x + direction.x * step;
        const y = position.y + direction.y * step;
        onPositions({ ...positions, [statusId]: { x, y } });
      }}
    >
      <CanvasToolbar
        mode={mode}
        onMode={changeMode}
        editable={editable}
        transitions={workflow.transitions?.length}
        message={message}
        source={sourceId ? (names.get(sourceId) ?? "this status") : undefined}
        actions={
          <ViewActions
            workflow={workflow}
            positions={positions}
            editable={editable}
            selectedStatus={selectedStatus}
            selectedEdge={selectedEdge}
            onPositions={onPositions}
          />
        }
      />
      <div className="min-h-0 flex-1">
        <ReactFlow<StatusNode, WorkflowEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          forceColorMode={resolvedTheme}
          fitView
          fitViewOptions={fitOptions}
          minZoom={0.2}
          maxZoom={1.75}
          nodesDraggable={editable && mode === "select"}
          nodesConnectable={editable && workflow.transitions !== undefined}
          connectOnClick
          edgesReconnectable={editable}
          deleteKeyCode={null}
          multiSelectionKeyCode={null}
          selectionKeyCode={null}
          onNodeClick={(event, node) => {
            if (event.target instanceof Element && event.target.closest(".react-flow__handle"))
              return;
            if (mode !== "connect" || !editable || workflow.transitions === undefined) {
              onStatus(node.id);
              return;
            }
            if (sourceId) connect(sourceId, node.id);
            else if (node.data.state.terminal || node.data.state.retired)
              setMessage("Choose an active, non-terminal source status.");
            else {
              connectionActive.current = true;
              setSourceId(node.id);
              optionsStore
                .getState()
                .updateConnectionClickStart({ nodeId: node.id, type: "source", id: null });
              setMessage("");
            }
          }}
          onEdgeClick={(_, edge) => onEdge(edge.id)}
          onPaneClick={() => {
            cancelConnection();
            onClear();
          }}
          onConnectStart={(_, handle) => {
            connectionActive.current = true;
            if (!reconnecting.current) setMessage("");
            if (handle.handleType === "source") setSourceId(handle.nodeId ?? undefined);
          }}
          onClickConnectStart={(_, handle) => {
            if (handle.handleType === "source") {
              connectionActive.current = true;
              setSourceId(handle.nodeId ?? undefined);
              setMessage("");
            }
          }}
          onClickConnectEnd={(event) => {
            const start = connectionStore.getState().connectionClickStartHandle;
            const handle =
              event.target instanceof Element
                ? event.target.closest<HTMLElement>(".react-flow__handle")
                : null;
            if (start && handle?.dataset.nodeid && start.type === "source") {
              const issue = connectionIssue(workflow, start.nodeId, handle.dataset.nodeid);
              if (issue) setMessage(issue);
            }
            setSourceId(undefined);
            connectionActive.current = false;
          }}
          onConnectEnd={(_, connection) => {
            if (!connection.isValid) {
              if (!reconnecting.current && connection.fromNode && connection.toNode) {
                setMessage(
                  connectionIssue(workflow, connection.fromNode.id, connection.toNode.id) ??
                    "Connection not added.",
                );
              }
              setSourceId(undefined);
              connectionActive.current = false;
            }
          }}
          onReconnectStart={(_, edge, handleType) => {
            // React Flow reports the fixed handle, opposite the endpoint being moved.
            const endpoint = handleType === "source" ? "target" : "source";
            reconnecting.current = edge;
            setReconnectingView({ edge, endpoint });
            setSourceId(endpoint === "target" ? edge.source : undefined);
            setMessage(`Choose a new ${endpoint} endpoint. Requirements will be kept.`);
          }}
          onReconnect={(edge, connection) => {
            if (reconnecting.current?.id !== edge.id) return;
            connect(connection.source, connection.target);
          }}
          onReconnectEnd={() => {
            if (reconnecting.current)
              setMessage("Transition unchanged. Original path and requirements kept.");
            reconnecting.current = null;
            setReconnectingView(undefined);
            setSourceId(undefined);
          }}
          onNodesChange={(changes) => {
            for (const change of changes) {
              if (change.type !== "position" || !change.position) {
                if (change.type === "select" && change.selected) onStatus(change.id);
                continue;
              }
              if (editable && change.dragging !== false) {
                const position = change.position;
                setDragPositions((current) => ({ ...current, [change.id]: position }));
              }
            }
          }}
          onEdgesChange={(changes) => {
            for (const change of changes)
              if (change.type === "select" && change.selected) onEdge(change.id);
          }}
          onNodeDragStop={(_, node) => {
            if (!editable) return;
            onPositions({ ...positions, [node.id]: node.position });
            setDragPositions({});
          }}
          isValidConnection={(connection) =>
            reconnecting.current
              ? reconnectTransition(
                  workflow,
                  reconnecting.current.id,
                  connection.source,
                  connection.target,
                ) !== workflow
              : canConnect(workflow, connection.source, connection.target)
          }
          onConnect={({ source, target }) => {
            if (connectionActive.current) connect(source, target);
          }}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={24} size={1.5} color="var(--border)" />
        </ReactFlow>
      </div>
    </div>
  );
}
