import type { OnOpenRecord } from "./types";
import { useReadRecordNotifications } from "./use-read-record";
import { ContactDetailView } from "@/components/contacts/contact-detail";
import { CompanyDetailView } from "@/components/crm/companies/company-detail";
import { DealDetailView } from "@/components/crm/deals/deal-detail";
import { InteractionDetailView } from "@/components/interactions/interaction-detail";
import { ProjectDetailView } from "@/components/tasks/projects/project-detail";
import { TaskDetailView } from "@/components/tasks/task-detail";
import type { ScreenRecordTarget } from "@/lib/navigation";

export type RecordDetailProps = {
  organizationId: string;
  target: ScreenRecordTarget;
  onOpenRecord: OnOpenRecord;
  onClose: () => void;
  onOpenConversation?: (conversationId: string, messageId?: string) => void;
};

export function RecordDetail({
  organizationId,
  target,
  onOpenRecord,
  onClose,
  onOpenConversation,
}: RecordDetailProps) {
  // Opening any record reads its notifications, as the web record sheets do.
  useReadRecordNotifications(organizationId, target.id);
  const common = { organizationId, onOpenRecord, onClose, onOpenConversation };
  switch (target.kind) {
    case "project":
      return <ProjectDetailView key={target.id} {...common} projectId={target.id} />;
    case "task":
      return (
        <TaskDetailView
          key={target.id}
          {...common}
          taskId={target.id}
          projectId={target.projectId}
        />
      );
    case "contact":
      return <ContactDetailView key={target.id} {...common} contactId={target.id} />;
    case "interaction":
      return <InteractionDetailView key={target.id} {...common} interactionId={target.id} />;
    case "company":
      return <CompanyDetailView key={target.id} {...common} companyId={target.id} />;
    case "deal":
      return <DealDetailView key={target.id} {...common} dealId={target.id} />;
  }
}
