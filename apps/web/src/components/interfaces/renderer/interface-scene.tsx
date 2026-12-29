import type { InterfaceNode } from "@substrate/contracts/interfaces";

import { useRef, type KeyboardEvent, type ReactNode } from "react";

import { InterfaceIcon } from "./interface-icon";
import { useInterfaceRendererContext, type InterfaceSelection } from "./renderer-context";
import {
  buildTransform,
  childKey,
  displayValue,
  lengthProp,
  MAX_RENDER_DEPTH,
  nodeSelectionId,
  numberProp,
  opacityProp,
  resolveColor,
  safePathData,
  safePoints,
  safeTextAnchor,
  safeViewBox,
  stringProp,
} from "./renderer-props";

function groupSelection(node: InterfaceNode, path: string): InterfaceSelection | undefined {
  const label = stringProp(node, "label");
  const detail = stringProp(node, "detail");
  if (!label && !detail) return undefined;
  return {
    id: nodeSelectionId(node, path),
    label: label ?? detail ?? "Item",
    detail: label ? detail : undefined,
  };
}

function collectSelectableGroups(
  nodes: InterfaceNode[],
  parentPath: string,
  depth: number,
  out: InterfaceSelection[],
) {
  if (depth > MAX_RENDER_DEPTH) return;
  for (let index = 0; index < nodes.length; index++) {
    const child = nodes[index];
    if (!child) continue;
    const key = childKey(child, parentPath, index);
    if (child.type === "Group") {
      const item = groupSelection(child, key);
      if (item) out.push(item);
    }
    collectSelectableGroups(child.children, key, depth + 1, out);
  }
}

type SceneProps = {
  node: InterfaceNode;
  path: string;
  depth: number;
  registerGroupRef: (id: string, element: SVGGElement | null) => void;
  onNavigate: (currentId: string, delta: number) => void;
};

function SceneChildren({ node, path, depth, registerGroupRef, onNavigate }: SceneProps) {
  return node.children.map((child, index) => {
    const key = childKey(child, path, index);
    return (
      <ScenePrimitive
        key={key}
        node={child}
        path={key}
        depth={depth + 1}
        registerGroupRef={registerGroupRef}
        onNavigate={onNavigate}
      />
    );
  });
}

function ScenePrimitive(props: SceneProps): ReactNode {
  const { node, path, depth, registerGroupRef, onNavigate } = props;
  const { selected, select } = useInterfaceRendererContext();

  if (depth > MAX_RENDER_DEPTH) return null;

  const paint = {
    opacity: opacityProp(node),
    strokeWidth: lengthProp(node, "strokeWidth"),
    stroke: resolveColor(node.props.stroke),
    fill: resolveColor(node.props.fill),
  };
  const outline = { ...paint, fill: paint.fill ?? "none" };

  switch (node.type) {
    case "Group": {
      const transform = buildTransform(node);
      const item = groupSelection(node, path);
      const children = <SceneChildren {...props} />;
      if (!item) {
        return (
          <g transform={transform} {...paint}>
            {children}
          </g>
        );
      }

      const { id: itemId, label, detail } = item;
      const ariaLabel = detail ? `${label}, ${detail}` : label;
      const isSelected = selected?.id === itemId;

      const handleSelect = () => select(item);

      const handleKeyDown = (event: KeyboardEvent<SVGGElement>) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          handleSelect();
          return;
        }
        if (event.key === "ArrowRight" || event.key === "ArrowDown") {
          event.preventDefault();
          onNavigate(itemId, 1);
          return;
        }
        if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
          event.preventDefault();
          onNavigate(itemId, -1);
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          select(null);
        }
      };

      return (
        <g
          ref={(element) => registerGroupRef(itemId, element)}
          role="button"
          tabIndex={0}
          aria-label={ariaLabel}
          aria-pressed={isSelected}
          data-selected={isSelected ? "true" : undefined}
          transform={transform}
          {...paint}
          strokeDasharray={isSelected ? "5 2" : undefined}
          className="cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-ring"
          onClick={handleSelect}
          onKeyDown={handleKeyDown}
        >
          {children}
        </g>
      );
    }

    case "Path": {
      const d = safePathData(node);
      if (!d) return null;
      const fill = paint.fill ?? (node.props.stroke === undefined ? "currentColor" : "none");
      return <path d={d} {...paint} fill={fill} />;
    }

    case "Rect":
      return (
        <rect
          x={numberProp(node, "x")}
          y={numberProp(node, "y")}
          width={lengthProp(node, "width")}
          height={lengthProp(node, "height")}
          rx={lengthProp(node, "rx")}
          ry={lengthProp(node, "ry")}
          {...outline}
        />
      );

    case "Circle":
      return (
        <circle
          cx={numberProp(node, "cx")}
          cy={numberProp(node, "cy")}
          r={lengthProp(node, "r")}
          {...outline}
        />
      );

    case "Ellipse":
      return (
        <ellipse
          cx={numberProp(node, "cx")}
          cy={numberProp(node, "cy")}
          rx={lengthProp(node, "rx")}
          ry={lengthProp(node, "ry")}
          {...outline}
        />
      );

    case "Line":
      return (
        <line
          x1={numberProp(node, "x1")}
          y1={numberProp(node, "y1")}
          x2={numberProp(node, "x2")}
          y2={numberProp(node, "y2")}
          stroke={paint.stroke ?? "currentColor"}
          strokeWidth={paint.strokeWidth}
          opacity={paint.opacity}
        />
      );

    case "Polygon": {
      const points = safePoints(node);
      if (!points) return null;
      return <polygon points={points} {...outline} />;
    }

    case "Label": {
      const text = displayValue(node);
      if (!text) return null;
      return (
        <text
          x={numberProp(node, "x")}
          y={numberProp(node, "y")}
          textAnchor={safeTextAnchor(node)}
          fontSize={lengthProp(node, "fontSize") ?? 12}
          fill={resolveColor(node.props.fill ?? node.props.color) ?? "currentColor"}
          opacity={paint.opacity}
        >
          {text}
        </text>
      );
    }

    case "Icon":
      return <InterfaceIcon node={node} inScene />;

    case "Badge":
    case "BarChart":
    case "DataTable":
    case "Divider":
    case "Grid":
    case "Heading":
    case "Layer":
    case "Card":
    case "Sparkline":
    case "LineChart":
    case "List":
    case "Metric":
    case "Row":
    case "Scene":
    case "ScrollArea":
    case "Section":
    case "Sidebar":
    case "Split":
    case "Stack":
    case "TabPanel":
    case "Tabs":
    case "Text":
    case "Wrap":
      return null;
  }
}

export function InterfaceScene({
  node,
  path,
  depth,
}: {
  node: InterfaceNode;
  path: string;
  depth: number;
}) {
  const { select } = useInterfaceRendererContext();
  const groupRefs = useRef<Record<string, SVGGElement | null>>({});
  const selectables: InterfaceSelection[] = [];
  collectSelectableGroups(node.children, path, depth + 1, selectables);

  const viewBox = safeViewBox(node);
  const label = stringProp(node, "title") ?? stringProp(node, "label") ?? "Scene";

  const registerGroupRef = (id: string, element: SVGGElement | null) => {
    groupRefs.current[id] = element;
  };

  const handleNavigate = (currentId: string, delta: number) => {
    const currentIndex = selectables.findIndex((item) => item.id === currentId);
    if (currentIndex === -1) return;
    const nextIndex = (currentIndex + delta + selectables.length) % selectables.length;
    const target = selectables[nextIndex];
    if (!target) return;
    select(target);
    groupRefs.current[target.id]?.focus({ preventScroll: true });
  };

  return (
    <div className="w-full overflow-hidden rounded-lg border border-border bg-surface p-3">
      <svg
        viewBox={viewBox}
        role={selectables.length > 0 ? "group" : "img"}
        aria-label={label}
        className="block h-auto max-h-96 w-full text-foreground"
      >
        <SceneChildren
          node={node}
          path={path}
          depth={depth}
          registerGroupRef={registerGroupRef}
          onNavigate={handleNavigate}
        />
      </svg>
    </div>
  );
}
