import { useNewAgentWizard } from "@/components/agents/create/new-agent-wizard";
import { PageBody } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { Bot } from "lucide-react";

/**
 * The page a new member sees in a workspace where they have no agent yet. It walks them through
 * their first agent and has no way out: the workspace opens once the agent exists.
 */
export function FirstAgentOnboarding({
  onCreated,
}: {
  onCreated: (id: string) => void | Promise<void>;
}) {
  const wizard = useNewAgentWizard(onCreated);
  return (
    <PageBody width="reading">
      <form {...wizard.formProps} className="mx-auto grid w-full max-w-2xl gap-6">
        <div className="grid justify-items-start gap-5">
          <span className="grid size-11 place-items-center rounded-lg bg-muted text-foreground">
            <Bot aria-hidden="true" className="size-5" />
          </span>
          <PageHeader
            bordered={false}
            title="Set up your first agent"
            description="An agent works for you in Substrate. It answers your messages, helps in conversations you add it to, and runs routines on a schedule. Anything beyond a reply waits for your approval."
          />
        </div>
        {wizard.stepList}
        <p className="text-sm text-muted-foreground">{wizard.description}</p>
        <div className="grid min-w-0 gap-4">{wizard.fields}</div>
        <div className="flex items-center justify-between gap-2">
          <div>{wizard.back}</div>
          {wizard.submit}
        </div>
      </form>
    </PageBody>
  );
}
