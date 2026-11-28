import type { InterfaceComponentName } from "@substrate/contracts/interfaces/catalog";

import type { ComponentType } from "react";

import {
  AlertView,
  BadgeView,
  EmptyStateView,
  HeadingView,
  LinkView,
  MetricView,
  ProgressView,
  TextView,
} from "./content";
import { DataTableView } from "./data-table";
import { ButtonView, CheckboxView, SelectView, TextInputView } from "./inputs";
import { CardView, GridView, SeparatorView, StackView } from "./layout";
import { RecordLinkView, TableViewView } from "./records";
import type { CatalogProps } from "./types";
import type { ComponentRegistry } from "@json-render/react";

const components = {
  Stack: StackView,
  Grid: GridView,
  Card: CardView,
  Separator: SeparatorView,
  Heading: HeadingView,
  Text: TextView,
  Badge: BadgeView,
  Alert: AlertView,
  EmptyState: EmptyStateView,
  Metric: MetricView,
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
