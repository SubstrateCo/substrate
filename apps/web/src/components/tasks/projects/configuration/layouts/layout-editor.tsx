import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import { taskConfigurationLimits } from "@substrate/contracts/tasks/configuration";
import { standardTaskLayout, type TaskLayout } from "@substrate/contracts/tasks/layouts";

import { useState } from "react";

import { LayoutCanvas, type LayoutSelection } from "./layout-canvas";
import { LayoutPreview, TaskLayoutSampleBlock } from "./layout-preview";
import { sampleContentOptions, sampleTaskContent, type SampleContentMode } from "./layout-samples";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { OptionSelect } from "@/components/forms/option-select";
import { SegmentedControl } from "@/components/forms/segmented-control";
import {
  recordLayoutEdit,
  redoLayoutEdit,
  undoLayoutEdit,
  type LayoutHistory,
} from "@/components/layout/sheet-editor/layout-history";
import { SheetEditorWorkspace } from "@/components/layout/sheet-editor/sheet-editor-workspace";
import { RecordTitle } from "@/components/records/detail/record-detail-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Copy,
  Eye,
  PanelsTopLeft,
  ChevronDown,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
} from "lucide-react";

export function LayoutEditor({
  layout,
  configuration,
  onChange,
  onDuplicate,
  onClose,
}: {
  layout: TaskLayout;
  configuration: ProjectTaskConfiguration;
  onChange: (layout: TaskLayout) => void;
  onDuplicate: () => void;
  onClose: () => void;
}) {
  const [showPreview, setPreview] = useState(false);
  const preview = showPreview || !configuration.canEdit;
  const [selection, select] = useState<LayoutSelection>({});
  const [wide, setWide] = useState(true);
  const [sampleMode, setSampleMode] = useState<SampleContentMode>("populated");
  const [variantId, setVariantId] = useState(
    () =>
      configuration.catalog.variants.find(
        (variant) => configuration.layoutByVariant[variant.id] === layout.id,
      )?.id,
  );
  const [reset, setReset] = useState(false);
  const [history, setHistory] = useState<LayoutHistory<TaskLayout>>({
    past: [],
    present: layout,
    future: [],
  });
  if (history.present !== layout) setHistory({ past: [], present: layout, future: [] });
  const edit = (next: TaskLayout) => {
    step(recordLayoutEdit(history, next));
  };
  const step = (next: LayoutHistory<TaskLayout>) => {
    if (!configuration.canEdit || next === history) return;
    setHistory(next);
    onChange(next.present);
  };
  const variant =
    configuration.catalog.variants.find((candidate) => candidate.id === variantId) ??
    configuration.catalog.variants.at(0);
  const editing = configuration.canEdit && !preview;
  return (
    <SheetEditorWorkspace
      onClose={onClose}
      onUndo={editing ? () => step(undoLayoutEdit(history)) : undefined}
      onRedo={editing ? () => step(redoLayoutEdit(history)) : undefined}
      onClearSelection={
        editing && (selection.item || selection.panel)
          ? () => select({ section: selection.section })
          : undefined
      }
      label="Task layout editor"
      title={
        <span className="flex min-w-0 items-center gap-2">
          <PanelsTopLeft aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="hidden shrink-0 font-normal text-muted-foreground md:inline">
            Task layouts /
          </span>
          <span className="truncate">{layout.name || "Untitled layout"}</span>
          <span className="hidden shrink-0 rounded-md bg-inset px-2 py-0.5 text-xs font-normal text-muted-foreground sm:inline">
            {preview ? "Preview" : "Edit"}
          </span>
        </span>
      }
      actions={
        <>
          {!preview && (
            <>
              <span className="mr-3 hidden text-xs text-muted-foreground lg:inline">
                Save changes in project settings
              </span>
              <div
                role="group"
                aria-label="Layout history"
                className="mr-2 flex items-center gap-0.5 border-r pr-2"
              >
                <IconAction
                  type="button"
                  label="Undo layout change"
                  disabled={!history.past.length || !configuration.canEdit}
                  onClick={() => step(undoLayoutEdit(history))}
                >
                  <Undo2 aria-hidden="true" />
                </IconAction>
                <IconAction
                  type="button"
                  label="Redo layout change"
                  disabled={!history.future.length || !configuration.canEdit}
                  onClick={() => step(redoLayoutEdit(history))}
                >
                  <Redo2 aria-hidden="true" />
                </IconAction>
              </div>
              {configuration.canEdit && (
                <Popover>
                  <PopoverTrigger asChild>
                    <IconAction type="button" label="Layout settings">
                      <SlidersHorizontal aria-hidden="true" />
                    </IconAction>
                  </PopoverTrigger>
                  <PopoverContent align="end" width="wide" variant="menu">
                    <div className="grid gap-3 p-3">
                      <div className="grid gap-2">
                        <Label htmlFor={`layout-name-${layout.id}`}>Layout name</Label>
                        <Input
                          id={`layout-name-${layout.id}`}
                          value={layout.name}
                          maxLength={200}
                          onChange={(event) => edit({ ...layout, name: event.target.value })}
                        />
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={onDuplicate}
                        disabled={configuration.layouts.length >= taskConfigurationLimits.layouts}
                      >
                        <Copy aria-hidden="true" />
                        Duplicate layout
                      </Button>
                      {configuration.layouts.length >= taskConfigurationLimits.layouts && (
                        <p className="text-sm text-muted-foreground">
                          Layout limit reached ({taskConfigurationLimits.layouts}). Edit an existing
                          layout, or discard unsaved changes to add a different layout.
                        </p>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setReset(true)}
                      >
                        <RotateCcw aria-hidden="true" />
                        Reset layout
                      </Button>
                    </div>
                  </PopoverContent>
                </Popover>
              )}
            </>
          )}
          {configuration.canEdit && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={preview ? "Back to layout editor" : "Preview task sheet"}
              aria-pressed={preview}
              onClick={() => setPreview(!preview)}
            >
              {preview ? <SlidersHorizontal aria-hidden="true" /> : <Eye aria-hidden="true" />}
              {preview ? "Edit" : "Preview"}
            </Button>
          )}
          <Button type="button" size="sm" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div
        className="flex min-h-0 flex-1"
        data-testid="task-layout-editor"
        data-preview={preview}
        data-width={!preview || wide ? "wide" : "narrow"}
        data-sample-content={sampleMode}
      >
        <LayoutCanvas
          layout={layout}
          configuration={configuration}
          selection={selection}
          onSelect={select}
          editing={editing}
          narrow={preview && !wide}
          renderItem={(id) => (
            <TaskLayoutSampleBlock
              key={`${id}:${sampleMode}`}
              id={id}
              configuration={configuration}
              variant={variant}
              mode={sampleMode}
              editing={editing}
            />
          )}
          onChange={edit}
          toolbar={
            <div className="flex min-w-0 items-center justify-center gap-2">
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    aria-label="Sample content settings"
                  >
                    {variant?.name ?? "Task"} ·{" "}
                    {sampleMode === "populated"
                      ? "Sample data"
                      : `${sampleContentOptions.find((option) => option.value === sampleMode)?.label} sample`}
                    <ChevronDown aria-hidden="true" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" variant="menu">
                  <div className="grid gap-3 p-3">
                    {configuration.catalog.variants.length > 1 && (
                      <OptionSelect
                        value={variant?.id}
                        options={configuration.catalog.variants.map((candidate) => ({
                          value: candidate.id,
                          label: candidate.name,
                        }))}
                        onChange={setVariantId}
                        trigger={{ "aria-label": "Sample task type", width: "fill" }}
                      />
                    )}
                    <Label htmlFor="task-layout-sample-content">Sample content</Label>
                    <OptionSelect
                      value={sampleMode}
                      options={sampleContentOptions}
                      onChange={setSampleMode}
                      trigger={{
                        id: "task-layout-sample-content",
                        "aria-label": "Sample content",
                        width: "fill",
                      }}
                    />
                  </div>
                </PopoverContent>
              </Popover>
              {preview && (
                <SegmentedControl
                  aria-label="Preview width"
                  value={wide ? "wide" : "narrow"}
                  options={[
                    { value: "wide", label: "Wide" },
                    { value: "narrow", label: "Narrow" },
                  ]}
                  onValueChange={(value) => setWide(value === "wide")}
                />
              )}
            </div>
          }
        >
          <RecordTitle name={sampleTaskContent[sampleMode].title} archived={false} />
          {preview && (
            <LayoutPreview
              layout={layout}
              configuration={configuration}
              variant={variant}
              mode={sampleMode}
            />
          )}
        </LayoutCanvas>
      </div>
      {reset && (
        <ConfirmDialog
          title={`Reset “${layout.name}”?`}
          description="Replace this layout with the standard task sheet. Task data and type assignments are kept. You can undo this change."
          confirmLabel="Reset layout"
          onClose={() => setReset(false)}
          onConfirm={() => {
            edit({ ...standardTaskLayout(layout.id), name: layout.name });
            setReset(false);
          }}
        />
      )}
    </SheetEditorWorkspace>
  );
}
