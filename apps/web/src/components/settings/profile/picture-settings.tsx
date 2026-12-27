import { ErrorState } from "../../feedback/states/error-state";
import {
  PictureUpload,
  PictureUploadLoading,
  type PictureUploadProps,
} from "../../upload/picture-upload";
import { SettingsDetail } from "@/components/layout/settings";
import type { ResourceStatus } from "@/lib/resource-state";

export function PictureSettings({
  title,
  state,
  description,
  onRetry,
  ...upload
}: PictureUploadProps & {
  title: string;
  state: ResourceStatus;
  description: string;
  onRetry: () => void;
}) {
  const subject = title.toLowerCase();
  return (
    <SettingsDetail title={title} description={description}>
      {state === "loading" && (
        <PictureUploadLoading kind={upload.kind} label={`Loading ${subject}`} />
      )}
      {(state === "error" || state === "unavailable") && (
        <ErrorState variant="compact" title={`Couldn’t load the ${subject}`} onRetry={onRetry} />
      )}
      {(state === "stale" || state === "ready") && <PictureUpload {...upload} />}
    </SettingsDetail>
  );
}
