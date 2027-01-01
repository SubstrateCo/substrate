import { appProviders } from "@/components/test-support";
import { afterEach, expect, mock, test } from "bun:test";

const { render, waitFor, fireEvent } = await import("@testing-library/react");
const activate = mock(async (_organizationId: string, _destination?: string | null) => false);
await mock.module("@/lib/auth/organization", () => ({
  activateOrganization: activate,
  setActiveOrganization: async () => {},
}));
const { organizationsQueryOptions } = await import("@/queries/organizations/options");
const { MeetingOrganizationContext } = await import("@/lib/meetings/meeting-organization-context");
const { WorkspaceLinkBoundary } = await import("./workspace-link-boundary");

afterEach(() => activate.mockReset());

async function setup(member = true, meetingOrganizationId?: string) {
  const { Providers, client } = await appProviders();
  client.setQueryDefaults(organizationsQueryOptions().queryKey, { staleTime: Infinity });
  client.setQueryData(
    organizationsQueryOptions().queryKey,
    member
      ? [{ id: "target", name: "Other workspace", slug: "other", createdAt: new Date(0) }]
      : [],
  );
  const view = render(
    <Providers>
      <MeetingOrganizationContext value={meetingOrganizationId}>
        <WorkspaceLinkBoundary organizationId="source" workspaceId="target">
          <div>Private workspace content</div>
        </WorkspaceLinkBoundary>
      </MeetingOrganizationContext>
    </Providers>,
  );
  return { view, client };
}

test("returning to a member workspace activates it without replacing the destination", async () => {
  activate.mockResolvedValue(false);
  const { view, client } = await setup();
  try {
    await waitFor(() => expect(activate).toHaveBeenCalledWith("target", null));
    expect(view.queryByText("Private workspace content")).toBeNull();
    await waitFor(() =>
      expect(
        view.getByRole("button", { name: "Switch workspace to open link" }).hasAttribute("disabled"),
      ).toBe(false),
    );
    expect(activate).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("failed automatic activation stops and offers a manual retry", async () => {
  activate.mockRejectedValueOnce(new Error("Workspace unavailable"));
  const { view, client } = await setup();
  try {
    await waitFor(() =>
      expect(view.getByRole("alert").textContent).toBe(
        "This workspace is unavailable or you are not a member.",
      ),
    );
    expect(activate).toHaveBeenCalledTimes(1);
    expect(view.queryByText("Private workspace content")).toBeNull();
    activate.mockResolvedValue(false);
    fireEvent.click(view.getByRole("button", { name: "Switch workspace to open link" }));
    await waitFor(() => expect(activate).toHaveBeenCalledTimes(2));
  } finally {
    view.unmount();
    client.clear();
  }
});

test("unknown membership and an open meeting do not switch automatically", async () => {
  for (const [member, meeting] of [[false, undefined], [true, "source"]] as const) {
    const { view, client } = await setup(member, meeting);
    try {
      await waitFor(() =>
        expect(view.getByRole("button", { name: "Switch workspace to open link" })).toBeTruthy(),
      );
      expect(activate).not.toHaveBeenCalled();
      expect(view.queryByText("Private workspace content")).toBeNull();
    } finally {
      view.unmount();
      client.clear();
    }
  }
});
