import { conversation, test, visit } from "../../test-support/fixtures";
import { expect } from "@playwright/test";

test("a keyboard image paste without a clipboard event attaches the image and keeps the draft", async ({
  actors,
  client,
}) => {
  const channel = await conversation(actors.sender);
  const sender = await client(actors.sender);
  await visit(sender, channel.id);
  const zone = sender.page.getByRole("region", { name: "Message attachments", exact: true });
  const editor = zone.getByRole("textbox");
  await editor.fill("Keep this draft");
  const prevented = await editor.evaluate((element) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const bytes = Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]!), (char) =>
      char.charCodeAt(0),
    );
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], "image.png", { type: "image/png" }));
    return !element.dispatchEvent(
      new InputEvent("beforeinput", {
        inputType: "insertFromPaste",
        dataTransfer: transfer,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  expect(prevented).toBe(true);
  await expect(zone.getByText("Ready to attach", { exact: true })).toHaveCount(1);
  await expect(editor).toHaveText("Keep this draft");
  await editor.press("Enter");
  await expect(
    sender.page.getByRole("button", { name: /^Preview Pasted image .+\.png$/ }),
  ).toBeVisible();
});
