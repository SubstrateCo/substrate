import type { InterfaceComponentName } from "@substrate/contracts/interfaces/catalog";

import type { ComponentType } from "react";

import { BarListView, ChartView } from "./chart";
import {
  AlertView,
  BadgeView,
  ButtonView,
  CardView,
  CheckboxView,
  DataTableView,
  EmptyStateView,
  GridView,
  HeadingView,
  LinkView,
  MetricView,
  ProgressView,
  RecordLinkView,
  SelectView,
  SeparatorView,
  StackView,
  TableViewView,
  TextInputView,
  TextView,
  type CatalogProps,
} from "./components";
import { ImageView } from "./image";
import type { ComponentRegistry } from "@json-render/react";
const components = {
  Stack: StackView,
  Grid: GridView,
  Card: CardView,
  Separator: SeparatorView,
  Heading: HeadingView,
  Text: TextView,
  Image: ImageView,
  Badge: BadgeView,
  Alert: AlertView,
  EmptyState: EmptyStateView,
  Metric: MetricView,
  Chart: ChartView,
  BarList: BarListView,
  Progress: ProgressView,
  DataTable: DataTableView,
  Link: LinkView,
  RecordLink: RecordLinkView,
  TableView: TableViewView,
  Button: ButtonView,
  TextInput: TextInputView,
  Select: SelectView,
  Checkbox: CheckboxView,
} satisfies { [K in InterfaceComponentName]: ComponentType<CatalogProps<K>> };

/** Every catalog component, rendered with the Substrate design system. */
export const interfaceRegistry: ComponentRegistry = components;
