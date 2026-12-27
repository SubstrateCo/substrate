import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import { taskConfigurationLimits } from "@substrate/contracts/tasks/configuration";
import { standardTaskLayout, type TaskLayout } from "@substrate/contracts/tasks/layouts";

import { useState } from "react";

import { LayoutCanvas } from "./layout-canvas";
import {
  recordLayoutEdit,
  redoLayoutEdit,
  undoLayoutEdit,
  type LayoutHistory,
} from "./layout-editing";
import { LayoutPreview, TaskLayoutSampleBlock } from "./layout-preview";
import { sampleContentOptions, sampleTaskContent, type SampleContentMode } from "./layout-samples";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { OptionSelect } from "@/components/forms/option-select";
import { PageSheet, PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { RecordTitle } from "@/components/records/detail/record-detail-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Copy,
  Eye,
  ListTodo,
  Maximize2,
  Minimize2,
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
  const [preview, setPreview] = useState(!configuration.canEdit);
  const [wide, setWide] = useState(true);
  const [sampleMode, setSampleMode] = useState<SampleContentMode>("populated");
  const [variantId, setVariantId] = useState(
    configuration.catalog.variants.find(
      (variant) => configuration.layoutByVariant[variant.id] === layout.id,
    )?.id,
  );
  const [reset, setReset] = useState(false);
  const [history, setHistory] = useState<LayoutHistory>({ past: [], present: layout, future: [] });
  if (history.present !== layout) setHistory({ past: [], present: layout, future: [] });
  const edit = (next: TaskLayout) => {
    if (!configuration.canEdit) return;
    const nextHistory = recordLayoutEdit(history, next);
    setHistory(nextHistory);
    onChange(nextHistory.present);
  };
  const step = (next: LayoutHistory) => {
    if (!configuration.canEdit || next === history) return;
    setHistory(next);
    onChange(next.present);
  };
  const variant =
    configuration.catalog.variants.find((candidate) => candidate.id === variantId) ??
    configuration.catalog.variants.at(0);
  const editing = configuration.canEdit && !preview;
  return (
    <PageSheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      label="Task layout editor"
      size={wide ? "wide" : "default"}
      transient
    >
      <PageSheetHeader
        title={
          <span className="flex min-w-0 items-center gap-2">
            <ListTodo aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{layout.name || "Untitled layout"}</span>
            <span className="shrink-0 text-xs font-normal text-muted-foreground">
              {preview ? "Preview" : "Edit"}
            </span>
          </span>
        }
        actions={
          <>
            {!preview && (
              <>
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
                          aria-label={wide ? "Use narrow sheet" : "Use wide sheet"}
                          onClick={() => setWide(!wide)}
                        >
                          {wide ? (
                            <Minimize2 aria-hidden="true" />
                          ) : (
                            <Maximize2 aria-hidden="true" />
                          )}
                          {wide ? "Narrow sheet" : "Wide sheet"}
                        </Button>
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
                            Layout limit reached ({taskConfigurationLimits.layouts}). Edit an
                            existing layout, or discard unsaved changes to add a different layout.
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
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Done
            </Button>
          </>
        }
      />
      <PageSheetBody
        data-testid="task-layout-editor"
        data-preview={preview}
        data-width={wide ? "wide" : "narrow"}
        data-sample-content={sampleMode}
      >
        <div className="grid min-w-0 gap-6">
          <RecordTitle name={sampleTaskContent[sampleMode].title} archived={false}>
            <div className="-ml-2 grid w-fit justify-self-start">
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
            </div>
          </RecordTitle>
          {preview ? (
            <LayoutPreview
              layout={layout}
              configuration={configuration}
              variant={variant}
              mode={sampleMode}
            />
          ) : (
            <LayoutCanvas
              layout={layout}
              configuration={configuration}
              editing={editing}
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
            />
          )}
        </div>
      </PageSheetBody>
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
    </PageSheet>
  );
}
