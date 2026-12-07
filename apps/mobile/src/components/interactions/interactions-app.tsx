import { useState } from "react";

import { InteractionsScreen } from "./interactions-screen";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { WorkspaceScreen } from "@/components/workspace/screen";
import { useRecordScope } from "@/features/records/queries";
import { ListToolbar } from "@/features/records/ui/layout";
import { useWorkspace } from "@/features/workspace/context";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { Plus } from "lucide-react-native";

/** The Interactions app, with the web's "New interaction" in its header. */
export function InteractionsApp() {
  const { organizationId } = useWorkspace();
  const scope = useRecordScope(organizationId);
  const navigation = useWorkspaceNavigation();
  const [creating, setCreating] = useState(false);
  return (
    <WorkspaceScreen testID="interactions-screen">
      <ListToolbar title="Interactions">
        <Button size="sm" onPress={() => setCreating(true)} testID="log-interaction">
          <Icon as={Plus} className="size-4 text-primary-foreground" />
          <Text>New interaction</Text>
        </Button>
      </ListToolbar>
      <InteractionsScreen
        scope={scope}
        onOpenRecord={navigation.openRecord}
        logging={creating}
        onLogClose={() => setCreating(false)}
      />
    </WorkspaceScreen>
  );
}
