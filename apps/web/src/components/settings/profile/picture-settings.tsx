import { ErrorState } from "../../feedback/states/error-state";
import {
  PictureUpload,
  PictureUploadLoading,
  type PictureUploadProps,
} from "../../upload/picture-upload";
import { SettingsCard, SettingsDetail } from "@/components/layout/settings";
import type { ResourceStatus } from "@/lib/resource-state";

export function PictureSettings({
  title,
  state,
  description,
  onRetry,
  layout = "card",
  ...upload
}: Omit<PictureUploadProps, "framed"> & {
  title: string;
  state: ResourceStatus;
  description: string;
  onRetry: () => void;
  layout?: "card" | "row";
}) {
  const Frame = layout === "row" ? SettingsDetail : SettingsCard;
  const framed = layout !== "row";
  const subject = title.toLowerCase();
  return (
    <Frame title={title} description={description}>
      {state === "loading" && (
        <PictureUploadLoading kind={upload.kind} framed={framed} label={`Loading ${subject}`} />
      )}
      {(state === "error" || state === "unavailable") && (
        <ErrorState variant="compact" title={`Couldn’t load the ${subject}`} onRetry={onRetry} />
      )}
      {(state === "stale" || state === "ready") && <PictureUpload {...upload} framed={framed} />}
    </Frame>
  );
}
