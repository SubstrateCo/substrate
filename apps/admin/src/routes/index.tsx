import { createFileRoute } from "@tanstack/react-router";

import { OrganizationLookup } from "@/components/organizations/organization-lookup";

export const Route = createFileRoute("/")({ component: OrganizationLookup });
