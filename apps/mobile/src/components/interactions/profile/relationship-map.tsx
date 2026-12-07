import { recordTypes } from "@substrate/contracts/records";
import { relationLabel } from "@substrate/contracts/records/relation-label";

import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import type { recordRequests } from "@/features/records/requests";
import { EmptyState } from "@/features/records/ui/states";
import { useTheme } from "@/theme/provider";
import {
  Building2,
  Calendar,
  Contact,
  FolderKanban,
  Handshake,
  Link2,
  ListTodo,
  Maximize2,
  MessageSquare,
  UserRound,
  ZoomIn,
  ZoomOut,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

export type InteractionConnection = Awaited<
  ReturnType<typeof recordRequests.interactionProfile>
>["connections"][number];

/** Each record type keeps one colour across its edge, dot and icon, as on the web. */
const tones = {
  company: "chart-1",
  contact: "chart-2",
  deal: "chart-4",
  calendar_event: "chart-3",
  task: "chart-5",
  other: "chart-6",
} as const;
type Tone = keyof typeof tones;
type ConnectionType = InteractionConnection["entityType"];
const toneByType: Partial<Record<ConnectionType, Tone>> = {
  company: "company",
  contact: "contact",
  deal: "deal",
  calendar_event: "calendar_event",
  task: "task",
};
const toneOf = (type: ConnectionType): Tone => toneByType[type] ?? "other";
const icons: Partial<Record<ConnectionType, LucideIcon>> = {
  company: Building2,
  contact: Contact,
  deal: Handshake,
  calendar_event: Calendar,
  task: ListTodo,
  project: FolderKanban,
  contact_interaction: MessageSquare,
};

const panGesture = () => Gesture.Pan();
const pinchGesture = () => Gesture.Pinch();
const together = (...gestures: Parameters<typeof Gesture.Simultaneous>) =>
  Gesture.Simultaneous(...gestures);

/** Saved relationships are structural; explicit record links are drawn dashed. */
const isLink = (connection: InteractionConnection) =>
  connection.relation === "related_to" || connection.relation === "created_from";

// The web's narrow layout: the profile on top, each record type stacked under it, indented.
const nodeWidth = 224;
const nodeHeight = 58;
const subjectHeight = 66;
const labelHeight = 28;
const rowGap = 8;
const groupGap = 32;
const indent = 64;
const trunk = 36;
const margin = 24;

type Placed =
  | { kind: "label"; type: ConnectionType; count: number; y: number }
  | { kind: "node"; connection: InteractionConnection; y: number };

function layout(connections: InteractionConnection[]) {
  // Hermes has no Map.groupBy.
  const byType = new Map<ConnectionType, InteractionConnection[]>();
  for (const connection of connections) {
    const members = byType.get(connection.entityType);
    if (members) members.push(connection);
    else byType.set(connection.entityType, [connection]);
  }
  const groups = [...byType];
  const placed: Placed[] = [];
  let y = subjectHeight + groupGap;
  for (const [type, members] of groups) {
    placed.push({ kind: "label", type, count: members.length, y });
    y += labelHeight;
    for (const connection of members) {
      placed.push({ kind: "node", connection, y });
      y += nodeHeight + rowGap;
    }
    y += groupGap - rowGap;
  }
  return { placed, height: y };
}

/**
 * A profile and its saved connections, as the web map draws them on a phone: the profile on top and
 * each record type stacked under it. Drag to move, pinch to zoom, and tap a record to open it.
 */
export function RelationshipMap({
  title,
  type,
  connections,
  onOpen,
}: {
  title: string;
  type: "person" | "company";
  connections: InteractionConnection[];
  onOpen: (connection: InteractionConnection) => void;
}) {
  const { colors } = useTheme();
  const { placed, height } = layout(connections);
  const width = indent + nodeWidth + margin;
  const x = useSharedValue(margin);
  const y = useSharedValue(margin);
  const scale = useSharedValue(1);
  const start = useSharedValue({ x: 0, y: 0, scale: 1 });
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const clamp = (value: number) => {
    "worklet";
    return Math.min(1.5, Math.max(0.3, value));
  };
  const pan = panGesture()
    .onStart(() => {
      "worklet";
      start.set({ x: x.get(), y: y.get(), scale: scale.get() });
    })
    .onUpdate((event) => {
      "worklet";
      x.set(start.get().x + event.translationX);
      y.set(start.get().y + event.translationY);
    });
  const pinch = pinchGesture()
    .onStart(() => {
      "worklet";
      start.set({ x: x.get(), y: y.get(), scale: scale.get() });
    })
    .onUpdate((event) => {
      "worklet";
      scale.set(clamp(start.get().scale * event.scale));
    });
  const view = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }],
  }));
  const zoom = (factor: number) => scale.set(withTiming(clamp(scale.get() * factor)));
  const fit = () => {
    const fitted = frame.width ? clamp(Math.min(1, (frame.width - 2 * margin) / width)) : 1;
    scale.set(withTiming(fitted));
    x.set(withTiming(margin));
    y.set(withTiming(margin));
  };
  const SubjectIcon = type === "person" ? UserRound : Building2;
  return (
    <View className="flex-1 gap-3 px-4 py-3">
      <Text className="text-sm text-muted-foreground">
        Saved affiliations and explicit record links. Names in summaries do not establish a
        relationship.
      </Text>
      <Legend />
      <View
        accessibilityLabel="Relationship map"
        className="min-h-96 flex-1 overflow-hidden rounded-xl border border-border bg-inset"
        onLayout={(event) => setFrame(event.nativeEvent.layout)}
      >
        {connections.length ? (
          <>
            <GestureDetector gesture={together(pan, pinch)}>
              <View style={StyleSheet.absoluteFill}>
                <Animated.View style={[{ width, height, transformOrigin: "top left" }, view]}>
                  <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
                    {placed.flatMap((item) =>
                      item.kind === "node"
                        ? [
                            <Path
                              key={`${item.connection.entityId}:${item.connection.relation}`}
                              d={`M ${trunk} ${subjectHeight} V ${item.y + nodeHeight / 2 - 8} Q ${trunk} ${item.y + nodeHeight / 2} ${trunk + 8} ${item.y + nodeHeight / 2} H ${indent}`}
                              stroke={colors["muted-foreground"]}
                              strokeOpacity={0.8}
                              strokeWidth={1.5}
                              strokeDasharray={isLink(item.connection) ? "5 5" : undefined}
                              fillOpacity={0}
                            />,
                          ]
                        : [],
                    )}
                  </Svg>
                  <View
                    style={{ position: "absolute", left: 0, top: 0, width: nodeWidth }}
                    className="flex-row items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3"
                  >
                    <View className="size-10 items-center justify-center rounded-lg bg-foreground">
                      <Icon as={SubjectIcon} className="size-5 text-background" />
                    </View>
                    <View className="min-w-0 flex-1">
                      <Text numberOfLines={1} className="text-base font-medium">
                        {title}
                      </Text>
                      <Text className="text-xs text-muted-foreground">
                        {connections.length === 1
                          ? "1 connection"
                          : `${connections.length} connections`}
                      </Text>
                    </View>
                  </View>
                  {placed.map((item) =>
                    item.kind === "label" ? (
                      <View
                        key={`label:${item.type}`}
                        style={{
                          position: "absolute",
                          left: indent,
                          top: item.y,
                          width: nodeWidth,
                        }}
                        className="h-7 flex-row items-center gap-2 px-1"
                      >
                        <View
                          className="size-2 rounded-full"
                          style={{ backgroundColor: colors[tones[toneOf(item.type)]] }}
                        />
                        <Text className="text-xs font-medium text-muted-foreground">
                          {recordTypes[item.type].plural}
                        </Text>
                        <Text className="text-xs tabular-nums text-muted-foreground">
                          {item.count}
                        </Text>
                      </View>
                    ) : (
                      <ConnectionNode
                        key={`${item.connection.entityId}:${item.connection.relation}`}
                        connection={item.connection}
                        top={item.y}
                        onOpen={onOpen}
                      />
                    ),
                  )}
                </Animated.View>
              </View>
            </GestureDetector>
            <View
              accessibilityLabel="Map view"
              className="absolute bottom-3 right-3 flex-row gap-0.5 rounded-lg border border-border bg-surface p-0.5"
            >
              {[
                { label: "Zoom in", icon: ZoomIn, run: () => zoom(1.25) },
                { label: "Zoom out", icon: ZoomOut, run: () => zoom(0.8) },
                { label: "Fit to view", icon: Maximize2, run: fit },
              ].map((tool) => (
                <Button
                  key={tool.label}
                  variant="ghost"
                  size="icon"
                  accessibilityLabel={tool.label}
                  onPress={tool.run}
                >
                  <Icon as={tool.icon} className="size-4 text-foreground" />
                </Button>
              ))}
            </View>
          </>
        ) : (
          <EmptyState icon={Link2} title="No saved connections you can access" />
        )}
      </View>
    </View>
  );
}

function ConnectionNode({
  connection,
  top,
  onOpen,
}: {
  connection: InteractionConnection;
  top: number;
  onOpen: (connection: InteractionConnection) => void;
}) {
  const { colors } = useTheme();
  const tone = colors[tones[toneOf(connection.entityType)]];
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${connection.title}, ${relationLabel(connection.relation, connection.direction)}`}
      onPress={() => onOpen(connection)}
      style={{ position: "absolute", left: indent, top, width: nodeWidth, height: nodeHeight }}
      className="flex-row items-center gap-3 rounded-lg border border-border bg-surface px-3"
    >
      <View className="size-8 items-center justify-center rounded-lg bg-muted">
        <Icon as={icons[connection.entityType] ?? Link2} className="size-4" color={tone} />
      </View>
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-sm">
          {connection.title}
        </Text>
        <Text numberOfLines={1} className="text-xs text-muted-foreground">
          {relationLabel(connection.relation, connection.direction)}
        </Text>
      </View>
      {connection.archived ? (
        <View className="rounded-md border border-border px-1.5">
          <Text className="text-[11px] text-muted-foreground">Archived</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function Legend() {
  const { colors } = useTheme();
  const line = (dashed: boolean) => (
    <Svg width={20} height={8}>
      <Path
        d="M 0 4 H 20"
        stroke={colors["muted-foreground"]}
        strokeWidth={1.5}
        strokeDasharray={dashed ? "4 4" : undefined}
      />
    </Svg>
  );
  return (
    <View className="flex-row items-center gap-4" importantForAccessibility="no-hide-descendants">
      <View className="flex-row items-center gap-1.5">
        {line(false)}
        <Text className="text-xs text-muted-foreground">Saved relationship</Text>
      </View>
      <View className="flex-row items-center gap-1.5">
        {line(true)}
        <Text className="text-xs text-muted-foreground">Record link</Text>
      </View>
    </View>
  );
}
