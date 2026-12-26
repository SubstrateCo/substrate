import type { InterfaceNode } from "@substrate/contracts/interfaces";

import { createElement } from "react";

import { resolveInterfaceIcon } from "./interface-icons";
import {
  lengthProp,
  numberProp,
  opacityProp,
  resolveColor,
  safeIconSize,
  stringProp,
} from "./renderer-props";

export function InterfaceIcon({
  node,
  inScene = false,
}: {
  node: InterfaceNode;
  inScene?: boolean;
}) {
  const icon = resolveInterfaceIcon(node.props.name);
  if (!icon) return null;

  const size = safeIconSize(node);
  const color = resolveColor(node.props.color ?? node.props.stroke ?? node.props.fill);
  const strokeWidth = lengthProp(node, "strokeWidth");
  const opacity = opacityProp(node);
  const label = stringProp(node, "label")?.trim();
  const x = inScene ? numberProp(node, "x") : undefined;
  const y = inScene ? numberProp(node, "y") : undefined;

  return createElement(icon, {
    size,
    color,
    strokeWidth,
    opacity,
    x,
    y,
    className: inScene ? undefined : "shrink-0",
    role: label ? "img" : undefined,
    "aria-label": label || undefined,
    "aria-hidden": label ? undefined : "true",
  });
}
