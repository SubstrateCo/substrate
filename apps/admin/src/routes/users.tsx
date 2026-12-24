import { createFileRoute } from "@tanstack/react-router";

import { UserDirectory } from "@/components/users/user-directory";

export const Route = createFileRoute("/users")({ component: UserDirectory });
