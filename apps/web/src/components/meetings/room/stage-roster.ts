interface StageParticipant {
  id: string;
  local: boolean;
  speaking?: boolean;
}
export interface StageRoster {
  ids: string[];
  activity: Record<string, number>;
  speaking: string[];
}

export function stageLimit(width: number, sharing: boolean) {
  if (width > 0 && width < 600) return 2;
  return sharing ? 5 : 9;
}

/** Meet's activity-ranked stage, retaining the positions of participants who remain selected. */
export function updateStageRoster(
  previous: StageRoster,
  participants: StageParticipant[],
  limit: number,
  focusedId: string | null,
): StageRoster {
  // Only the order of speech starts matters. Simultaneous speakers share a rank.
  const rank = Math.max(0, ...Object.values(previous.activity)) + 1;
  const activity: Record<string, number> = {};
  const speaking = participants.flatMap((participant) =>
    participant.speaking ? [participant.id] : [],
  );
  for (const participant of participants)
    activity[participant.id] =
      participant.speaking && !previous.speaking.includes(participant.id)
        ? rank
        : (previous.activity[participant.id] ?? 0);
  const ranked = [...participants].sort((a, b) => {
    if (a.id === focusedId) return -1;
    if (b.id === focusedId) return 1;
    if (a.local !== b.local) return a.local ? -1 : 1;
    return activity[b.id]! - activity[a.id]!;
  });
  const selected = ranked.slice(0, limit).map((participant) => participant.id);
  return {
    ids: [
      ...previous.ids.filter((id) => selected.includes(id)),
      ...selected.filter((id) => !previous.ids.includes(id)),
    ],
    activity,
    speaking,
  };
}
