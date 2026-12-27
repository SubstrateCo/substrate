import { messageReferences, pageMessageContext } from "./use-message-references";
import type { MessagePageContext } from "@/api/context/links";
import { describe, expect, test } from "bun:test";

const row = (messageId: string): MessagePageContext => ({
  messageId,
  messaging: [],
  links: [
    {
      entityId: `task-${messageId}`,
      entityType: "task",
      title: "Launch plan",
      location: "project",
      locationTitle: "Launch",
      status: null,
      purpose: "mention",
      canRemove: false,
      statusName: null,
    },
  ],
  people: [{ id: "ada", name: "Ada" }],
  agents: [],
});

const page: Parameters<typeof pageMessageContext>[0] = {
  isPending: false,
  isPlaceholderData: false,
  error: null,
  refetch: () => {},
};

describe("message references", () => {
  test("a message reference opens the exact message in automatic navigation mode", () => {
    const data = row("source");
    data.messaging = [
      {
        id: "reply",
        kind: "message",
        conversationId: "dm",
        threadId: "root",
        title: "Exact reply",
        conversationName: null,
      },
    ];
    const references = messageReferences("org", () => true, {
      data,
      loading: false,
      error: null,
      onRetry: () => {},
    });
    expect(references[0]?.link).toMatchObject({
      to: "/messages",
      search: { workspaceId: "org", conversationId: "dm", messageId: "reply", messageView: "auto" },
    });
  });

  test("denied message context cannot supply cached private task references", () => {
    expect(
      messageReferences("org", () => true, {
        data: row("message"),
        loading: false,
        error: Object.assign(new Error("Denied"), { status: 403 }),
        onRetry: () => {},
      }),
    ).toEqual([]);
  });

  test("a failed refresh keeps the references of the cached context", () => {
    const references = messageReferences("org", () => true, {
      data: row("message"),
      loading: false,
      error: new Error("Couldn't refresh"),
      onRetry: () => {},
    });
    expect(references.map(({ id, label }) => [id, label])).toEqual([
      ["task-message", "Launch plan"],
      ["ada", "Ada"],
    ]);
  });

  test("records of disabled apps are left out", () => {
    const references = messageReferences("org", () => false, {
      data: row("message"),
      loading: false,
      error: null,
      onRetry: () => {},
    });
    expect(references.map(({ id }) => id)).toEqual(["ada"]);
  });
});

describe("one message's context from a page", () => {
  test("a placeholder page without the message is still loading", () => {
    const context = pageMessageContext(
      { ...page, data: new Map([["other root", row("other root")]]), isPlaceholderData: true },
      "root",
    );
    expect(context).toMatchObject({ data: undefined, loading: true });
  });

  test("a placeholder page with the message shows its context at once", () => {
    const context = pageMessageContext(
      { ...page, data: new Map([["root", row("root")]]), isPlaceholderData: true },
      "root",
    );
    expect(context).toMatchObject({ data: row("root"), loading: false });
  });

  test("a loaded page without the message is not loading", () => {
    const context = pageMessageContext(
      { ...page, data: new Map([["other", row("other")]]) },
      "root",
    );
    expect(context).toMatchObject({ data: undefined, loading: false });
  });
});
