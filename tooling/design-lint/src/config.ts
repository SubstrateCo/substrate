import { DESIGN_DOC } from "./design-doc.ts";
import type { OxlintConfig } from "oxlint";

const WEB = "apps/web/src";
const BROWSER = "apps/{web,admin}/src";
const DIALOG_INSETS =
  "Dialog parts own the insets: DialogHeader px-5 pt-5 pb-4, DialogBody px-5 pb-5 gap-4, DialogFooter px-5 py-3.";

const SHARED_BLOCKS = [
  "feedback/actions/icon-action",
  "feedback/actions/pending-button",
  "layout/actions/row-actions",
  "layout/item-button",
  "layout/page-layout",
  "layout/page-layout/page-content",
  "layout/page-layout/page-body",
  "layout/page-layout/collection-toolbar",
  "people/person-avatar",
  "people/actor-avatar",
  "layout/sheet/page-sheet",
  "layout/page-header",
  "layout/board",
  "layout/record-section",
  "layout/settings-section",
  "feedback/badges/tag",
  "feedback/inline-notice",
  "feedback/states/loading-state",
];
const escape = (path: string) => path.replaceAll("/", "\\/");
// shadcn lint recognizes a component by its import text, so a relative import skips every contract.
const ALIAS_MESSAGE =
  "Import design components through the @/components alias, not a relative path: design lint recognizes components by the import, so a relative import skips their contracts.";

export const designConfig = {
  jsPlugins: [{ name: "design", specifier: "./tooling/design-lint/src/index.ts" }],
  settings: {
    shadcn: {
      ui: "@/components/ui",
      componentImports: SHARED_BLOCKS.map((path) => `^@/components/${escape(path)}$`),
      note: `Design contract: ${DESIGN_DOC}. Prefer existing props and composition. Get approval before adding a primitive, variant, or size; follow the app's AGENTS.md.`,
    },
  },
  rules: {
    "shadcn/no-restyle": [
      "error",
      {
        allow: ["layout"],
        contracts: [
          {
            pattern: "^(Button|IconAction|PendingButton|RowAction)$",
            allow: ["layout"],
            deny: ["size-*", "h-*", "min-h-*", "max-h-*"],
            message: {
              layout:
                '"{{className}}" sets the size of <{{component}}>. Height comes from the size prop ({{sizes}}): pane and row tools are ghost icon-sm, list rows use variant="sidebar", a value that opens a picker uses variant="property". Width (w-full) and margin are fine.',
              color:
                '"{{className}}" recolors <{{component}}>. Pick a variant ({{variants}}): destructive-ghost for delete and remove triggers, destructive only for the ConfirmDialog confirm button.',
            },
          },
          {
            pattern: "^DialogContent$",
            allow: ["layout"],
            deny: ["max-w-*", "w-*", "min-w-*"],
            message: {
              layout:
                '"{{className}}" sets the dialog width by hand. Use size="default" (max-w-lg) for confirms and short forms, or size="lg" (max-w-2xl) for editors and long forms.',
              spacing: `"{{className}}" pads <DialogContent>. ${DIALOG_INSETS} Put content in DialogBody.`,
            },
          },
          {
            pattern: "^DialogTitle$",
            allow: ["layout", "wrap-*", "break-*", "truncate"],
            message:
              '"{{className}}" restyles <DialogTitle>, which owns its type (text-base medium) and sits on the close-button line. Shorten the title instead; put detail in DialogDescription.',
          },
          { pattern: "^Card(Header|Content|Footer)$", allow: ["layout", "spacing"] },
          {
            pattern: "^Checkbox$",
            allow: ["layout"],
            deny: ["rounded-*", "size-*", "h-*", "w-*", "min-h-*", "max-h-*", "min-w-*", "max-w-*"],
            message:
              '"{{className}}" restyles <Checkbox>, which owns its square shape and 16px size; a circle reads as a radio button. For one choice among options use RadioGroup from "@/components/ui/radio-group".',
          },
          {
            pattern: "^DropdownMenuContent$",
            allow: ["layout"],
            deny: ["w-*", "min-w-*", "max-w-*"],
            message:
              '"{{className}}" overrides the menu width. Menus size to their content (w-max, min-w-44, max-w-80) so items never wrap; position the menu with align and side instead.',
          },
          {
            pattern: "^DropdownMenuItem$",
            allow: ["layout"],
            deny: ["whitespace-*", "size-*", "h-*", "min-h-*", "max-h-*"],
            message:
              '"{{className}}" restyles <DropdownMenuItem>, which owns its single-line row. For delete, use variant="destructive" with an icon, as the last item below a DropdownMenuSeparator.',
          },
          {
            pattern: "^(Input|SelectTrigger)$",
            allow: ["layout"],
            deny: ["size-*", "h-*", "min-h-*", "max-h-*"],
            message: {
              layout:
                '"{{className}}" changes the height of <{{component}}>. Fields share one height so forms line up. For a compact select use SelectTrigger size="sm"; for a search field inside a picker use CommandInput from "@/components/ui/command". Prefer existing props and composition; get approval before adding a size.',
              default:
                '"{{className}}" restyles <{{component}}>, which owns its border, radius, and focus ring. Show an error with aria-invalid on the control and FieldError under it.',
            },
          },
          {
            pattern: "^Textarea$",
            allow: ["layout"],
            deny: ["size-*", "h-*"],
            message:
              '"{{className}}" restyles <Textarea>, which owns its field appearance. Multiline min-height and max-height constraints are allowed; do not override the field height or size directly.',
          },
          {
            pattern: "^ItemButton$",
            allow: ["layout", "flex-nowrap", "font-medium"],
            message:
              '"{{className}}" restyles <ItemButton>, which owns hover, disabled, pressed, and focus states. Use size and variant for its appearance; caller layout and font-medium are allowed.',
          },
          {
            pattern: "^RowActions$",
            allow: ["layout"],
            deny: ["gap-*", "opacity-*"],
            message:
              '"{{className}}" restyles <RowActions>, which owns action spacing and reveal behavior. Use alwaysVisible for persistent actions and actionRow on the parent row.',
          },
          {
            pattern: "^(PageContent|PageToolbar|PageToolbarActions|SettingsRow|CollectionToolbar)$",
            allow: ["layout"],
            message:
              '"{{className}}" restyles <{{component}}>, which owns its spacing and surface. Compose its content and use its props instead of overriding its appearance.',
          },
          {
            pattern: "^Heading$",
            allow: ["layout", "spacing", "wrap-*", "break-*", "truncate", "outline-none"],
            message:
              '"{{className}}" restyles <Heading>. Pick the type role with variant ({{variants}}); use variant="inherit" when a container such as CardTitle sets the type.',
          },
          {
            pattern: "^Image$",
            allow: ["layout", "shape", "invert", "rotate-*"],
            message:
              '"{{className}}" restyles <Image>. Size, fit, and radius are fine; for a mark drawn for one background, pass darkSrc instead of recoloring it.',
          },
          {
            pattern: "^TextLink$",
            allow: ["layout", "truncate", "wrap-*", "break-*"],
            message:
              '"{{className}}" restyles <TextLink>. Use variant="default" for a link in text or variant="quiet" for a link that is the whole value, such as a website.',
          },
          {
            pattern: "^Pressable$",
            allow: ["layout", "spacing", "typography", "color", "shape", "motion"],
            deny: ["ring-*", "outline-*"],
            message:
              '"{{className}}" changes the focus ring of <Pressable>, which owns it so every click target shows the same one. For a target that fills a row use focus="inset".',
          },
          {
            pattern: "^(PersonAvatar|ActorAvatar)$",
            allow: ["layout"],
            deny: ["size-*", "h-*", "w-*", "min-h-*", "max-h-*", "min-w-*", "max-w-*"],
            message:
              '"{{className}}" restyles <{{component}}>. Use size="sm" (24px, the default) or size="xs" (20px) in rows, or md, lg, and xl (32, 36, 40px) for heads. It owns its shape and fill.',
          },
          {
            pattern: "^Tag$",
            allow: ["layout", "tabular-nums"],
            message:
              '"{{className}}" restyles <Tag>, which owns its border, radius, and type. For a status pass tone ("working", "success", "warning", "destructive") with an icon; inside a one-line row use size="sm". A surface that carries a status reuses toneBorder and toneFill from "@/components/feedback/badges/tag".',
          },
          {
            pattern: "^Board$",
            allow: ["layout", "spacing"],
            message:
              '"{{className}}" restyles <Board>, which owns the column row and its gap-4. Columns are BoardColumn.',
          },
          {
            pattern: "^BoardCard$",
            allow: ["layout", "opacity-*"],
            message:
              '"{{className}}" restyles <BoardCard>, which owns one look for every board: rounded-lg border bg-surface p-3 shadow-surface. Pass selected for the selected row colour.',
          },
        ],
      },
    ],
    "shadcn/no-raw-colors": "error",
    "shadcn/no-arbitrary-values": "error",
    "shadcn/no-inline-styles": [
      "error",
      {
        message:
          'Inline style sets {{property}}, which bypasses the theme and this lint. Use a class or a token from apps/web/src/components/styles.css. A style is right only for a value known at run time (a measured size, a drag position, a crop transform): pass it as a CSS custom property in style, such as "--crop-scale": scale, and read it from a class, such as scale-(--crop-scale).',
      },
    ],
    "shadcn/no-unknown-classes": [
      "error",
      {
        allow: [
          "desktop-title-bar",
          "desktop-title-bar-search",
          "typeset",
          "typeset-message",
          "toaster",
        ],
      },
    ],
    "shadcn/require-static-classes": "error",
  },
  overrides: [
    {
      files: [`${WEB}/components/{contacts,crm,files,interfaces,tables}/**`],
      rules: { "design/route-owned-page-frame": "error" },
    },
    {
      files: [`${BROWSER}/**`],
      rules: {
        "design/icon-button-name": ["error", { nameProps: { CopyButton: "label" } }],
        "design/scoped-disable": "error",
        "design/no-adhoc-date-format": "error",
        "design/no-adhoc-control": "error",
        "design/no-adhoc-row-actions": "warn",
        "design/no-decorative-class": "error",
        "design/no-direct-actor-avatar": "error",
        "design/no-descendant-restyle": "error",
        "design/no-native-date-input": "error",
        "design/no-native-element": "error",
        "design/no-raw-error-message": "warn",
        "design/no-tooltip-on-toggle-item": "error",
        "no-alert": "error",
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "radix-ui",
                allowImportNames: ["Slot"],
                message:
                  "Use an existing primitive in src/components/ui or compose existing components. If none fits this Radix part, get approval before adding a primitive and follow the app's AGENTS.md.",
              },
              {
                name: "sonner",
                allowImportNames: ["toast"],
                message: 'Only toast comes from sonner. The Toaster is "@/components/ui/sonner".',
              },
              {
                name: "react-resizable-panels",
                allowTypeImports: true,
                message: 'Use the panels from "@/components/ui/resizable".',
              },
              {
                name: "lucide-react",
                importNames: [
                  "Trash",
                  "Delete",
                  "MoreHorizontal",
                  "MoreVertical",
                  "EllipsisVertical",
                  "Edit",
                  "Edit2",
                  "Edit3",
                  "Pen",
                  "PenLine",
                  "SquarePen",
                  "PenSquare",
                  "ExternalLink",
                  "AlertCircle",
                  "AlertTriangle",
                  "RefreshCcw",
                  "Link",
                  "PlusCircle",
                  "CirclePlus",
                  "Cog",
                  "Settings2",
                  "Loader",
                  "Loader2",
                  "LoaderCircle",
                ],
                message: `One icon per concept (${DESIGN_DOC} § 4 Icons): Trash2 to delete, Ellipsis for more actions, Pencil to edit, ArrowUpRight to open elsewhere, CircleAlert for an error, TriangleAlert for a warning, RefreshCw to retry, Link2 to link, Plus to create, Settings for settings, and <Spinner> from "@/components/ui/spinner" while loading.`,
              },
            ],
            patterns: [
              { regex: "^\\.\\.?/(?:.*/)?ui/", message: ALIAS_MESSAGE },
              {
                regex: `^\\.\\.?/(?:.*/)?(?:${SHARED_BLOCKS.map((path) => path.split("/").pop()).join("|")})$`,
                message: ALIAS_MESSAGE,
              },
              {
                group: ["**/ui/table", "**/ui/table.*"],
                message:
                  'Use AppTable from "@/components/table/app-table". Only its implementation imports the raw table primitives.',
              },
              {
                group: ["@radix-ui/*", "@base-ui/*", "cmdk", "react-day-picker", "vaul"],
                message:
                  "Use an existing primitive in src/components/ui or compose existing components. If none fits this library, get approval before adding a primitive and follow the app's AGENTS.md.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["apps/admin/src/**"],
      rules: { "design/no-native-element": ["error", { app: "admin" }] },
    },
    {
      files: [
        `${WEB}/components/people/actor-avatar.tsx`,
        `${WEB}/components/agents/**`,
        `${WEB}/components/agent-work/app/agent-page/agent-page-view.tsx`,
        `${WEB}/components/agent-work/app/agents-workspace-view.tsx`,
        `${WEB}/components/agent-work/conversation/composer-notice.tsx`,
        `${WEB}/components/agent-work/turns/pending-reply.tsx`,
        `${WEB}/components/messaging/conversations/conversation-sidebar-item.tsx`,
      ],
      rules: { "design/no-direct-actor-avatar": "off" },
    },
    {
      files: [`${WEB}/components/layout/item-button.tsx`],
      rules: { "design/no-adhoc-control": "off" },
    },
    {
      files: [`${BROWSER}/components/table/app-table.tsx`, `${BROWSER}/components/ui/**`],
      rules: { "no-restricted-imports": "off" },
    },
    {
      files: [`${BROWSER}/components/ui/**`],
      rules: {
        "design/icon-button-name": "off",
        "design/no-adhoc-control": "off",
        "design/no-adhoc-row-actions": "off",
        "design/no-descendant-restyle": "off",
        "design/no-native-element": "off",
        "design/no-raw-error-message": "off",
        "shadcn/no-inline-styles": "off",
      },
    },
    {
      files: [`${BROWSER}/**/*.test.ts`, `${BROWSER}/**/*.test.tsx`],
      rules: {
        "design/no-adhoc-date-format": "off",
      },
    },
    {
      files: [`${BROWSER}/lib/format/**`],
      rules: { "design/no-adhoc-date-format": "off" },
    },
  ],
} satisfies Pick<OxlintConfig, "jsPlugins" | "settings" | "rules" | "overrides">;
