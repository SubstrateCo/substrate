import { fileTools } from "./files.ts";
import { toolCallPolicy } from "./registry.ts";
import { expect, test } from "bun:test";

test("direct attachment removal does not teach an approval display", () => {
  const tool = fileTools.remove_message_attachments;
  expect(toolCallPolicy("remove_message_attachments", "agent")).toBe("allow");
  expect(tool.input.shape.attachments.element.shape.filename.description).not.toMatch(/approval/i);
  const attachment = {
    messageId: crypto.randomUUID(),
    attachmentId: crypto.randomUUID(),
    filename: "draft.mp4",
  };
  expect(
    tool.input.safeParse({
      requestId: crypto.randomUUID(),
      attachments: [attachment, attachment],
    }).success,
  ).toBe(false);
});
