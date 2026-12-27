import "@/components/test-support";
import { afterEach, expect, mock, test } from "bun:test";

const { SignInDialog } = await import("./sign-in-dialog");
const { act, cleanup, fireEvent, render, waitFor } = await import("@testing-library/react");

afterEach(cleanup);

test.each([
  ["unchanged", ""],
  ["new", "next reply"],
  ["retyped", "first reply"],
  ["failed", "first reply"],
])("sign-in send clears only the submitted reply (%s)", async (change, expected) => {
  const response = Promise.withResolvers<void>();
  const send = mock(() => response.promise);
  const view = render(
    <SignInDialog
      label="Agent"
      state={{ type: "terminal", status: "running", output: "" }}
      error={null}
      sending={false}
      onSend={send}
      onCancel={() => {}}
      onRetry={() => {}}
      onClose={() => {}}
    />,
  );
  const input = view.getByRole("textbox", { name: "Code or reply" });
  fireEvent.change(input, { target: { value: "first reply" } });
  fireEvent.click(view.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(send).toHaveBeenCalledWith("first reply"));
  if (change === "new" || change === "retyped")
    fireEvent.change(input, { target: { value: "next reply" } });
  if (change === "retyped") fireEvent.change(input, { target: { value: "first reply" } });
  await act(async () => {
    if (change === "failed") response.reject(new Error("offline"));
    else response.resolve();
  });
  expect(input).toHaveProperty("value", expected);
});
