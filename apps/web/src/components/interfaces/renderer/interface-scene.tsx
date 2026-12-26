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

type SceneSelectableItem = InterfaceSelection & {
  path: string;
};

function collectSelectableGroups(
  nodes: InterfaceNode[],
  parentPath: string,
  depth: number,
  out: SceneSelectableItem[],
) {
  if (depth > MAX_RENDER_DEPTH) return;
  for (let index = 0; index < nodes.length; index++) {
    const child = nodes[index];
    if (!child) continue;
    const key = childKey(child, parentPath, index);
    if (child.type === "Group") {
      const label = stringProp(child, "label");
      const detail = stringProp(child, "detail");
      if (label || detail) {
        out.push({
          path: key,
          id: nodeSelectionId(child, key),
          label: label ?? detail ?? child.id ?? "Item",
          detail: label ? detail : undefined,
        });
      }
    }
    collectSelectableGroups(child.children, key, depth + 1, out);
  }
}

function primitiveFill(node: InterfaceNode, defaultWhenUnstyled: string): string {
  const fill = resolveColor(node.props.fill);
  if (fill !== undefined) return fill;
  if (node.props.stroke !== undefined) return "none";
  return defaultWhenUnstyled;
}

function ScenePrimitive({
  node,
  path,
  depth,
  registerGroupRef,
  onNavigate,
}: {
  node: InterfaceNode;
  path: string;
  depth: number;
  registerGroupRef: (id: string, element: SVGGElement | null) => void;
  onNavigate: (currentId: string, delta: number) => void;
}): ReactNode {
  const { selected, select } = useInterfaceRendererContext();

  if (depth > MAX_RENDER_DEPTH) return null;

  const opacity = opacityProp(node);
  const strokeWidth = lengthProp(node, "strokeWidth");

  switch (node.type) {
    case "Group": {
      const transform = buildTransform(node);
      const label = stringProp(node, "label");
      const detail = stringProp(node, "detail");
      const fill = resolveColor(node.props.fill);
      const stroke = resolveColor(node.props.stroke);
      const isSelectable = Boolean(label || detail);

      const children = node.children.map((child, index) => {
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

      if (!isSelectable) {
        return (
          <g
            transform={transform}
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            opacity={opacity}
          >
            {children}
          </g>
        );
      }

      const itemId = nodeSelectionId(node, path);
      const itemLabel = label ?? detail ?? node.id ?? "Item";
      const itemDetail = label ? detail : undefined;
      const ariaLabel = itemDetail ? `${itemLabel}, ${itemDetail}` : itemLabel;
      const isSelected = selected?.id === itemId;

      const handleSelect = () => {
        select({ id: itemId, label: itemLabel, detail: itemDetail });
      };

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
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeDasharray={isSelected ? "5 2" : undefined}
          opacity={opacity}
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
      return (
        <path
          d={d}
          fill={primitiveFill(node, "currentColor")}
          stroke={resolveColor(node.props.stroke)}
          strokeWidth={strokeWidth}
          opacity={opacity}
        />
      );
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
          fill={primitiveFill(node, "none")}
          stroke={resolveColor(node.props.stroke)}
          strokeWidth={strokeWidth}
          opacity={opacity}
        />
      );

    case "Circle":
      return (
        <circle
          cx={numberProp(node, "cx")}
          cy={numberProp(node, "cy")}
          r={lengthProp(node, "r")}
          fill={primitiveFill(node, "none")}
          stroke={resolveColor(node.props.stroke)}
          strokeWidth={strokeWidth}
          opacity={opacity}
        />
      );

    case "Ellipse":
      return (
        <ellipse
          cx={numberProp(node, "cx")}
          cy={numberProp(node, "cy")}
          rx={lengthProp(node, "rx")}
          ry={lengthProp(node, "ry")}
          fill={primitiveFill(node, "none")}
          stroke={resolveColor(node.props.stroke)}
          strokeWidth={strokeWidth}
          opacity={opacity}
        />
      );

    case "Line":
      return (
        <line
          x1={numberProp(node, "x1")}
          y1={numberProp(node, "y1")}
          x2={numberProp(node, "x2")}
          y2={numberProp(node, "y2")}
          stroke={resolveColor(node.props.stroke) ?? "currentColor"}
          strokeWidth={strokeWidth}
          opacity={opacity}
        />
      );

    case "Polygon": {
      const points = safePoints(node);
      if (!points) return null;
      return (
        <polygon
          points={points}
          fill={primitiveFill(node, "none")}
          stroke={resolveColor(node.props.stroke)}
          strokeWidth={strokeWidth}
          opacity={opacity}
        />
      );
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
          opacity={opacity}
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
  const selectables: SceneSelectableItem[] = [];
  collectSelectableGroups(node.children, path, depth + 1, selectables);

  const viewBox = safeViewBox(node);
  const label = stringProp(node, "title") ?? stringProp(node, "label") ?? "Scene";

  const registerGroupRef = (id: string, element: SVGGElement | null) => {
    groupRefs.current[id] = element;
  };

  const handleNavigate = (currentId: string, delta: number) => {
    if (selectables.length === 0) return;
    const currentIndex = selectables.findIndex((item) => item.id === currentId);
    if (currentIndex === -1) return;
    const nextIndex = (currentIndex + delta + selectables.length) % selectables.length;
    const target = selectables[nextIndex];
    if (!target) return;
    select({ id: target.id, label: target.label, detail: target.detail });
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
        {node.children.map((child, index) => {
          const key = childKey(child, path, index);
          return (
            <ScenePrimitive
              key={key}
              node={child}
              path={key}
              depth={depth + 1}
              registerGroupRef={registerGroupRef}
              onNavigate={handleNavigate}
            />
          );
        })}
      </svg>
    </div>
  );
}
