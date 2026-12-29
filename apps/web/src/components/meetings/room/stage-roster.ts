interface StageParticipant {
  id: string;
  local: boolean;
  speaking?: boolean;
}
export interface StageRoster {
  ids: string[];
  selectedIds: ReadonlySet<string>;
  activity: Record<string, number>;
  speaking: string[];
}

export function stageLimit(width: number, sharing: boolean) {
  if (width > 0 && width < 600) return 2;
  return sharing ? 5 : 9;
}

/** Activity-ranked stage that retains the positions of participants who remain selected. */
export function updateStageRoster(
  previous: StageRoster,
  participants: StageParticipant[],
  limit: number,
  focusedId: string | null,
): StageRoster {
  const rank = Math.max(0, ...Object.values(previous.activity)) + 1;
  const activity: Record<string, number> = {};
  const speaking: string[] = [];
  for (const p of participants) {
    if (p.speaking) speaking.push(p.id);
    activity[p.id] =
      p.speaking && !previous.speaking.includes(p.id) ? rank : (previous.activity[p.id] ?? 0);
  }
  const selected = [...participants]
    .sort((a, b) => {
      if (a.id === focusedId) return -1;
      if (b.id === focusedId) return 1;
      if (a.local !== b.local) return a.local ? -1 : 1;
      return activity[b.id]! - activity[a.id]!;
    })
    .slice(0, limit)
    .map((p) => p.id);
  const selectedIds = new Set(selected);
  const ids = previous.ids.filter((id) => selectedIds.has(id));
  for (const id of selected) {
    if (!previous.selectedIds.has(id)) ids.push(id);
  }
  return { ids, selectedIds, activity, speaking };
}
