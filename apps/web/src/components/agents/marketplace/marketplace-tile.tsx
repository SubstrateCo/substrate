import {
  marketplaceSkill,
  type MarketplaceTemplate,
} from "@substrate/contracts/agents/marketplace";

import { Link } from "@tanstack/react-router";

import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pressable } from "@/components/ui/pressable";
import { ArrowRight, Repeat } from "lucide-react";

export function MarketplaceTile({
  template,
  onSelect,
}: {
  template: MarketplaceTemplate;
  onSelect: () => void;
}) {
  return (
    <div className="relative grid">
      <Card size="sm">
        <div className="flex flex-1 flex-col gap-4">
          <CardHeader>
            <div className="mb-2 flex items-center gap-3">
              <AgentAvatarView avatar={template.avatar} size="xl" animated={false} />
              <div className="min-w-0 flex-1">
                <CardTitle>
                  <Pressable asChild focus="stretched">
                    <Link
                      from="/agents"
                      to="/agents"
                      search={(previous) => ({ ...previous, templateId: template.id })}
                      resetScroll={false}
                      aria-label={`View ${template.name}`}
                      data-marketplace-template={template.id}
                      onClick={onSelect}
                    >
                      <span className="block text-left">{template.name}</span>
                    </Link>
                  </Pressable>
                </CardTitle>
                <p className="text-xs text-muted-foreground">{template.publisher}</p>
              </div>
            </div>
            <CardDescription>{template.summary}</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {template.skills
                .map((reference) => marketplaceSkill(reference).name.replaceAll("-", " "))
                .join(" · ")}
            </p>
          </CardContent>
          <div className="md:mt-auto">
            <CardContent>
              <div className="flex flex-col gap-4">
                <div className="hidden border-t pt-4 md:block">
                  <p className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                    <Repeat aria-hidden className="size-3.5" />
                    {template.routines.length} routine drafts · Off until you review
                  </p>
                  <p className="text-sm">
                    {template.routines.map((routine) => routine.name).join(" · ")}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    {template.requirements.length
                      ? template.requirements
                          .map(
                            (requirement) =>
                              `${requirement.name}${requirement.optional ? " (optional)" : " (required)"}`,
                          )
                          .join(" · ")
                      : "No extra connections needed"}
                  </span>
                  <ArrowRight aria-hidden className="size-4 shrink-0" />
                </div>
              </div>
            </CardContent>
          </div>
        </div>
      </Card>
    </div>
  );
}
