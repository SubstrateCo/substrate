import { z } from "zod";

/**
 * The components an interface spec can use. The renderer maps each one to a Substrate design
 * system component, so agents choose structure and data, never styling.
 */
export interface InterfaceComponent {
  description: string;
  props: z.ZodObject;
  /** The element may list children. */
  children: boolean;
  /** Event names the element can bind in `on`. */
  events: readonly string[];
}

const gap = z.enum(["sm", "md", "lg"]);
const tone = z.enum(["neutral", "info", "success", "warning", "danger"]);
const text = z.string().max(2000);
const label = z.string().trim().min(1).max(200);
const httpsUrl = z.url({ protocol: /^https$/ }).max(2000);

export const recordLinkTypes = [
  "task",
  "project",
  "table",
  "table_row",
  "interface",
  "account",
  "contact",
  "deal",
] as const;

export const dataColumnFormats = [
  "text",
  "number",
  "currency",
  "percent",
  "date",
  "datetime",
] as const;

export const interfaceCatalog = {
  Stack: {
    description: "Lays out children in a column (default) or a row.",
    props: z.strictObject({
      direction: z.enum(["vertical", "horizontal"]).optional(),
      gap: gap.optional(),
      align: z.enum(["start", "center", "end", "stretch"]).optional(),
      justify: z.enum(["start", "center", "end", "between"]).optional(),
      wrap: z.boolean().optional(),
    }),
    children: true,
    events: [],
  },
  Grid: {
    description:
      "Equal-width columns that collapse to one column on narrow windows. Use for metric rows and card grids.",
    props: z.strictObject({
      columns: z.number().int().min(1).max(4).optional(),
      gap: gap.optional(),
    }),
    children: true,
    events: [],
  },
  Card: {
    description: "A bordered panel with an optional title and description.",
    props: z.strictObject({ title: text.optional(), description: text.optional() }),
    children: true,
    events: [],
  },
  Separator: {
    description: "A thin divider line.",
    props: z.strictObject({}),
    children: false,
    events: [],
  },
  Heading: {
    description: "A section heading. Level 1 is the largest.",
    props: z.strictObject({
      text,
      level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    }),
    children: false,
    events: [],
  },
  Text: {
    description: "A paragraph of plain text.",
    props: z.strictObject({
      text,
      tone: z.enum(["default", "muted", "success", "warning", "danger"]).optional(),
      size: z.enum(["sm", "md"]).optional(),
    }),
    children: false,
    events: [],
  },
  Badge: {
    description: "A short status label.",
    props: z.strictObject({ text: z.string().max(100), tone: tone.optional() }),
    children: false,
    events: [],
  },
  Alert: {
    description: "A callout for a notice, warning or error.",
    props: z.strictObject({ title: text, description: text.optional(), tone: tone.optional() }),
    children: false,
    events: [],
  },
  EmptyState: {
    description: "A centered message for a list or view with nothing to show.",
    props: z.strictObject({ title: text, description: text.optional() }),
    children: false,
    events: [],
  },
  Metric: {
    description:
      "A labelled number. Currency needs a currency code; percent takes a fraction (0.25 shows 25%).",
    props: z.strictObject({
      label,
      value: z.union([z.number(), z.string().max(200)]),
      format: z.enum(["number", "currency", "percent"]).optional(),
      currency: z.string().length(3).optional(),
      decimals: z.number().int().min(0).max(6).optional(),
      hint: text.optional(),
    }),
    children: false,
    events: [],
  },
  Progress: {
    description: "A progress bar. value is a fraction from 0 to 1.",
    props: z.strictObject({ label: text.optional(), value: z.number().min(0).max(1) }),
    children: false,
    events: [],
  },
  DataTable: {
    description:
      "A read-only table of objects. Each column reads row[key]. Use RecordLink or a repeated Stack for clickable rows.",
    props: z.strictObject({
      columns: z
        .array(
          z.strictObject({
            key: z.string().min(1).max(100),
            label,
            format: z.enum(dataColumnFormats).optional(),
            currency: z.string().length(3).optional(),
          }),
        )
        .min(1)
        .max(20),
      rows: z.array(z.record(z.string(), z.json())).max(500),
      emptyText: text.optional(),
    }),
    children: false,
    events: [],
  },
  Link: {
    description: "An external HTTPS link that opens in the browser.",
    props: z.strictObject({ label, href: httpsUrl }),
    children: false,
    events: [],
  },
  RecordLink: {
    description: "A link that opens a Substrate record. The viewer sees it only with access.",
    props: z.strictObject({
      entityType: z.enum(recordLinkTypes),
      entityId: z.uuid(),
      label,
    }),
    children: false,
    events: [],
  },
  TableView: {
    description:
      "Embeds a Substrate table with its grid, filters, saved views and editing, with the viewer's own access. Use it instead of rebuilding a table.",
    props: z.strictObject({ tableId: z.uuid() }),
    children: false,
    events: [],
  },
  Button: {
    description: "A button. Bind press to an action in on.",
    props: z.strictObject({
      label,
      variant: z.enum(["primary", "secondary", "ghost", "danger"]).optional(),
      disabled: z.boolean().optional(),
    }),
    children: false,
    events: ["press"],
  },
  TextInput: {
    description: 'A text field. Bind value with { "$bindState": "/path" }. Fires submit on Enter.',
    props: z.strictObject({
      label,
      value: z.string().max(10_000).optional(),
      placeholder: z.string().max(200).optional(),
      multiline: z.boolean().optional(),
    }),
    children: false,
    events: ["submit"],
  },
  Select: {
    description: 'A drop-down. Bind value with { "$bindState": "/path" }. Fires change.',
    props: z.strictObject({
      label,
      value: z.string().max(200).optional(),
      options: z
        .array(z.strictObject({ label, value: z.string().max(200) }))
        .min(1)
        .max(200),
    }),
    children: false,
    events: ["change"],
  },
  Checkbox: {
    description: 'A checkbox. Bind checked with { "$bindState": "/path" }. Fires change.',
    props: z.strictObject({ label, checked: z.boolean().optional() }),
    children: false,
    events: ["change"],
  },
} as const satisfies Record<string, InterfaceComponent>;

export type InterfaceComponentName = keyof typeof interfaceCatalog;
export type InterfaceComponentProps<K extends InterfaceComponentName> = z.output<
  (typeof interfaceCatalog)[K]["props"]
>;

export function isInterfaceComponent(name: string): name is InterfaceComponentName {
  return Object.hasOwn(interfaceCatalog, name);
}

/** Actions every interface has, in addition to its own script actions. */
export const builtInInterfaceActions = {
  setState: "Set a state value: params { statePath, value }.",
  pushState: "Append to a state array: params { statePath, value, clearStatePath? }.",
  removeState: "Remove an array item: params { statePath, index }.",
  refresh: "Run the load script again.",
} as const;
