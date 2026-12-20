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
  type Ref,
} from "react";

import "@xyflow/react/base.css";
import { statusColorStyle } from "./workflow-color";
import {
  addTransition,
  autoPositions,
  canConnect,
  connectionIssue,
  edgeId,
  reconnectTransition,
} from "./workflow-model";
import { arrangeWorkflow, routeWorkflowEdge } from "./workflow-routing";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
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
  const { state, initial, restricted, editable, connectionState } = data;
  const category =
    taskStatusValues.find((category) => category === state.category) ?? "not_started";
  return (
    <div
      className={cn(
        "relative w-56 rounded-lg border bg-card p-4 text-card-foreground shadow-sm",
        selected ? "border-primary ring-2 ring-primary/20" : "border-border",
        state.retired && "opacity-50",
        connectionState === "source" && "ring-2 ring-primary",
        connectionState === "target" && "border-dashed border-primary",
        connectionState === "unavailable" && "opacity-50",
      )}
    >
      {restricted && (
        <Handle
          type="target"
          position={Position.Left}
          isConnectable={editable && !state.retired}
          isConnectableStart={false}
          aria-label={`Connect to ${state.name}`}
          className="!size-5 !border-4 !border-background !bg-muted-foreground"
        />
      )}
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
      {!!state.requiredFieldIds?.length && (
        <p className="mt-2 text-sm text-muted-foreground">
          {state.requiredFieldIds.length} required{" "}
          {state.requiredFieldIds.length === 1 ? "field" : "fields"}
        </p>
      )}
      {restricted && (
        <Handle
          type="source"
          position={Position.Right}
          isConnectable={editable && !state.retired && !state.terminal}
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

export function WorkflowCanvas(props: {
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
}) {
  return (
    <ReactFlowProvider
      key={`${props.workflow.id}:${props.editable}:${props.workflow.transitions !== undefined}`}
    >
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}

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
}: Parameters<typeof WorkflowCanvas>[0]) {
  const { resolvedTheme } = useTheme();
  const flow = useReactFlow<StatusNode, WorkflowEdge>();
  const { optionsStore, connectionStore } = useReactFlowStoreApi();
  const [mode, setMode] = useState<"select" | "connect">("select");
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
  useImperativeHandle(ref, () => ({
    cancelConnection: () => {
      cancelConnection();
      setMode("select");
    },
  }));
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
  const fitAfterLayout = useRef<ProjectTaskConfiguration["positions"] | null>(null);
  const defaults = useMemo(() => autoPositions(workflow), [workflow]);
  const savedPositions = new Map(Object.entries(positions));
  const currentPositions = new Map(Object.entries(dragPositions));
  const defaultPositions = new Map(Object.entries(defaults));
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
  let hint = "Select or drag cards.";
  if (mode === "connect") hint = "Click a source card, then a destination. Escape cancels.";
  if (sourceId)
    hint = `Choose a destination for ${workflow.states.find((state) => state.id === sourceId)?.name ?? "this status"}. Dashed cards are valid. Escape cancels.`;
  const nodes: StatusNode[] = workflow.states.map((state) => ({
    id: state.id,
    type: "status",
    position:
      currentPositions.get(state.id) ??
      savedPositions.get(state.id) ??
      defaultPositions.get(state.id)!,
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
  const edges: WorkflowEdge[] = (workflow.transitions ?? []).map((transition) => ({
    id: edgeId(transition.from, transition.to),
    source: transition.from,
    target: transition.to,
    type: "transition",
    selected: selectedEdge === edgeId(transition.from, transition.to),
    markerEnd: { type: MarkerType.ArrowClosed, color: "var(--muted-foreground)" },
    ariaLabel: `Transition from ${workflow.states.find((state) => state.id === transition.from)?.name} to ${workflow.states.find((state) => state.id === transition.to)?.name}`,
    data: {
      requirements: transition.requiredFieldIds?.length ?? 0,
      onInspect: () => onEdge(edgeId(transition.from, transition.to)),
    },
  }));
  useEffect(() => {
    if (fitAfterLayout.current && fitAfterLayout.current !== positions) {
      void flow.fitView({ padding: "32px", maxZoom: 1 });
      fitAfterLayout.current = null;
    }
  }, [positions, flow]);
  return (
    <div
      className="flex h-128 min-w-0 flex-col overflow-hidden bg-inset"
      role="region"
      aria-label={`${workflow.name} workflow canvas`}
      onKeyDownCapture={(event) => {
        const target = event.target;
        if (event.key === "Escape") {
          cancelConnection();
          setMode("select");
          onClear();
          event.stopPropagation();
          return;
        }
        if (
          !editable ||
          mode !== "select" ||
          !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
        )
          return;
        if (!(target instanceof HTMLElement)) return;
        const statusId = target.closest<HTMLElement>(".react-flow__node")?.dataset.id;
        if (!statusId) return;
        const position = savedPositions.get(statusId) ?? defaultPositions.get(statusId);
        if (!position) return;
        event.preventDefault();
        event.stopPropagation();
        const step = event.shiftKey ? 20 : 5;
        const x =
          position.x +
          (event.key === "ArrowRight" ? step : 0) -
          (event.key === "ArrowLeft" ? step : 0);
        const y =
          position.y +
          (event.key === "ArrowDown" ? step : 0) -
          (event.key === "ArrowUp" ? step : 0);
        onPositions({ ...positions, [statusId]: { x, y } });
      }}
    >
      <PageToolbar
        variant="pane"
        label="Workflow canvas actions"
        actions={
          <div className="flex items-center gap-0.5" role="group" aria-label="Workflow view">
            <ActionTooltip label="Auto arrange">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Auto arrange"
                disabled={!editable}
                onClick={() => {
                  fitAfterLayout.current = positions;
                  onPositions({ ...positions, ...arrangeWorkflow(workflow) });
                  void flow.fitView({ padding: "32px", maxZoom: 1 });
                }}
              >
                <LayoutGrid />
              </Button>
            </ActionTooltip>
            <ActionTooltip label="Fit workflow">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Fit workflow"
                onClick={() => void flow.fitView({ padding: "32px", maxZoom: 1 })}
              >
                <Maximize2 />
              </Button>
            </ActionTooltip>
            <ActionTooltip label="Actual size (100%)">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                aria-label="Actual size (100%)"
                onClick={() => {
                  const selected = workflow.states.find((state) => state.id === selectedStatus);
                  const ids = selected ? [selected.id] : [workflow.initialStateId];
                  if (selectedEdge) {
                    const transition = workflow.transitions?.find(
                      (edge) => edgeId(edge.from, edge.to) === selectedEdge,
                    );
                    if (transition) ids.splice(0, ids.length, transition.from, transition.to);
                  }
                  void flow.fitView({
                    nodes: ids.map((id) => ({ id })),
                    minZoom: 1,
                    maxZoom: 1,
                    padding: "32px",
                  });
                }}
              >
                100%
              </Button>
            </ActionTooltip>
            <ActionTooltip label="Zoom out">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Zoom out"
                onClick={() => void flow.zoomOut()}
              >
                <ZoomOut />
              </Button>
            </ActionTooltip>
            <ActionTooltip label="Zoom in">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Zoom in"
                onClick={() => void flow.zoomIn()}
              >
                <ZoomIn />
              </Button>
            </ActionTooltip>
          </div>
        }
      >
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
            onClick={() => {
              cancelConnection();
              setMode("select");
            }}
          >
            Select
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            aria-pressed={mode === "connect"}
            disabled={!editable || workflow.transitions === undefined}
            onClick={() => {
              cancelConnection();
              setMode("connect");
            }}
          >
            Connect
          </Button>
          {(sourceId || mode === "connect") && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                cancelConnection();
                setMode("select");
              }}
            >
              Cancel
            </Button>
          )}
          <GitBranch className="size-3 text-muted-foreground" />
          <span className="text-xs text-muted-foreground">
            {workflow.transitions === undefined ? "Free movement" : `${edges.length} transitions`}
          </span>
        </div>
      </PageToolbar>
      <p className="px-4 py-2 text-xs text-muted-foreground" role="status" aria-live="polite">
        {message || hint}
      </p>
      <div className="min-h-0 flex-1">
        <ReactFlow<StatusNode, WorkflowEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          forceColorMode={resolvedTheme}
          fitView
          fitViewOptions={{ padding: "32px", maxZoom: 1 }}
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
