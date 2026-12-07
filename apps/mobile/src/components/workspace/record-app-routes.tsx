import { useState } from "react";

import { WorkspaceScreen } from "./screen";
import { InteractionsScreen } from "@/components/interactions/interactions-screen";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { CrmScreen, TasksScreen } from "@/features/records";
import { ListToolbar } from "@/features/records/ui/layout";
import { useWorkspace } from "@/features/workspace/context";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { Plus } from "lucide-react-native";

/** Tasks' start: the project list. A project pushes onto the Tasks stack. */
export function TasksRoute() {
  const { organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  return (
    <WorkspaceScreen>
      <TasksScreen organizationId={organizationId} onOpenRecord={navigation.openRecord} />
    </WorkspaceScreen>
  );
}

/** Contacts: people and companies. */
export function ContactsRoute() {
  const { organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  return (
    <WorkspaceScreen>
      <CrmScreen
        app="contacts"
        organizationId={organizationId}
        onOpenRecord={navigation.openRecord}
      />
    </WorkspaceScreen>
  );
}

/** CRM: deals, the pipeline, reports and CRM settings. */
export function CrmRoute() {
  const { organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  return (
    <WorkspaceScreen>
      <CrmScreen app="crm" organizationId={organizationId} onOpenRecord={navigation.openRecord} />
    </WorkspaceScreen>
  );
}

export function InteractionsRoute() {
  const workspace = useWorkspace();
  const navigation = useWorkspaceNavigation();
  const [logging, setLogging] = useState(false);
  return (
    <WorkspaceScreen testID="interactions-screen">
      <ListToolbar title="Interactions">
        <Button
          variant="ghost"
          size="icon"
          onPress={() => setLogging(true)}
          accessibilityLabel="Log interaction"
          testID="log-interaction"
        >
          <Icon as={Plus} className="size-5 text-foreground" />
        </Button>
      </ListToolbar>
      <InteractionsScreen
        scope={workspace}
        onOpenRecord={navigation.openRecord}
        logging={logging}
        onLogClose={() => setLogging(false)}
      />
    </WorkspaceScreen>
  );
}
