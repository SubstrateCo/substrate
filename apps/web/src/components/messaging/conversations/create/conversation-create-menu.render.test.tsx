import { appProviders } from "@/components/test-support";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { DirectMessageCreateMenu } = await import("./conversation-create-menu");
const Providers = await appProviders();
afterEach(cleanup);

test("choosing a target menu entry closes the parent's loading scope and can reopen", async () => {
  const changes: boolean[] = [];
  const choices: string[] = [];
  const focusOnCreate: (Element | null)[] = [];
  const view = render(
    <Providers>
      <DirectMessageCreateMenu
        loading={false}
        people={[]}
        agents={[]}
        onOpenChange={(open) => changes.push(open)}
        onCreate={(kind) => {
          focusOnCreate.push(document.activeElement);
          choices.push(kind);
        }}
        onMessagePerson={() => {}}
        onMessageAgent={() => {}}
      />
    </Providers>,
  );
  const trigger = view.getByRole("button", { name: "New message" });
  fireEvent.click(trigger);
  fireEvent.click(await view.findByText("New direct message"));
  await waitFor(() => expect(choices).toEqual(["dm"]));
  expect(changes).toEqual([true, false]);

  fireEvent.click(trigger);
  fireEvent.click(await view.findByText("New group message"));
  await waitFor(() => expect(choices).toEqual(["dm", "group"]));
  expect(changes).toEqual([true, false, true, false]);
  expect(focusOnCreate[0]).toBe(trigger);
  expect(focusOnCreate[1]).toBe(trigger);
});
