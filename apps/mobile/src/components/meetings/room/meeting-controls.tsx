import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import {
  LogOut,
  Mic,
  MicOff,
  SwitchCamera,
  Video,
  VideoOff,
  Volume2,
  VolumeOff,
  type LucideIcon,
} from "lucide-react-native";

function Toggle({
  on,
  label,
  icon,
  onPress,
  disabled,
}: {
  on: boolean;
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      variant={on ? "accent" : "outline"}
      size="icon"
      accessibilityRole="togglebutton"
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={() => {
        haptic("selection");
        onPress();
      }}
    >
      <Icon as={icon} />
    </Button>
  );
}

export type MeetingControlsProps = {
  microphoneEnabled: boolean;
  cameraEnabled: boolean;
  speakerOn: boolean;
  onMicrophone: () => void;
  onCamera: () => void;
  onSwitchCamera: () => void;
  onSpeaker: () => void;
};

/** The microphone, camera, front or back camera, and speaker controls a phone call has. */
export function MeetingMediaToggles({
  microphoneEnabled,
  cameraEnabled,
  speakerOn,
  onMicrophone,
  onCamera,
  onSwitchCamera,
  onSpeaker,
  pending,
  showSpeaker = true,
}: MeetingControlsProps & { pending?: boolean; showSpeaker?: boolean }) {
  return (
    <>
      <Toggle
        on={microphoneEnabled}
        label={microphoneEnabled ? "Mute microphone" : "Unmute microphone"}
        icon={microphoneEnabled ? Mic : MicOff}
        onPress={onMicrophone}
        disabled={pending}
      />
      <Toggle
        on={cameraEnabled}
        label={cameraEnabled ? "Turn camera off" : "Turn camera on"}
        icon={cameraEnabled ? Video : VideoOff}
        onPress={onCamera}
        disabled={pending}
      />
      {cameraEnabled ? (
        <Button
          variant="outline"
          size="icon"
          accessibilityLabel="Switch camera"
          disabled={pending}
          onPress={() => {
            haptic("selection");
            onSwitchCamera();
          }}
        >
          <Icon as={SwitchCamera} />
        </Button>
      ) : null}
      {showSpeaker ? (
        <Toggle
          on={speakerOn}
          label={speakerOn ? "Turn speaker off" : "Turn speaker on"}
          icon={speakerOn ? Volume2 : VolumeOff}
          onPress={onSpeaker}
        />
      ) : null}
    </>
  );
}

/** The call's control bar, as the web room's, with the phone's camera and speaker switches. */
export function MeetingControls({
  onLeave,
  ...toggles
}: MeetingControlsProps & { onLeave: () => void }) {
  return (
    <View
      accessibilityLabel="Meeting controls"
      className="flex-row flex-wrap items-center justify-center gap-2"
    >
      <MeetingMediaToggles {...toggles} />
      <Button
        className="ml-2"
        variant="destructive"
        onPress={() => {
          haptic("destructive");
          onLeave();
        }}
      >
        <Icon as={LogOut} />
        <Text>Leave</Text>
      </Button>
    </View>
  );
}
