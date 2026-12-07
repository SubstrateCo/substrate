import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { Bot, Laptop, MessageCircle, Plus, type LucideIcon } from "lucide-react-native";

const steps: { icon: LucideIcon; title: string; description: string }[] = [
  {
    icon: Bot,
    title: "Name it and pick a model",
    description: "Say what it should help with. You can change everything later.",
  },
  {
    icon: Laptop,
    title: "Run it on your desktop",
    description: "It works through the Substrate desktop app, with the tools you already use.",
  },
  {
    icon: MessageCircle,
    title: "Send it a message",
    description: "Message it directly or add it to a conversation. Its questions show up here.",
  },
];

/** The Agents app before the owner has any agent. */
export function FirstAgent({ onCreate }: { onCreate: () => void }) {
  return (
    <View className="gap-8 p-6">
      <View className="items-start gap-5">
        <View className="size-11 items-center justify-center rounded-lg bg-muted">
          <Icon as={Bot} className="size-5 text-foreground" />
        </View>
        <View className="gap-1.5">
          <Text className="text-xl font-semibold" accessibilityRole="header">
            Create your first agent
          </Text>
          <Text className="text-sm text-muted-foreground">
            An agent works for you in Substrate. It answers your messages, helps in conversations
            you add it to, and runs routines on a schedule. Anything beyond a reply waits for your
            approval.
          </Text>
        </View>
        <Button onPress={onCreate}>
          <Icon as={Plus} className="size-4 text-primary-foreground" />
          <Text>New agent</Text>
        </Button>
      </View>
      <View accessibilityLabel="How agents work" className="gap-3">
        {steps.map((step, index) => (
          <View key={step.title} className="gap-2 rounded-xl border border-border bg-card p-4">
            <View className="flex-row items-center gap-2">
              <Icon as={step.icon} className="size-4 text-muted-foreground" />
              <Text className="text-xs font-medium text-muted-foreground">Step {index + 1}</Text>
            </View>
            <Text className="text-sm font-medium">{step.title}</Text>
            <Text className="text-sm text-muted-foreground">{step.description}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
