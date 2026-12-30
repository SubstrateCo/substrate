type ModuleContext = {
  getModuleInfo(id: string): { importedIds: readonly string[] } | null;
};

function staticImports(entries: readonly string[], context: ModuleContext) {
  const modules = new Set<string>();
  const visit = (id: string) => {
    if (modules.has(id)) return;
    modules.add(id);
    context.getModuleInfo(id)?.importedIds.forEach(visit);
  };
  entries.forEach((entry) => visit(entry.replaceAll("\\", "/")));
  return modules;
}

export function mainInitialChunks(main: string, auxiliary: readonly string[]) {
  let modules: Set<string> | undefined;
  return {
    buildStart: () => {
      modules = undefined;
    },
    name: (id: string, context: ModuleContext) => {
      if (!modules) {
        modules = staticImports([main], context);
        for (const shared of staticImports(auxiliary, context)) modules.delete(shared);
      }
      return modules.has(id) ? "main-initial" : undefined;
    },
  };
}
