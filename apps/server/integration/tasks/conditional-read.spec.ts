import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";
import { workspaceCacheHeader } from "@substrate/contracts/workspace-cache";

import { rejected, result, tasks } from "../test-support/api";
import { provisionVerifiedAccount } from "../test-support/auth";
import { testClientHeaders } from "../test-support/client-ip";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { Mailpit } from "../test-support/mailpit";
import { provisionWorkspaceSession } from "../test-support/organizations";
import { expect } from "@playwright/test";
import { createHash } from "node:crypto";

test("task validators follow committed edits and never bypass revoked project access", async ({
  playwright,
  apiURL,
}) => {
  // This workflow needs independent accounts whose project grants it can revoke.
  const contexts = await Promise.all(
    ["owner", "member"].map(() =>
      playwright.request.newContext({
        baseURL: apiURL,
        extraHTTPHeaders: { ...testClientHeaders(), [apiProtocolHeader]: String(apiProtocol) },
      }),
    ),
  );
  try {
    const ownerRequest = contexts[0]!;
    const memberRequest = contexts[1]!;
    const suffix = crypto.randomUUID();
    const ownerAccount = {
      name: "Conditional owner",
      email: `conditional-owner-${suffix}@example.test`,
      password: `Integration-${suffix}!`,
    };
    const memberAccount = {
      name: "Conditional reader",
      email: `conditional-reader-${suffix}@example.test`,
      password: `Integration-${suffix}!`,
    };
    await provisionVerifiedAccount(
      { request: ownerRequest },
      new Mailpit(ownerRequest),
      ownerAccount,
    );
    await provisionVerifiedAccount(
      { request: memberRequest },
      new Mailpit(memberRequest),
      memberAccount,
    );
    const organization = await provisionWorkspaceSession(
      ownerRequest,
      "Conditional workspace",
      `conditional-${suffix}`,
    );
    const invited = await ownerRequest.post("/api/auth/organization/invite-member", {
      headers: { origin: appOrigin },
      data: { organizationId: organization.id, email: memberAccount.email, role: "member" },
    });
    expect(invited.ok()).toBe(true);
    const invitation: { id: string } = await invited.json();
    const accepted = await memberRequest.post("/api/auth/organization/accept-invitation", {
      headers: { origin: appOrigin },
      data: { invitationId: invitation.id },
    });
    expect(accepted.ok()).toBe(true);
    const activated = await memberRequest.post("/api/auth/organization/set-active", {
      headers: { origin: appOrigin },
      data: { organizationId: organization.id },
    });
    expect(activated.ok()).toBe(true);
    const owner = { request: ownerRequest, organizationId: organization.id };
    const member = { request: memberRequest, organizationId: organization.id, ...memberAccount };
    const projectEntityId = await tasks.create(owner, {
      action: "createProject",
      name: "Conditional private project",
    });
    const taskEntityId = await tasks.create(owner, {
      action: "createTask",
      projectEntityId,
      title: "Conditional private task",
      description: "Private café 🐈",
    });
    const project = await result<{ actors: { entityId: string; name: string }[] }>(
      await tasks.project(owner, projectEntityId),
    );
    const memberActor = project.actors.find((actor) => actor.name === member.name);
    expect(memberActor).toBeDefined();
    const actorEntityId = memberActor!.entityId;
    await result(
      await tasks.write(owner, { action: "share", projectEntityId, actorEntityId, level: "view" }),
    );
    const params = { organizationId: member.organizationId, taskEntityId };
    await tasks.create(owner, { action: "createTask", projectEntityId, title: "Unrelated task" });
    const inspect = (etag?: string) =>
      member.request.get("/api/v1/tasks/task-inspector", {
        params: { ...params, projectEntityId },
        headers: { [workspaceCacheHeader]: "1", "If-None-Match": etag ?? "" },
      });
    const opened = await inspect();
    const inspector = await result<{ tasks: { entityId: string }[] }>(opened);
    expect(inspector.tasks.map((task) => task.entityId)).toEqual([taskEntityId]);
    const inspectorTag = opened.headers().etag;
    expect((await inspect(inspectorTag)).status()).toBe(304);
    const read = (etag?: string) => {
      const headers = {
        [workspaceCacheHeader]: "1",
        "Accept-Encoding": "identity",
      };
      return member.request.get("/api/v1/tasks/task", {
        params,
        headers: etag ? { ...headers, "If-None-Match": etag } : headers,
      });
    };
    const first = await read();
    expect(first.status()).toBe(200);
    const body = await first.body();
    const originalTag = `"${createHash("sha256").update(body).digest("hex")}"`;
    expect(first.headers().etag).toBe(originalTag);
    expect(first.headers()["cache-control"]).toBe("private, no-store");
    expect(JSON.parse(body.toString())).toEqual({
      success: true,
      data: { description: "Private café 🐈" },
    });
    const unchanged = await read(originalTag);
    expect(unchanged.status()).toBe(304);
    expect((await unchanged.body()).byteLength).toBe(0);
    expect(unchanged.headers().etag).toBe(originalTag);

    const description = "Committed edit";
    await result(
      await tasks.write(owner, {
        action: "updateTask",
        projectEntityId,
        taskEntityId,
        description,
      }),
    );
    const edited = await read(originalTag);
    expect(edited.status()).toBe(200);
    expect(await result(edited)).toEqual({ description });
    const editedTag = edited.headers().etag;
    expect(editedTag).toBe(
      `"${createHash("sha256")
        .update(await edited.body())
        .digest("hex")}"`,
    );
    expect(editedTag).not.toBe(originalTag);
    const stableEdit = await read(editedTag);
    expect(stableEdit.status()).toBe(304);
    expect((await stableEdit.body()).byteLength).toBe(0);

    await result(await tasks.write(owner, { action: "revoke", projectEntityId, actorEntityId }));
    const revoked = await read(editedTag);
    expect(revoked.status()).toBe(404);
    expect(revoked.headers().etag).toBeUndefined();
    await rejected(revoked, ["Committed edit", "Private café"]);
    const denied = await inspect(inspectorTag);
    expect(denied.status()).toBe(404);
    expect(denied.headers().etag).toBeUndefined();
    await rejected(denied, ["Conditional private task", "Conditional private project"]);
    const stillAuthorized = await owner.request.get("/api/v1/tasks/task", { params });
    expect(await result(stillAuthorized)).toEqual({ description });
  } finally {
    await Promise.all(contexts.map((context) => context.dispose()));
  }
});
