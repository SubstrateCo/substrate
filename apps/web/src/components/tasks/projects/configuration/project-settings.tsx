import { useState, type ReactNode } from "react";

import { TaskConfiguration, type ConfigurationSection } from "./task-configuration";
import { OptionSelect } from "@/components/forms/option-select";
import { SettingsLayout, SettingsPanel } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";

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
    <SettingsLayout
      navigation={
        <nav aria-label="Project settings">
          <div className="@3xl/settings:hidden">
            <OptionSelect
              value={section}
              onChange={changeSection}
              options={sections.map(({ id, name }) => ({ value: id, label: name }))}
              trigger={{ "aria-label": "Project settings section", width: "fill" }}
            />
          </div>
          <div className="hidden gap-1 @3xl/settings:grid">
            {sections.map(({ id, name }) => (
              <Button
                key={id}
                variant="sidebar"
                size="wrap"
                aria-current={section === id ? "page" : undefined}
                onClick={() => changeSection(id)}
              >
                <span className="min-w-0 flex-1 text-left">{name}</span>
              </Button>
            ))}
          </div>
        </nav>
      }
    >
      <div
        hidden={section !== "general"}
        className={configuration ? "hidden" : "flex min-h-0 flex-1 flex-col"}
      >
        <SettingsPanel title="General">{children}</SettingsPanel>
      </div>
      <div
        hidden={!configuration}
        className={configuration ? "flex min-h-0 flex-1 flex-col" : "hidden"}
      >
        {configurationOpened && (
          <TaskConfiguration
            organizationId={organizationId}
            projectEntityId={projectEntityId}
            section={configurationSection}
          />
        )}
      </div>
    </SettingsLayout>
  );
}
