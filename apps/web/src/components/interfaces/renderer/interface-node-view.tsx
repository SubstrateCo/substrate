import type { InterfaceNode } from "@substrate/contracts/interfaces";

import { createContext, useContext, type ReactNode } from "react";

import { InterfaceBarChart, InterfaceLineChart, InterfaceSparkline } from "./interface-charts";
import { InterfaceDataTable } from "./interface-data-table";
import { InterfaceIcon } from "./interface-icon";
import { InterfaceList } from "./interface-list";
import { InterfaceScene } from "./interface-scene";
import { InterfaceTabs } from "./interface-tabs";
import {
  badgeTone,
  childKey,
  displayValue,
  gapClass,
  gridColumnsClass,
  MAX_RENDER_DEPTH,
  scalarStringProp,
  stringProp,
} from "./renderer-props";
import { Tag } from "@/components/feedback/badges/tag";
import { Heading } from "@/components/ui/heading";
import { Separator } from "@/components/ui/separator";
import { cn } from "cn";

const InsideSurface = createContext(false);

function alignment({ props }: InterfaceNode) {
  return cn(
    props.align === "start" && "items-start",
    props.align === "center" && "items-center",
    props.align === "end" && "items-end",
    props.align === "stretch" && "items-stretch",
    props.justify === "between" && "justify-between",
    props.justify === "center" && "justify-center",
    props.justify === "end" && "justify-end",
    props.justify === "start" && "justify-start",
  );
}

function renderChildList(node: InterfaceNode, path: string, depth: number): ReactNode[] {
  return node.children.map((child, index) => {
    const key = childKey(child, path, index);
    return <InterfaceNodeView key={key} node={child} path={key} depth={depth + 1} />;
  });
}

function renderNodeCallback(child: InterfaceNode, childPath: string, nextDepth: number): ReactNode {
  return <InterfaceNodeView node={child} path={childPath} depth={nextDepth} />;
}

export function InterfaceNodeView({
  node,
  path,
  depth,
}: {
  node: InterfaceNode;
  path: string;
  depth: number;
}): ReactNode {
  const embedded = useContext(InsideSurface);
  if (depth > MAX_RENDER_DEPTH) return null;

  switch (node.type) {
    case "Card": {
      const content = (
        <div className={cn("flex min-w-0 flex-col", gapClass(node, "gap-2"), alignment(node))}>
          {renderChildList(node, path, depth)}
        </div>
      );
      if (embedded) return content;
      return (
        <InsideSurface.Provider value>
          <div
            className="min-w-0 rounded-lg border border-border bg-card p-3"
            role="group"
            aria-label={stringProp(node, "label")}
          >
            {content}
          </div>
        </InsideSurface.Provider>
      );
    }
    case "Stack":
      return (
        <div className={cn("flex min-w-0 flex-col", gapClass(node, "gap-2"), alignment(node))}>
          {renderChildList(node, path, depth)}
        </div>
      );

    case "Row":
      return (
        <div
          className={cn(
            "flex min-w-0 flex-row flex-wrap items-center @md:flex-nowrap",
            gapClass(node, "gap-2"),
            alignment(node),
          )}
        >
          {renderChildList(node, path, depth)}
        </div>
      );

    case "Wrap":
      return (
        <div
          className={cn(
            "flex min-w-0 flex-wrap items-center",
            gapClass(node, "gap-2"),
            alignment(node),
          )}
        >
          {renderChildList(node, path, depth)}
        </div>
      );

    case "Grid":
      return (
        <div className={cn("grid min-w-0", gridColumnsClass(node), gapClass(node, "gap-2"))}>
          {renderChildList(node, path, depth)}
        </div>
      );

    case "Split":
      return (
        <div className={cn("grid min-w-0 grid-cols-1 @md:grid-cols-2", gapClass(node, "gap-3"))}>
          {renderChildList(node, path, depth)}
        </div>
      );

    case "Sidebar": {
      const [rail, ...rest] = node.children;
      return (
        <div className={cn("flex min-w-0 flex-col @md:flex-row", gapClass(node, "gap-3"))}>
          {rail && (
            <aside className="w-full shrink-0 @md:w-64">
              <InterfaceNodeView node={rail} path={childKey(rail, path, 0)} depth={depth + 1} />
            </aside>
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            {rest.map((child, index) => {
              const key = childKey(child, path, index + 1);
              return <InterfaceNodeView key={key} node={child} path={key} depth={depth + 1} />;
            })}
          </div>
        </div>
      );
    }

    case "Tabs":
      return (
        <InterfaceTabs node={node} path={path} depth={depth} renderNode={renderNodeCallback} />
      );

    case "TabPanel": {
      const title = stringProp(node, "title") ?? stringProp(node, "label");
      return (
        <div className="flex min-w-0 flex-col gap-2">
          {title && (
            <Heading level={3} variant="title">
              {title}
            </Heading>
          )}
          {renderChildList(node, path, depth)}
        </div>
      );
    }

    case "Layer": {
      const [base, ...overlays] = node.children;
      return (
        <div className="relative min-w-0">
          {base && (
            <InterfaceNodeView node={base} path={childKey(base, path, 0)} depth={depth + 1} />
          )}
          {overlays.length > 0 && (
            <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-wrap justify-end gap-2">
              {overlays.map((overlay, index) => {
                const key = childKey(overlay, path, index + 1);
                return (
                  <div
                    key={key}
                    className="pointer-events-auto rounded-md border border-border bg-card/90 px-2.5 py-1.5 shadow-surface"
                  >
                    <InterfaceNodeView node={overlay} path={key} depth={depth + 1} />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    case "ScrollArea": {
      const title = stringProp(node, "title") ?? stringProp(node, "label");
      return (
        <div className="max-h-96 min-w-0 overflow-auto rounded-lg border border-border">
          {title && (
            <div className="sticky top-0 z-10 border-b border-border bg-card px-3 py-2">
              <Heading level={3} variant="label">
                {title}
              </Heading>
            </div>
          )}
          <InsideSurface.Provider value>
            <div className="flex min-w-0 flex-col gap-2 p-2">
              {renderChildList(node, path, depth)}
            </div>
          </InsideSurface.Provider>
        </div>
      );
    }

    case "Section": {
      const title = stringProp(node, "title") ?? stringProp(node, "label");
      const detail = stringProp(node, "detail");
      return (
        <section className="flex min-w-0 flex-col gap-2">
          {(title || detail) && (
            <div className="flex flex-col gap-0.5">
              {title && (
                <Heading level={2} variant="section">
                  {title}
                </Heading>
              )}
              {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
            </div>
          )}
          {renderChildList(node, path, depth)}
        </section>
      );
    }

    case "Divider":
      return <Separator />;

    case "Heading":
      return (
        <Heading level={2} variant="section">
          {displayValue(node)}
        </Heading>
      );

    case "Text": {
      const detail = stringProp(node, "detail");
      return (
        <div className="min-w-0">
          <p className="text-sm text-foreground">{displayValue(node)}</p>
          {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
        </div>
      );
    }

    case "Label":
      return (
        <span className="text-xs font-medium text-muted-foreground">{displayValue(node)}</span>
      );

    case "Badge":
      return <Tag tone={badgeTone(node)}>{displayValue(node)}</Tag>;

    case "Metric": {
      const label = stringProp(node, "label") ?? stringProp(node, "title");
      const detail = stringProp(node, "detail");
      const formatted = scalarStringProp(node, "value") ?? stringProp(node, "text") ?? "";
      return (
        <div
          className={cn(
            "flex min-w-0 flex-col gap-1",
            !embedded && "rounded-lg border border-border bg-card px-3 py-2",
          )}
        >
          {label && <span className="text-xs font-medium text-muted-foreground">{label}</span>}
          <span className="text-2xl font-semibold text-foreground tabular-nums">{formatted}</span>
          {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
          {node.children.length > 0 && (
            <InsideSurface.Provider value>
              <div className="flex min-w-0 flex-col gap-2 pt-1">
                {renderChildList(node, path, depth)}
              </div>
            </InsideSurface.Provider>
          )}
        </div>
      );
    }

    case "Icon":
      return <InterfaceIcon node={node} />;

    case "DataTable":
      return <InterfaceDataTable node={node} path={path} />;

    case "List":
      return (
        <InterfaceList
          embedded={embedded}
          node={node}
          path={path}
          depth={depth}
          renderNode={renderNodeCallback}
        />
      );

    case "BarChart":
      return <InterfaceBarChart node={node} path={path} embedded={embedded} />;

    case "LineChart":
      return <InterfaceLineChart node={node} path={path} embedded={embedded} />;

    case "Sparkline":
      return <InterfaceSparkline node={node} path={path} embedded={embedded} />;

    case "Scene":
      return <InterfaceScene node={node} path={path} depth={depth} />;

    case "Group":
    case "Path":
    case "Rect":
    case "Circle":
    case "Ellipse":
    case "Line":
    case "Polygon":
      return null;
  }
}
