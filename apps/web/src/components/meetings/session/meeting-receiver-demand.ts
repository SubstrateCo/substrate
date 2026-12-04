import type { CameraQuality } from "../media/types";
import type { ReceiverDemand } from "@/components/meetings/media";

export function meetingReceiverDemand(
  participantIds: string[],
  localId: string | undefined,
  visibleCameraIds: string[],
  visible: boolean,
  options?: {
    localSharing?: boolean;
    activeScreenParticipantIds?: string[];
    cameraQualities?: Record<string, CameraQuality>;
  },
): ReceiverDemand[] {
  const activeRemoteScreens = (options?.activeScreenParticipantIds ?? []).filter(
    (id) => id !== localId && participantIds.includes(id),
  );
  return participantIds
    .filter((id) => id !== localId)
    .flatMap((participantId) => {
      const demand: ReceiverDemand[] = [{ participantId, source: "microphone" }];
      if (visible && visibleCameraIds.includes(participantId)) {
        const camera: ReceiverDemand = { participantId, source: "camera" };
        const quality = options?.cameraQualities?.[participantId];
        if (quality) camera.quality = quality;
        demand.push(camera);
      }
      if (
        visible &&
        !options?.localSharing &&
        (activeRemoteScreens.length === 0 || participantId === activeRemoteScreens[0])
      )
        demand.push({ participantId, source: "screen" });
      return demand;
    });
}
