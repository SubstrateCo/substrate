import type { InterfaceComponentName } from "@substrate/contracts/interfaces/catalog";

import type { ComponentType } from "react";

import { BarListView, ChartView } from "./chart";
import * as views from "./components";
import { ImageView } from "./image";
import type { ComponentRegistry } from "@json-render/react";

const components = {
  Stack: views.StackView,
  Grid: views.GridView,
  Card: views.CardView,
  Separator: views.SeparatorView,
  Heading: views.HeadingView,
  Text: views.TextView,
  Image: ImageView,
  Badge: views.BadgeView,
  Alert: views.AlertView,
  EmptyState: views.EmptyStateView,
  Metric: views.MetricView,
  Chart: ChartView,
  BarList: BarListView,
  Progress: views.ProgressView,
  DataTable: views.DataTableView,
  Link: views.LinkView,
  RecordLink: views.RecordLinkView,
  TableView: views.TableViewView,
  Button: views.ButtonView,
  TextInput: views.TextInputView,
  Select: views.SelectView,
  Checkbox: views.CheckboxView,
} satisfies { [K in InterfaceComponentName]: ComponentType<views.CatalogProps<K>> };

export const interfaceRegistry: ComponentRegistry = components;
