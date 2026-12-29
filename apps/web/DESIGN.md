# Substrate design contract

Start with shared components and their variants. They own typography, spacing, radius, motion and states. Follow [AGENTS.md](AGENTS.md) for primitive changes.

## 1. Visual hierarchy and destructive actions

- Use `PageHeader` for pages and panes, `Heading variant="record"` for record names and `GroupTitle` for groups. Give metadata less emphasis than descriptions.
- Reserve the accent for actions, links and attention. Use semantic focus, selection and status tokens. Pair status colour with an icon or text.
- Give each surface one primary action. Keep secondary actions quiet. Put destructive menu items below a separator. Use `DangerZoneCard` for destructive settings.
- Use a destructive `ConfirmDialog` before deleting records, removing access, leaving a group or disconnecting an account. Name the target and use a specific verb: “Delete Launch plan?” → “Delete”. Leaving a live meeting and removing a replaceable profile picture can act immediately.

## 2. Validation copy

- Give required `NativeField` controls a specific `missingMessage`: “Enter a contact name.” Use `data-missing-message` on raw required inputs.
- Map draft errors to fields. Show `FieldError` directly below the input in place of `FieldDescription`. Use `FieldSet` and `FieldLegend` for related controls.

## 3. Shared building blocks

### Items and card-like UI

- Use `Item` for compact rows and previews. Use plain content for text that must remain fully visible. Preserve list semantics and keep independent controls outside links and buttons.
- Use `Card` for a standalone panel with a header and body. Inside a card, sheet, dialog or framed panel, group flat rows with headings and spacing. Never nest cards.
- Use `AppTable` for tables. Let it own sorting, loading, errors and pagination. Link the first column to the record. Use `Board` for task boards; keep card controls independently clickable.

### Pages and settings

- `WorkspaceFrame` owns app availability, navigation, badges, shortcuts and global overlays. `PageLayout` owns responsive asides and saved widths.
- Compose workspace pages with `PageLayout` and `PageContent`. Use `PageView` for a fixed header and navigation above `PageBody`. Let a board, grid or message log own its scroll area. Use reading width for prose and full width for collections.
- Use `PageToolbar` for search, `FilterBar` for collection filters and `actions` for trailing controls. Reserve segmented controls for switching views or modes. Group results with `PageSection`.
- Use `SettingsPanel` and `SettingsSection` for settings. For drafts use `SettingsFormCard` and guard unsaved changes across navigation, workspace switches and sign-out. Omit save controls for immediate preferences.
- Use `AuthFrame` for guest pages. Let the parent layout size buttons.

### Record sheets

- Use `PageSheet` for temporary details and an inline pane or `PageAside` for persistent details. Switch to a sheet on narrow screens when appropriate. Preserve record links, access checks and unsaved drafts.
- Name the record kind in the header and the record in the body. Order header actions: edit, copy content, open elsewhere, more, close.
- Use `RecordDetailLayout` for framing. Put properties before related sections and activity last. Expose add actions for empty sections. Use compact `Item` rows without borders or dividers.

### People

- Choose one actor with `ActorSelect`, several with `PeoplePicker`. Offer known people directly. Use email for organization invitations.
- Use `ActorAvatar` for mixed lists, `PersonAvatar` for people and `WorkspaceTile` for organizations. Identify agents and external participants explicitly.
- Open sharing and access in `AccessSheet` or `ShareAccessSheet`. Use `PeopleList` for membership and grants.

### Dates

- Use `DateField` for date-only input and `datetime-local` for date and time. Offer searchable IANA time zones.
- Keep calendar dates separate from instants. Use `DueDate` for deadlines and `Timestamp` for times with full details on hover. Use shared formatters from `lib/format/date.ts`.

### Feedback

- Use `ContentNotice` for empty or unavailable content. Show one `ErrorState` in the failed region. Offer retry only when it can help.
- Keep visible data on refresh failure. Use `StaleNotice` where it fits without moving content. Otherwise use the query's `meta.refreshError` toast.
- Use `InlineNotice` for persistent content state with one corrective action. Put submit errors in `FormMessage`. Use a single updating toast for transient progress, success or errors away from a form.

## 4. Icons

- Reuse one Lucide icon per concept. Get record icons and labels from `entityKinds`. Use `Spinner` while loading.
- Give icon buttons an `aria-label` and matching `Tooltip`. Include the target when needed.
- Use a ghost `Plus` in pane and sidebar headers. Use a labelled primary action on pages and in empty states.
- Put compact actions in `RowActions`. Keep labelled decisions such as “Approve” visible. Group pane tools as ghost icon buttons.

## 5. Spacing

Let layout components set responsive gaps and insets. Keep related controls closer together than sections. Avoid empty slots for hidden actions or errors.

## 6. Motion

Use shared motion for live arrivals and exits. Keep loaded history, keyboard-opened palettes and rapid list updates still. Respect reduced motion in CSS and JavaScript. Show live work with `WorkIndicator` and Needs you with a steady dot.

## 7. Copy

Use sentence case and shared domain labels. Use “New task” for the trigger and title, “Create task” for submit and “Save” for edits. Use specific verbs for other actions: “Move task”, “Share project”, “Start conversation”.
