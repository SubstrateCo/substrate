import { useState, type ReactNode } from "react";

import { TaskConfiguration, type ConfigurationSection } from "./task-configuration";
import { PageBody, PageTabBar } from "@/components/layout/page-layout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const sections = [
  { id: "general", name: "General" },
  { id: "types", name: "Task types" },
  { id: "workflows", name: "Workflows" },
  { id: "fields", name: "Custom fields" },
  { id: "layouts", name: "Layouts" },
] as const;

type Section = (typeof sections)[number]["id"];

export function ProjectSettings({
  organizationId,
  projectEntityId,
  children,
}: {
  organizationId: string;
  projectEntityId: string;
  children: ReactNode;
}) {
  const [section, setSection] = useState<Section>("general");
  const [configurationSection, setConfigurationSection] = useState<ConfigurationSection>("types");
  const [configurationOpened, setConfigurationOpened] = useState(false);
  const configuration = section !== "general";
  const changeSection = (next: string) => {
    const selected = sections.find((item) => item.id === next)?.id;
    if (!selected) return;
    setSection(selected);
    if (selected !== "general") {
      setConfigurationOpened(true);
      setConfigurationSection(selected);
    }
  };
  return (
    <Tabs
      value={section}
      onValueChange={changeSection}
      variant="line"
      grow={false}
      listLayout="scroll"
      layout="fill"
      contentLayout="column"
    >
      <PageTabBar>
        <TabsList aria-label="Project settings">
          {sections.map(({ id, name }) => (
            <TabsTrigger key={id} value={id}>
              {name}
            </TabsTrigger>
          ))}
        </TabsList>
      </PageTabBar>
      <TabsContent value="general" forceMount hidden={section !== "general"}>
        <PageBody width="reading">{children}</PageBody>
      </TabsContent>
      <TabsContent value={configurationSection} forceMount hidden={!configuration}>
        {configurationOpened && (
          <TaskConfiguration
            organizationId={organizationId}
            projectEntityId={projectEntityId}
            section={configurationSection}
          />
        )}
      </TabsContent>
    </Tabs>
  );
}
