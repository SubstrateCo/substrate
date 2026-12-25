import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/_frame/settings/organization/_reading")({
  component: Outlet,
});
