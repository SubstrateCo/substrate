import { layerModel } from "./layers/model.ts";
import { capabilityCitations } from "./rules/capability-citations.ts";
import { layerImports } from "./rules/layers/layer-imports.ts";
import { layerSyntax } from "./rules/layers/layer-syntax.ts";
import { machineTransitions } from "./rules/machine-transitions.ts";
import { ownedInserts } from "./rules/owned-inserts.ts";
import { noTrivialAssertions, schemaOnlyTest } from "./rules/test-assertions.ts";
import { loadArchitecture, repositoryRoot } from "./workspace.ts";

const { config, workspace } = loadArchitecture();
const model = layerModel(config, workspace);

export default {
  meta: { name: "architecture" },
  rules: {
    "layer-imports": layerImports(config, model),
    "layer-syntax": layerSyntax(config, model),
    "machine-transitions": machineTransitions,
    "owned-inserts": ownedInserts(repositoryRoot),
    "no-trivial-assertions": noTrivialAssertions,
    "schema-only-test": schemaOnlyTest,
    "capability-citations": capabilityCitations,
  },
};
