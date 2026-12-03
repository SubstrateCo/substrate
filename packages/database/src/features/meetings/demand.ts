import type { MeetingTrackKind } from "@substrate/contracts/meetings";

export type Receiver = {
  id: string;
  receiveAudio: boolean;
  receiveVideo: boolean;
  receiveScreen: boolean;
};
export type Demand = {
  receiverEndpointId: string;
  sourceEndpointId: string;
  kind: MeetingTrackKind;
};

export function receives(
  receiver: Pick<Receiver, "receiveAudio" | "receiveVideo" | "receiveScreen">,
  kind: MeetingTrackKind,
) {
  if (kind === "audio") return receiver.receiveAudio;
  if (kind === "video") return receiver.receiveVideo;
  return receiver.receiveScreen;
}

/** Demand can precede a track. This avoids waiting for a publication to request reception. */
export function demanded(
  receivers: readonly Receiver[],
  demands: readonly Demand[],
  sourceId: string,
  kind: MeetingTrackKind,
  receiverId?: string,
) {
  return demands.some(
    (d) =>
      d.sourceEndpointId === sourceId &&
      d.kind === kind &&
      d.receiverEndpointId !== sourceId &&
      (!receiverId || d.receiverEndpointId === receiverId) &&
      receivers.some(
        (receiver) => receiver.id === d.receiverEndpointId && receives(receiver, kind),
      ),
  );
}
