import type { InterfaceNode } from "@substrate/contracts/interfaces";

import { useState, type ReactNode } from "react";

import { childKey, stringProp } from "./renderer-props";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function InterfaceTabs({
  node,
  path,
  depth,
  renderNode,
}: {
  node: InterfaceNode;
  path: string;
  depth: number;
  renderNode: (child: InterfaceNode, childPath: string, nextDepth: number) => ReactNode;
}) {
  const panels = node.children
    .map((child, index) => ({
      child,
      index,
      value: child.id ?? `tab-${index}`,
      title: stringProp(child, "title") ?? stringProp(child, "label") ?? `Tab ${index + 1}`,
      key: childKey(child, path, index),
    }))
    .filter((entry) => entry.child.type === "TabPanel");

  const [activeTab, setActiveTab] = useState<string | null>(null);
  const resolvedValue =
    activeTab !== null && panels.some((panel) => panel.value === activeTab)
      ? activeTab
      : (panels[0]?.value ?? "");

  if (panels.length === 0) return null;

  return (
    <Tabs
      variant="line"
      listLayout="scroll"
      grow={false}
      value={resolvedValue}
      onValueChange={setActiveTab}
    >
      <TabsList aria-label={stringProp(node, "title") ?? stringProp(node, "label") ?? "Views"}>
        {panels.map((panel) => (
          <TabsTrigger key={panel.key} value={panel.value}>
            {panel.title}
          </TabsTrigger>
        ))}
      </TabsList>
      {panels.map((panel) => (
        <TabsContent key={panel.key} value={panel.value}>
          <div className="flex min-w-0 flex-col gap-2 pt-1">
            {panel.child.children.map((grandchild, grandIndex) => {
              const grandKey = childKey(grandchild, panel.key, grandIndex);
              return (
                <div key={grandKey} className="min-w-0">
                  {renderNode(grandchild, grandKey, depth + 2)}
                </div>
              );
            })}
          </div>
        </TabsContent>
      ))}
    </Tabs>
  );
}
