import {
  agentSettingsPageDescriptions,
  agentSettingsPageLabels,
  agentSettingsPages,
  type AgentSettingsPage,
} from "@substrate/contracts/agent-work/presentation/agent-sections";

import { ScrollView } from "react-native";

import { SettingsRow, SettingsSection } from "@/components/ui/settings-list";
import {
  BellRing,
  Blocks,
  Brain,
  CalendarClock,
  Palette,
  Power,
  SlidersHorizontal,
  Sparkles,
  type LucideIcon,
} from "lucide-react-native";

export const settingsPageIcons: Record<AgentSettingsPage, LucideIcon> = {
  overview: SlidersHorizontal,
  appearance: Palette,
  running: Power,
  routines: CalendarClock,
  subscriptions: BellRing,
  memory: Brain,
  skills: Sparkles,
  mcps: Blocks,
};

/** The agent's settings sections; each opens its own screen. */
export function AgentSettingsMenu({ onOpen }: { onOpen: (page: AgentSettingsPage) => void }) {
  return (
    <ScrollView contentContainerClassName="p-4 pb-12">
      <SettingsSection>
        {agentSettingsPages.map((page) => (
          <SettingsRow
            key={page}
            icon={settingsPageIcons[page]}
            label={agentSettingsPageLabels[page]}
            description={agentSettingsPageDescriptions[page]}
            onPress={() => onOpen(page)}
          />
        ))}
      </SettingsSection>
    </ScrollView>
  );
}
