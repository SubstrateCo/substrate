import { ScrollView, View } from "react-native";

import { MeetingMediaToggles, type MeetingControlsProps } from "../room/meeting-controls";
import { MeetingVideo } from "../room/meeting-video";
import { PendingButton } from "@/components/agent-work/pending-button";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { EmptyState } from "@/features/records/ui/states";
import { LockKeyhole, TriangleAlert, VideoOff } from "lucide-react-native";

export function MeetingEnded({
  removed,
  idle,
  onClose,
}: {
  removed: boolean;
  idle?: boolean;
  onClose: () => void;
}) {
  let title = removed ? "You were removed from this meeting" : "This meeting has ended";
  let description = removed
    ? "Your microphone, camera, and screen sharing have stopped. Channel access is checked separately."
    : "Your conversation and shared messages are still available in the channel.";
  if (idle) {
    title = "You left this idle meeting";
    description =
      "Nobody spoke for a while, so you left automatically. Your microphone, camera, and screen sharing have stopped.";
  }
  return (
    <View className="flex-1 justify-center">
      <EmptyState
        icon={VideoOff}
        title={title}
        description={description}
        action={
          <Button variant="outline" onPress={onClose}>
            <Text>Close</Text>
          </Button>
        }
      />
    </View>
  );
}

/** The web pre-join view: a camera preview with its controls, then join or cancel. */
export function MeetingPrejoin({
  title,
  preview,
  previewMirrored,
  controls,
  cameraStatus,
  pending,
  joinDisabled,
  error,
  onJoin,
  onCancel,
}: {
  title: string;
  preview: MediaStreamTrack | null;
  previewMirrored: boolean;
  controls: MeetingControlsProps;
  cameraStatus: "off" | "starting" | "blocked" | "unavailable";
  pending: boolean;
  joinDisabled: boolean;
  error?: string | null;
  onJoin: () => void;
  onCancel: () => void;
}) {
  let cameraLabel = "Your camera is off";
  if (cameraStatus === "starting") cameraLabel = "Starting your camera…";
  if (cameraStatus === "blocked") cameraLabel = "Camera access is blocked";
  if (cameraStatus === "unavailable") cameraLabel = "Your camera is unavailable";
  return (
    <ScrollView contentContainerClassName="flex-grow justify-center gap-6 p-4">
      <View className="gap-2">
        <Text className="text-lg font-semibold" accessibilityRole="header">
          Ready to join?
        </Text>
        <Text className="text-sm text-muted-foreground">
          {`Check your microphone and camera before joining ${title}.`}
        </Text>
      </View>
      <View className="aspect-video items-center justify-center overflow-hidden rounded-xl border border-border bg-inset">
        {preview ? (
          <MeetingVideo track={preview} mirrored={previewMirrored} />
        ) : (
          <View className="items-center gap-3">
            <Icon as={VideoOff} className="size-8 text-muted-foreground" />
            <Text className="text-sm text-muted-foreground">{cameraLabel}</Text>
          </View>
        )}
        <View
          accessibilityLabel="Preview controls"
          className="absolute inset-x-0 bottom-4 flex-row justify-center gap-2"
        >
          <MeetingMediaToggles {...controls} pending={pending} showSpeaker={false} />
        </View>
        {/* Floats over the preview, so a device or join error does not move the Join row. */}
        {error ? (
          <View
            accessibilityRole="alert"
            className="absolute inset-x-4 top-4 flex-row gap-2 rounded-lg border border-border bg-card p-3"
          >
            <Icon as={TriangleAlert} className="mt-0.5 size-4 text-warning" />
            <Text className="min-w-0 flex-1 text-sm text-foreground">{error}</Text>
          </View>
        ) : null}
      </View>
      <View className="gap-4">
        <View className="flex-row items-center gap-2">
          <Icon as={LockKeyhole} className="size-3.5 text-muted-foreground" />
          <Text className="text-xs text-muted-foreground">
            Only people with channel access can join.
          </Text>
        </View>
        <View className="flex-row justify-end gap-2">
          <Button variant="outline" disabled={pending} onPress={onCancel}>
            <Text>Cancel</Text>
          </Button>
          <PendingButton
            pending={pending}
            disabled={joinDisabled}
            label="Join meeting"
            onPress={onJoin}
          />
        </View>
      </View>
    </ScrollView>
  );
}
