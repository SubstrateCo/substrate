import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useMemo } from "react";

import "@xyflow/react/base.css";
import {
  tableRelationshipGraph,
  relationshipNodeWidth,
  stackRelationshipType,
  type Relationship,
  type RelationshipNode,
  type RelationshipTable,
} from "./relationships-model";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { PageBody } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { entityKinds } from "@/components/records/entity-kinds";
import { useTheme } from "@/components/theme/theme-context";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { tableLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { tableRelationshipsOptions } from "@/queries/tables/relationships";
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getBezierPath,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { ArrowLeft, GitBranch, InfinityIcon, Table2 } from "lucide-react";

type TableMapNode = Node<RelationshipNode & { organizationId: string }, "table">;
type TableMapEdge = Edge<Relationship, "relationship">;
const nodeTypes = { table: TableNode };
const edgeTypes = { relationship: RelationshipEdge };

function recordKind(type?: string) {
  // SAFETY: The membership check limits this key to the shared record-kind map.
  return type && type in entityKinds
    ? entityKinds[type as keyof typeof entityKinds]
    : { label: type === "actor" ? "People" : "Records", icon: Table2 };
}

function TableNode({ data }: NodeProps<TableMapNode>) {
  const kind = recordKind(data.recordType);
  const Icon = data.tableId ? Table2 : kind.icon;
  const name = data.name;
  return (
    <section
      aria-label={`${name} relationships`}
      data-testid={`relationship-node-${data.id}`}
      className="pointer-events-auto w-52 overflow-visible rounded-lg border bg-card text-card-foreground shadow-sm"
    >
      <div className="flex h-9 items-center gap-2 rounded-t-lg border-b bg-muted px-3">
        <Icon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <Heading level={2}>
            {data.tableId ? (
              <Link
                {...tableLink(data.organizationId, data.tableId)}
                className="block cursor-pointer truncate hover:text-primary hover:underline"
                title={data.description || name}
              >
                {name}
              </Link>
            ) : (
              name
            )}
          </Heading>
        </div>
      </div>
      {data.rows.length === 0 ? (
        <p className="flex h-7 items-center px-3 text-xs text-muted-foreground">No relationships</p>
      ) : (
        data.rows.map((row, index) => (
          <div
            key={row.id}
            className={`relative flex px-3 last:rounded-b-lg hover:bg-muted ${stackRelationshipType(row) ? "h-10 flex-col justify-center" : "h-7 items-center justify-between gap-2"}`}
          >
            <Handle
              id={row.id}
              type={row.direction}
              position={row.direction === "source" ? Position.Right : Position.Left}
              isConnectable={false}
              className="!size-2 !rounded-full !border-background !bg-primary"
              aria-hidden="true"
            />
            <p
              className="min-w-0 truncate text-xs"
              title={row.detail === row.name ? row.name : `${row.name} · ${row.detail}`}
            >
              {row.name}
            </p>
            <span className="truncate text-xs text-muted-foreground" title={row.dataType}>
              {row.dataType}
            </span>
            <span className="sr-only">
              Field {index + 1}, {row.multiple ? "zero or more records" : "at most one record"}
            </span>
          </div>
        ))
      )}
    </section>
  );
}

function RelationshipEdge(props: EdgeProps<TableMapEdge>) {
  const { data, sourceX, sourceY, targetX, targetY } = props;
  if (!data) return null;
  const loopBottom = data.loopBottom;
  const many = <InfinityIcon aria-hidden="true" className="size-3.5" />;
  const reach = 16 + (data.lane % 5) * 7;
  let [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
  });
  if (loopBottom !== undefined) {
    labelX = (sourceX + targetX) / 2;
    labelY = loopBottom;
    const x1 = sourceX + reach;
    const x2 = targetX - reach;
    const bend = x1 < x2 ? 10 : -10;
    path = `M ${sourceX} ${sourceY} H ${x1 - 10} q 10 0 10 10 V ${loopBottom - 10} q 0 10 ${bend} 10 H ${x2 - bend} q ${bend} 0 ${bend} -10 V ${targetY + 10} q 0 -10 10 -10 H ${targetX}`;
  }
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        className="!stroke-muted-foreground hover:!stroke-primary"
      />
      <EdgeLabelRenderer>
        <span
          className="pointer-events-auto absolute inline-flex items-center gap-1 rounded-full border bg-card px-2 py-0.5 text-xs font-medium whitespace-nowrap text-foreground shadow-sm"
          title={data.multiple ? "Many-to-Many" : "Many-to-One"}
          // oxlint-disable-next-line shadcn/no-inline-styles -- XYFlow provides the label's canvas coordinates.
          style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
        >
          {!data.multiple && sourceX > targetX ? "1" : many}
          <span className="text-muted-foreground">:</span>
          {data.multiple || sourceX > targetX ? many : "1"}
        </span>
      </EdgeLabelRenderer>
    </>
  );
}

export function TableRelationships({
  organizationId,
  onClose,
}: {
  organizationId: string;
  onClose: () => void;
}) {
  const query = useQuery(tableRelationshipsOptions(organizationId));
  return (
    <PageBody
      variant="pane"
      header={
        <PageHeader
          title="Relationships"
          actions={
            <Button variant="outline" size="sm" onClick={onClose}>
              <ArrowLeft aria-hidden="true" />
              Back to tables
            </Button>
          }
        />
      }
    >
      <ResourceBoundary
        state={resourceState(query)}
        name="table relationships"
        onRetry={() => void query.refetch()}
      >
        {(tables) => (
          <ReactFlowProvider key={organizationId}>
            <RelationshipCanvas tables={tables} organizationId={organizationId} />
          </ReactFlowProvider>
        )}
      </ResourceBoundary>
    </PageBody>
  );
}

function RelationshipCanvas({
  tables,
  organizationId,
}: {
  tables: RelationshipTable[];
  organizationId: string;
}) {
  const { resolvedTheme } = useTheme();
  const graph = useMemo(() => tableRelationshipGraph(tables), [tables]);
  const nodes: TableMapNode[] = graph.nodes.map((node) => ({
    id: node.id,
    type: "table",
    position: node.position,
    width: relationshipNodeWidth,
    height: node.height,
    data: { ...node, organizationId },
  }));
  const edges: TableMapEdge[] = graph.edges.map((edge) => ({
    ...edge,
    type: "relationship",
    data: edge,
    ariaLabel: `${edge.name}, ${edge.multiple ? "many to many" : "many to one"}`,
  }));
  if (!tables.length) {
    return (
      <ContentNotice
        icon={GitBranch}
        title="No tables to map"
        description="Tables you can open and their record fields will appear here."
      />
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="table-relationships-map">
      <div className="relative min-h-0 flex-1" role="region" aria-label="Table relationships map">
        <ReactFlow<TableMapNode, TableMapEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          forceColorMode={resolvedTheme}
          fitView
          fitViewOptions={{ padding: "56px", maxZoom: 1 }}
          minZoom={0.1}
          maxZoom={1.5}
          nodesDraggable={false}
          noPanClassName="cursor-pointer"
          nodesConnectable={false}
          edgesReconnectable={false}
          elementsSelectable={false}
          deleteKeyCode={null}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={24} size={1.5} color="var(--border)" />
          <Controls
            showInteractive={false}
            fitViewOptions={{ padding: "56px", maxZoom: 1 }}
            className="divide-y overflow-hidden rounded-md border bg-background text-foreground shadow-sm"
          />
        </ReactFlow>
      </div>
    </div>
  );
}
