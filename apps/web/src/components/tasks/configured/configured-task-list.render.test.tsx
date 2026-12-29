import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { useMutation } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { taskDisplayFields } from "../task-fields";
import type { ProjectDetail, Task } from "../types";
import { appProviders } from "@/components/test-support";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => () => {},
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
let result = Promise.withResolvers<void>();
const write = mock((_input: { taskEntityId: string }) => result.promise);
await mock.module("@/queries/tasks/mutations", () => ({
  useTaskUpdate: () => useMutation({ mutationFn: write }),
}));
const { ConfiguredTaskList } = await import("./configured-task-list");

async function renderList(titles: string[], prepare?: (detail: ProjectDetail) => void) {
  const projectId = "00000000-0000-4000-8000-000000000010";
  const configuration = standardTaskConfiguration(projectId);
  configuration.revision = configuration.catalogRevision = 1;
  const lifecycle = configuration.catalog.lifecycles[0]!;
  const variant = configuration.catalog.variants[0]!;
  const tasks: Task[] = titles.map((title) => ({
    entityId: title,
    projectEntityId: projectId,
    parentTaskEntityId: null,
    title,
    status: "not_started",
    priority: "none",
    assigneeActorEntityId: null,
    dueDate: null,
    variants: {
      catalog: configuration.catalog,
      revision: 1,
      selection: {
        variantId: variant.id,
        stateId: lifecycle.initialStateId,
        revision: 1,
        version: 1,
      },
      availableStateIds: lifecycle.states.map((state) => state.id),
    },
  }));
  const detail: ProjectDetail = {
    project: { entityId: projectId, name: "Project", description: "", taskLabels: [] },
    level: "edit",
    members: [],
    actors: [],
    tasks,
    archivedParents: [],
    archivedCount: 0,
    links: [],
  };
  prepare?.(detail);
  const Providers = await appProviders({ scope: { userId: "user", organizationId: "org" } });
  const view = render(
    <Providers>
      <ConfiguredTaskList
        display={taskDisplayFields(() => true)}
        detail={detail}
        configuration={configuration}
        canEdit
        selectedId={null}
        onSelect={() => {}}
      />
    </Providers>,
  );
  return { view, Providers };
}

test.each([12, 36])(
  "configured rows resolve parents and actors with linear reads (%i)",
  async (size) => {
    let reads = 0;
    function counted<T>(rows: T[]) {
      rows.forEach((row, index) => {
        Object.defineProperty(rows, index, {
          get() {
            reads++;
            return row;
          },
        });
      });
      return rows;
    }
    const titles = Array.from({ length: size }, (_, i) => `Task ${i}`);
    const parent = titles[size - 1]!;
    const { view, Providers } = await renderList(titles, (detail) => {
      for (const task of detail.tasks.slice(0, -1)) {
        task.parentTaskEntityId = parent;
        task.assigneeActorEntityId = "actor-" + parent;
      }
      detail.tasks = counted(detail.tasks);
      detail.actors = counted(
        titles.map((title) => ({
          entityId: "actor-" + title,
          name: `Owner of ${title}`,
          type: "human" as const,
          avatar: null,
          assignable: true,
          email: null,
        })),
      );
    });
    try {
      expect(view.getAllByText(parent)).toHaveLength(size);
      expect(view.getAllByLabelText(`Assigned to Owner of ${parent}`)).toHaveLength(size - 1);
      expect(reads).toBeLessThanOrEqual(8 * size);
    } finally {
      view.unmount();
      Providers.client.clear();
    }
  },
);

test.each(["list", "board"])(
  "pending configured task updates disable every unavailable status control (%s)",
  async (mode) => {
    write.mockClear();
    result = Promise.withResolvers<void>();
    const { view, Providers } = await renderList(["A", "B"]);
    try {
      if (mode === "board") fireEvent.click(view.getByRole("radio", { name: "Board" }));
      fireEvent.click(view.getByRole("button", { name: "Complete A" }));
      await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(view.getByRole("button", { name: "Complete B" }).hasAttribute("disabled")).toBe(
          true,
        ),
      );
      expect(
        view.getByRole("button", { name: /^Change status of B:/ }).hasAttribute("disabled"),
      ).toBe(true);
      await act(async () => fireEvent.click(view.getByRole("button", { name: "Complete B" })));
      expect(write).toHaveBeenCalledTimes(1);
      await act(async () => result.resolve());
      await waitFor(() =>
        expect(view.getByRole("button", { name: "Complete B" }).hasAttribute("disabled")).toBe(
          false,
        ),
      );
      fireEvent.click(view.getByRole("button", { name: "Complete B" }));
      await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    } finally {
      view.unmount();
      Providers.client.clear();
    }
  },
);
