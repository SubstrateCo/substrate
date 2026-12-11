import { ManagedConversations } from "./managed-conversations";
import { ManagedResources } from "./managed-resources";
import { PageHeader } from "@/components/layout/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function ResourcesSettings({ organizationId }: { organizationId: string }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <PageHeader
        title="Resources"
        description="Clean up workspace resources without joining them or gaining access to private content."
      />
      <Tabs defaultValue="resources" className="min-h-0 flex-1">
        <div className="mb-2 shrink-0 border-b">
          <TabsList variant="line" aria-label="Resource management">
            <TabsTrigger value="resources">Workspace resources</TabsTrigger>
            <TabsTrigger value="conversations">Conversations</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="resources" className="flex min-h-0 flex-col">
          <ManagedResources organizationId={organizationId} />
        </TabsContent>
        <TabsContent value="conversations" className="flex min-h-0 flex-col">
          <ManagedConversations organizationId={organizationId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
