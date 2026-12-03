import type { ReactNode } from "react";

export type MeetingParticipantView = {
  id: string;
  name: string;
  image?: string | null;
  organizationName?: string;
  local: boolean;
  host: boolean;
  microphoneEnabled?: boolean;
  speaking?: boolean;
  video?: ReactNode;
};

export type MeetingControlsProps = {
  microphoneEnabled: boolean;
  cameraEnabled: boolean;
  sharing: boolean;
  disabled?: boolean;
  participantCount?: number;
  onMicrophone: () => void;
  onCamera: () => void;
  onShare: () => void;
  onDevices: () => void;
  onLeave: () => void;
};
