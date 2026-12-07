import { cameraQuality } from "@substrate/contracts/meetings/media/demand";
import type { CameraQuality } from "@substrate/contracts/meetings/media/types";
import {
  meetingFilmstrip,
  meetingGridLayout,
  meetingLabelHeight,
  videoHeight,
} from "@substrate/contracts/meetings/stage-layout";

import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";

import { MeetingVideo } from "./meeting-video";
import { PersonAvatar } from "@/components/messaging/shared/person-avatar";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { MeetingParticipantView } from "@/features/meetings/use-meeting-session";
import { EmptyState } from "@/features/records/ui/states";
import { cn } from "@/lib/utils";
import { useTheme } from "@/theme/provider";
import { Grid2X2, Maximize2, MicOff, Users } from "lucide-react-native";

const gap = 12;
/** Media that arrives within this time never shows a connection overlay. */
const overlayDelayMs = 1_500;

/** The name strip below a tile's video, or above the focused view. */
function ParticipantLabel({
  participant,
  className,
  children,
}: {
  participant: MeetingParticipantView;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <View
      className={cn("flex-row items-center gap-2 bg-surface px-3", className)}
      style={{ height: meetingLabelHeight }}
    >
      {participant.microphoneEnabled === false ? (
        <Icon
          as={MicOff}
          className="size-3.5 text-muted-foreground"
          accessibilityLabel="Microphone muted"
        />
      ) : null}
      <Text className="min-w-0 flex-1 text-xs font-medium" numberOfLines={1}>
        {participant.name}
        {participant.local ? " (you)" : ""}
        {participant.host ? " · Host" : ""}
      </Text>
      {children}
    </View>
  );
}

function ParticipantMedia({ participant }: { participant: MeetingParticipantView }) {
  const { colors } = useTheme();
  // The overlay waits, so media that arrives quickly never flashes it.
  const [overlay, setOverlay] = useState<typeof participant.connection>();
  const connection = participant.connection;
  useEffect(() => {
    if (!connection) return;
    const timer = setTimeout(() => setOverlay(connection), overlayDelayMs);
    return () => {
      clearTimeout(timer);
      setOverlay(undefined);
    };
  }, [connection]);
  const shown = overlay === connection ? overlay : undefined;
  return (
    <View className="min-h-0 flex-1 items-center justify-center overflow-hidden bg-inset">
      {participant.video ? (
        <MeetingVideo track={participant.video} mirrored={participant.mirrored} />
      ) : (
        <PersonAvatar name={participant.name} image={participant.image} size="lg" />
      )}
      {shown ? (
        <View
          accessibilityRole="progressbar"
          className="absolute inset-0 flex-row items-center justify-center gap-2 bg-inset/80"
        >
          <ActivityIndicator size="small" color={colors["muted-foreground"]} />
          <Text className="text-xs text-muted-foreground">
            {shown === "reconnecting" ? "Reconnecting…" : "Connecting…"}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function ParticipantTile({
  participant,
  onFocus,
}: {
  participant: MeetingParticipantView;
  onFocus?: () => void;
}) {
  return (
    <View
      accessibilityLabel={`${participant.name}${participant.local ? ", you" : ""}`}
      className="h-full w-full overflow-hidden rounded-lg border border-border"
    >
      <ParticipantMedia participant={participant} />
      <ParticipantLabel participant={participant} className="border-t border-border">
        {onFocus ? (
          <Button
            variant="ghost"
            size="icon-xs"
            accessibilityLabel={`Focus ${participant.name}`}
            onPress={onFocus}
          >
            <Icon as={Maximize2} />
          </Button>
        ) : null}
      </ParticipantLabel>
    </View>
  );
}

/**
 * The web meeting stage: everyone in the largest grid that fits, or one person or a shared screen
 * on stage above a filmstrip. Every tile on screen receives video, at the quality its size needs.
 */
export function MeetingStage({
  participants,
  screenShare,
  onVisibleParticipantsChange,
}: {
  participants: MeetingParticipantView[];
  screenShare?: { name: string; track: MediaStreamTrack };
  onVisibleParticipantsChange: (ids: string[], qualities: Record<string, CameraQuality>) => void;
}) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [bounds, setBounds] = useState({ width: 0, height: 0 });
  const focused = participants.find((participant) => participant.id === focusedId);
  const sharing = !!screenShare;
  const layout = meetingGridLayout(participants.length, { ...bounds, gap });
  const qualityPairs = participants
    .map(
      (participant) =>
        `${participant.id}:${cameraQuality(participant.id, focused?.id ?? null, sharing, layout.tileWidth)}`,
    )
    .join(",");
  useEffect(() => {
    const qualities: Record<string, CameraQuality> = {};
    for (const pair of qualityPairs.split(",").filter(Boolean)) {
      const [id, quality] = pair.split(":");
      if (id && (quality === "high" || quality === "low")) qualities[id] = quality;
    }
    onVisibleParticipantsChange(Object.keys(qualities).sort(), qualities);
  }, [onVisibleParticipantsChange, qualityPairs]);
  if (participants.length === 0)
    return <EmptyState icon={Users} title="Connecting to the meeting" />;
  const staged = screenShare || focused;
  // A focused participant's video already fills the stage, so the filmstrip leaves them out.
  const filmstrip = participants.filter((participant) => screenShare || participant !== focused);
  const strip = meetingFilmstrip(bounds.height);
  return (
    <View
      className="min-h-0 flex-1 gap-3 p-3"
      onLayout={({ nativeEvent }) =>
        setBounds({
          width: nativeEvent.layout.width - 24,
          height: nativeEvent.layout.height - 24,
        })
      }
    >
      {staged ? (
        <>
          <View className="min-h-0 flex-1 overflow-hidden rounded-lg border border-border">
            {screenShare ? (
              <>
                <Text className="bg-surface px-3 py-2 text-xs text-muted-foreground">
                  {`${screenShare.name} is sharing`}
                </Text>
                <View className="min-h-0 flex-1 bg-inset">
                  <MeetingVideo track={screenShare.track} contain />
                </View>
              </>
            ) : focused ? (
              <>
                <ParticipantLabel participant={focused} className="border-b border-border">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    accessibilityLabel="Show everyone"
                    onPress={() => setFocusedId(null)}
                  >
                    <Icon as={Grid2X2} />
                  </Button>
                </ParticipantLabel>
                <ParticipantMedia participant={focused} />
              </>
            ) : null}
          </View>
          {filmstrip.length > 0 ? (
            <ScrollView
              horizontal
              accessibilityLabel="Meeting participants"
              showsHorizontalScrollIndicator={false}
              style={{ height: strip.height, flexGrow: 0 }}
              contentContainerStyle={{ gap: 8 }}
            >
              {filmstrip.map((participant) => (
                <View key={participant.id} style={{ width: strip.tileWidth, height: strip.height }}>
                  <ParticipantTile
                    participant={participant}
                    onFocus={screenShare ? undefined : () => setFocusedId(participant.id)}
                  />
                </View>
              ))}
            </ScrollView>
          ) : null}
        </>
      ) : (
        <View className="min-h-0 flex-1 items-center justify-center">
          <View
            accessibilityLabel="Meeting participants"
            className="flex-row flex-wrap justify-center"
            style={{ width: layout.width, gap }}
          >
            {participants.map((participant) => (
              <View
                key={participant.id}
                style={{
                  width: layout.tileWidth,
                  height: videoHeight(layout.tileWidth) + meetingLabelHeight,
                }}
              >
                <ParticipantTile
                  participant={participant}
                  onFocus={() => setFocusedId(participant.id)}
                />
              </View>
            ))}
          </View>
        </View>
      )}
    </View>
  );
}
