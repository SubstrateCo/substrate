import { IconAction } from "@/components/feedback/icon-action";
import { PageSheetHeader } from "@/components/layout/page-sheet";
import { agentSettingsPageLabels, type AgentSettingsPage } from "@/lib/agent-work/agent-sections";
import { ArrowLeft } from "lucide-react";

export function AgentSettingsSheetHeader({
  page,
  onBack,
}: {
  page: AgentSettingsPage;
  onBack: () => void;
}) {
  if (page === "overview") return <PageSheetHeader title={agentSettingsPageLabels.overview} />;
  return (
    <PageSheetHeader
      title={
        <span className="flex min-w-0 items-center gap-1">
          <IconAction label="Back to settings" type="button" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
          </IconAction>
          <span className="truncate">{agentSettingsPageLabels[page]}</span>
        </span>
      }
    />
  );
}
