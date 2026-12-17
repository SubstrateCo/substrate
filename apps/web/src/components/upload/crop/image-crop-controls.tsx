import type { PictureKind } from "@substrate/contracts/files/pictures";

import { SegmentedControl } from "../../forms/segmented-control";
import type { CropMode } from "./crop-image";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { RotateCcw, RotateCw, ZoomIn, ZoomOut } from "lucide-react";

const sizingOptions = [
  { value: "fit", label: "Fit whole logo" },
  { value: "fill", label: "Fill square" },
] as const;

const minZoom = 1;
const maxZoom = 3;
const zoomStep = 0.25;

export function ImageCropControls({
  kind,
  mode,
  zoom,
  onModeChange,
  onZoomChange,
  onRotate,
  onReset,
}: {
  kind: PictureKind;
  mode: CropMode;
  zoom: number;
  onModeChange: (mode: CropMode) => void;
  onZoomChange: (zoom: number) => void;
  onRotate: (degrees: number) => void;
  onReset: () => void;
}) {
  const zoomControl = (
    <div className="flex min-w-0 flex-1 basis-full items-center sm:basis-auto">
      <IconAction
        type="button"
        label="Zoom out"
        disabled={zoom <= minZoom}
        onClick={() => onZoomChange(Math.max(minZoom, zoom - zoomStep))}
      >
        <ZoomOut aria-hidden="true" />
      </IconAction>
      <div className="mx-2 min-w-0 flex-1">
        <Slider
          aria-label="Zoom"
          min={minZoom}
          max={maxZoom}
          step={0.01}
          value={[zoom]}
          onValueChange={(values) => onZoomChange(values[0]!)}
        />
      </div>
      <IconAction
        type="button"
        label="Zoom in"
        disabled={zoom >= maxZoom}
        onClick={() => onZoomChange(Math.min(maxZoom, zoom + zoomStep))}
      >
        <ZoomIn aria-hidden="true" />
      </IconAction>
    </div>
  );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-0.5 gap-y-2 sm:flex-nowrap">
        {kind === "organization-logo" ? (
          <div>
            <SegmentedControl
              aria-label="Logo sizing"
              value={mode}
              options={sizingOptions}
              onValueChange={onModeChange}
            />
          </div>
        ) : (
          zoomControl
        )}
        <div className="ml-auto flex items-center gap-0.5 pl-2">
          <IconAction type="button" label="Rotate left" onClick={() => onRotate(-90)}>
            <RotateCcw aria-hidden="true" />
          </IconAction>
          <IconAction type="button" label="Rotate right" onClick={() => onRotate(90)}>
            <RotateCw aria-hidden="true" />
          </IconAction>
          <Button type="button" variant="ghost" size="sm" onClick={onReset}>
            Reset
          </Button>
        </div>
      </div>
      {kind === "organization-logo" && mode === "fill" && zoomControl}
    </div>
  );
}
