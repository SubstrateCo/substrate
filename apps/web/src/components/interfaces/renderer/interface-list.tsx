import type { InterfaceNode } from "@substrate/contracts/interfaces";

import type { ReactNode } from "react";

import { LocalFilterInput } from "./local-filter-input";
import { useInterfaceRendererContext } from "./renderer-context";
import {
  booleanProp,
  childKey,
  displayValue,
  extractSearchText,
  nodeSelectionId,
  stringProp,
} from "./renderer-props";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { cn } from "cn";

export function InterfaceList({
  node,
  path,
  depth,
  renderNode,
  embedded,
}: {
  node: InterfaceNode;
  path: string;
  depth: number;
  embedded: boolean;
  renderNode: (child: InterfaceNode, childPath: string, nextDepth: number) => ReactNode;
}) {
  const { selected, select, filters } = useInterfaceRendererContext();
  const title = stringProp(node, "title") ?? stringProp(node, "label");
  const listName = title ?? "list";
  const searchable = booleanProp(node, "searchable");
  const filterKey = node.id ? `list:${node.id}` : `list:${path}`;
  const query = searchable ? (filters[filterKey] ?? "").trim().toLowerCase() : "";

  const items = node.children
    .map((child, index) => ({
      child,
      key: childKey(child, path, index),
      searchText: extractSearchText(child).toLowerCase(),
    }))
    .filter((entry) => !query || entry.searchText.includes(query));

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {(title || searchable) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {title && (
            <Heading level={3} variant="title">
              {title}
            </Heading>
          )}
          {searchable && <LocalFilterInput filterKey={filterKey} label={`Filter ${listName}`} />}
        </div>
      )}
      {items.length === 0 ? (
        <p className="rounded-lg border border-border bg-card px-3 py-4 text-sm text-muted-foreground">
          {query ? "No matching items" : "No items"}
        </p>
      ) : (
        <ul
          className={cn(
            "flex flex-col divide-y divide-border",
            !embedded && "overflow-hidden rounded-lg border border-border bg-card",
          )}
        >
          {items.map(({ child, key }) => {
            const label = stringProp(child, "label");
            const detail = stringProp(child, "detail");
            const isSelectable = Boolean(child.id || label || detail);

            if (!isSelectable) {
              return (
                <li key={key} className="px-3 py-2 text-sm">
                  {renderNode(child, key, depth + 1)}
                </li>
              );
            }

            const itemId = nodeSelectionId(child, key);
            const itemLabel = label ?? (displayValue(child) || child.id || "Item");
            const isSelected = selected?.id === itemId;

            return (
              <li key={key} className="p-0.5">
                <Button
                  type="button"
                  variant="row"
                  size="row"
                  aria-pressed={isSelected}
                  onClick={() => select({ id: itemId, label: itemLabel, detail })}
                >
                  <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
                    {renderNode(child, key, depth + 1)}
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
