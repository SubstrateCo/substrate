import type { InteractionProfileType } from "@substrate/contracts/context/interactions";
import { recordTypes } from "@substrate/contracts/records";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

import "@xyflow/react/base.css";
import { InteractionRecordLink } from "../interaction-link";
import type { getInteractionProfile } from "@/api/context/interactions";
import { entityKinds } from "@/components/context/entity-kinds";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { boardCardTarget } from "@/components/layout/board";
import { relationLabel } from "@/components/records/related/relation-label";
import { useTheme } from "@/components/theme/theme-context";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { eventDate } from "@/lib/calendar/events/days";
import { calendarLink, recordLink } from "@/lib/navigation/record-links";
import { calendarEventOptions } from "@/queries/calendar/options";
import {
  Background,
  BackgroundVariant,
  Handle,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { cn } from "cn";
import { Building2, Link2, Maximize2, UserRound, ZoomIn, ZoomOut } from "lucide-react";

type InteractionConnection = Awaited<
  ReturnType<typeof getInteractionProfile>
>["connections"][number];
type ConnectionType = InteractionConnection["entityType"];

/** Each record type keeps one colour across its edge, dot, and icon. */
const tones = {
  company: { text: "text-chart-1", fill: "bg-chart-1", stroke: "var(--chart-1)" },
  contact: { text: "text-chart-2", fill: "bg-chart-2", stroke: "var(--chart-2)" },
  deal: { text: "text-chart-4", fill: "bg-chart-4", stroke: "var(--chart-4)" },
  calendar_event: { text: "text-chart-3", fill: "bg-chart-3", stroke: "var(--chart-3)" },
  task: { text: "text-chart-5", fill: "bg-chart-5", stroke: "var(--chart-5)" },
  other: { text: "text-chart-6", fill: "bg-chart-6", stroke: "var(--chart-6)" },
};
type Tone = keyof typeof tones;
const toneByType: Partial<Record<ConnectionType, Tone>> = {
  company: "company",
  contact: "contact",
  deal: "deal",
  calendar_event: "calendar_event",
  task: "task",
};
const toneOf = (type: ConnectionType): Tone => toneByType[type] ?? "other";

/** Saved relationships are structural; explicit record links are drawn dashed. */
const isLink = (connection: InteractionConnection) =>
  connection.relation === "related_to" || connection.relation === "created_from";

type SubjectNode = Node<{ title: string; type: InteractionProfileType; count: number }, "subject">;
type ClusterNode = Node<{ type: ConnectionType; count: number }, "cluster">;
type ConnectionNode = Node<{ connection: InteractionConnection }, "connection">;
type GraphNode = SubjectNode | ClusterNode | ConnectionNode;

// Not "group": React Flow styles that built-in node type with a frame.
const nodeTypes = { subject: Subject, cluster: ClusterLabel, connection: Connection };
const fitPadding = "32px";

// Node sizes, in flow units, that the layout reserves. The node components use the same widths.
const nodeWidth = 224;
const nodeHeight = 58;
const labelHeight = 28;
const rowGap = 8;
const groupGap = 32;
const columnGap = 72;
const stackIndent = 64;
/** Wide enough for a column on each side of the profile. */
const wideFrom = 760;

/**
 * A profile and its saved connections as a graph: the profile in the middle, and each record type
 * in its own cluster to the left or right. On narrow screens the clusters stack under the profile.
 */
export function RelationshipMap(props: {
  title: string;
  type: InteractionProfileType;
  connections: InteractionConnection[];
}) {
  const frame = useRef<HTMLDivElement>(null);
  const wide = useWideFrame(frame);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="text-sm text-muted-foreground">
          Saved affiliations and explicit record links. Names in summaries do not establish a
          relationship.
        </p>
        <Legend />
      </div>
      <div
        ref={frame}
        role="region"
        aria-label="Relationship map"
        className={cn(
          "relative min-h-96 flex-1 overflow-hidden rounded-xl border bg-inset",
          !props.connections.length && "flex flex-col",
        )}
      >
        {props.connections.length ? (
          wide !== undefined && (
            <ReactFlowProvider key={wide ? "wide" : "narrow"}>
              <Graph {...props} wide={wide} />
            </ReactFlowProvider>
          )
        ) : (
          <ContentNotice icon={Link2} title="No saved connections you can access" />
        )}
      </div>
    </div>
  );
}

function useWideFrame(frame: React.RefObject<HTMLDivElement | null>) {
  const [wide, setWide] = useState<boolean>();
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node) return;
    const observer = new ResizeObserver(() => setWide(node.clientWidth >= wideFrom));
    observer.observe(node);
    return () => observer.disconnect();
  }, [frame]);
  return wide;
}

function Graph({
  title,
  type,
  connections,
  wide,
}: {
  title: string;
  type: InteractionProfileType;
  connections: InteractionConnection[];
  wide: boolean;
}) {
  const { resolvedTheme } = useTheme();
  const [active, setActive] = useState<string>();
  const layout = useMemo(
    () => layoutGraph(title, type, connections, wide),
    [title, type, connections, wide],
  );
  const edges = useMemo(
    () =>
      layout.edges.map((edge) => ({
        ...edge,
        style: {
          ...edge.style,
          strokeWidth: edge.target === active ? 2.5 : 1.5,
          opacity: active && edge.target !== active ? 0.25 : 0.8,
        },
      })),
    [layout.edges, active],
  );
  return (
    <ReactFlow<GraphNode>
      nodes={layout.nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      forceColorMode={resolvedTheme}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      edgesFocusable={false}
      zoomOnScroll={false}
      zoomOnDoubleClick={false}
      preventScrolling={false}
      minZoom={0.3}
      maxZoom={1.5}
      fitView={wide}
      fitViewOptions={{ padding: fitPadding, maxZoom: 1 }}
      defaultViewport={{ x: 24, y: 24, zoom: 1 }}
      onNodeMouseEnter={(_, node) => setActive(node.id)}
      onNodeMouseLeave={() => setActive(undefined)}
      proOptions={{ hideAttribution: true }}
      className="bg-transparent"
    >
      <Background variant={BackgroundVariant.Dots} gap={20} size={1.5} color="var(--border)" />
      <Panel position="bottom-right">
        <ZoomTools />
      </Panel>
    </ReactFlow>
  );
}

/** Positions every node and joins each connection to the profile. */
function layoutGraph(
  title: string,
  type: InteractionProfileType,
  connections: InteractionConnection[],
  wide: boolean,
) {
  const groups = [...Map.groupBy(connections, (connection) => connection.entityType)];
  const nodes: GraphNode[] = [];
  const edges: Edge[] = [];
  const subjectId = "subject";
  const fixed = { draggable: false, selectable: false } as const;
  const stack = (side: typeof groups, x: number, top: number, handle: Position, from: string) => {
    let y = top;
    for (const [entityType, members] of side) {
      nodes.push({
        id: `cluster:${entityType}`,
        type: "cluster",
        position: { x, y },
        data: { type: entityType, count: members.length },
        focusable: false,
        ...fixed,
      });
      y += labelHeight;
      for (const connection of members) {
        const id = `${connection.entityId}:${connection.relation}`;
        nodes.push({
          id,
          type: "connection",
          position: { x, y },
          data: { connection },
          ...fixed,
        });
        edges.push({
          id: `edge:${id}`,
          source: subjectId,
          sourceHandle: from,
          target: id,
          targetHandle: handle,
          type: wide ? "default" : "smoothstep",
          style: {
            stroke: wide ? tones[toneOf(connection.entityType)].stroke : "var(--muted-foreground)",
            strokeDasharray: isLink(connection) ? "5 5" : undefined,
          },
        });
        y += nodeHeight + rowGap;
      }
      y += groupGap - rowGap;
    }
    return y - groupGap;
  };
  const height = (side: typeof groups) =>
    side.reduce(
      (sum, [, members]) => sum + labelHeight + members.length * (nodeHeight + rowGap) + groupGap,
      -groupGap - rowGap,
    );
  const subject = (position: { x: number; y: number }) =>
    nodes.push({
      id: subjectId,
      type: "subject",
      position,
      data: { title, type, count: connections.length },
      ...fixed,
    });
  if (wide) {
    const [left, right] = balance(groups);
    subject({ x: nodeWidth + columnGap, y: -nodeHeight / 2 });
    stack(left, 0, -height(left) / 2, Position.Right, Position.Left);
    stack(right, 2 * (nodeWidth + columnGap), -height(right) / 2, Position.Left, Position.Right);
  } else {
    subject({ x: 0, y: 0 });
    stack(groups, stackIndent, nodeHeight + groupGap, Position.Left, Position.Bottom);
  }
  return { nodes, edges };
}

/** Splits the groups between the two sides so both hold about as many records. */
function balance<T extends [unknown, unknown[]]>(groups: T[]) {
  const sides: [T[], T[]] = [[], []];
  const counts = [0, 0];
  for (const group of groups) {
    const side = counts[1]! <= counts[0]! ? 1 : 0;
    sides[side].push(group);
    counts[side]! += group[1].length;
  }
  return sides;
}

/** A handle that only anchors edges; nothing connects by hand. */
function Anchor({ type, position }: Pick<ComponentProps<typeof Handle>, "type" | "position">) {
  return (
    <Handle
      type={type}
      id={position}
      position={position}
      isConnectable={false}
      className="opacity-0"
    />
  );
}

function Subject({ data }: NodeProps<SubjectNode>) {
  const Icon = data.type === "person" ? UserRound : Building2;
  return (
    <div className="relative flex w-56 items-center gap-3 rounded-xl border bg-surface px-4 py-3 shadow-surface">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-foreground text-background">
        <Icon aria-hidden className="size-5" />
      </span>
      <div className="min-w-0">
        <p className="truncate text-base font-medium">{data.title}</p>
        <p className="text-xs text-muted-foreground">
          {data.count === 1 ? "1 connection" : `${data.count} connections`}
        </p>
      </div>
      <Anchor type="source" position={Position.Left} />
      <Anchor type="source" position={Position.Right} />
      {/* The stacked layout's trunk drops from under the icon, left of the indented nodes. */}
      <span className="absolute bottom-0 left-9">
        <Anchor type="source" position={Position.Bottom} />
      </span>
    </div>
  );
}

function ClusterLabel({ data }: NodeProps<ClusterNode>) {
  return (
    <div className="flex w-56 items-center gap-2 px-1">
      <span aria-hidden className={cn("size-2 rounded-full", tones[toneOf(data.type)].fill)} />
      <span className="text-xs font-medium text-muted-foreground">
        {recordTypes[data.type].plural}
      </span>
      <span className="text-xs text-muted-foreground tabular-nums">{data.count}</span>
    </div>
  );
}

function Connection({ data: { connection } }: NodeProps<ConnectionNode>) {
  const { icon: Icon } = entityKinds[connection.entityType];
  return (
    <div className="relative flex w-56 items-center gap-3 rounded-lg border bg-surface px-3 py-2.5 shadow-surface hover:border-ring">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
        <Icon aria-hidden className={cn("size-4", tones[toneOf(connection.entityType)].text)} />
      </span>
      <div className="min-w-0 flex-1">
        <ConnectionLink connection={connection} className={cn(boardCardTarget, "block truncate")}>
          {connection.title}
        </ConnectionLink>
        <p className="truncate text-xs text-muted-foreground">
          {relationLabel(connection.relation, connection.direction)}
        </p>
      </div>
      {connection.archived && <Tag>Archived</Tag>}
      <Anchor type="target" position={Position.Left} />
      <Anchor type="target" position={Position.Right} />
    </div>
  );
}

function ZoomTools() {
  const flow = useReactFlow();
  const tools = [
    { label: "Zoom in", icon: ZoomIn, run: () => void flow.zoomIn() },
    { label: "Zoom out", icon: ZoomOut, run: () => void flow.zoomOut() },
    {
      label: "Fit to view",
      icon: Maximize2,
      run: () => void flow.fitView({ padding: fitPadding, maxZoom: 1 }),
    },
  ];
  return (
    <div
      role="group"
      aria-label="Map view"
      className="flex gap-0.5 rounded-lg border bg-surface p-0.5 shadow-surface"
    >
      {tools.map(({ label, icon: Icon, run }) => (
        <ActionTooltip key={label} label={label}>
          <Button variant="ghost" size="icon-sm" aria-label={label} onClick={run}>
            <Icon aria-hidden />
          </Button>
        </ActionTooltip>
      ))}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex items-center gap-4 text-xs text-muted-foreground" aria-hidden>
      <span className="flex items-center gap-1.5">
        <svg className="h-2 w-5 overflow-visible">
          <path d="M 0 4 H 20" strokeWidth={1.5} className="stroke-muted-foreground" />
        </svg>
        Saved relationship
      </span>
      <span className="flex items-center gap-1.5">
        <svg className="h-2 w-5 overflow-visible">
          <path
            d="M 0 4 H 20"
            strokeDasharray="4 4"
            strokeWidth={1.5}
            className="stroke-muted-foreground"
          />
        </svg>
        Record link
      </span>
    </div>
  );
}

function ConnectionLink({
  connection,
  className,
  children,
}: {
  connection: InteractionConnection;
  className: string;
  children: ReactNode;
}) {
  const { organizationId } = useWorkspaceScope();
  if (connection.entityType === "contact" || connection.entityType === "company")
    return (
      <Link
        to="/interactions"
        search={(previous) => ({
          ...previous,
          workspaceId: organizationId,
          section: connection.entityType === "contact" ? "person" : "company",
          profileId: connection.entityId,
          recordId: undefined,
          tab: undefined,
          days: "all",
        })}
        className={className}
      >
        {children}
      </Link>
    );
  if (connection.entityType === "calendar_event")
    return (
      <MeetingLink connection={connection} className={className}>
        {children}
      </MeetingLink>
    );
  if (connection.entityType === "contact_interaction")
    return (
      <InteractionRecordLink entityId={connection.entityId} className={className}>
        {children}
      </InteractionRecordLink>
    );
  return (
    <Link {...recordLink(organizationId, connection)} className={className}>
      {children}
    </Link>
  );
}

function MeetingLink({
  connection,
  className,
  children,
}: {
  connection: InteractionConnection;
  className: string;
  children: ReactNode;
}) {
  const { organizationId } = useWorkspaceScope();
  const event = useQuery(calendarEventOptions(organizationId, connection.entityId)).data;
  const date = event ? eventDate(event) : undefined;
  return (
    <Link {...calendarLink(organizationId, connection.entityId, date)} className={className}>
      {children}
    </Link>
  );
}
