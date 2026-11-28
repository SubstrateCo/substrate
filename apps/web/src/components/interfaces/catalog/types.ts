import type {
  InterfaceComponentName,
  InterfaceComponentProps,
} from "@substrate/contracts/interfaces/catalog";

import type { ComponentRenderProps } from "@json-render/react";

/** What the renderer passes a catalog component: its resolved props, children and events. */
export type CatalogProps<K extends InterfaceComponentName> = ComponentRenderProps<
  InterfaceComponentProps<K>
>;
