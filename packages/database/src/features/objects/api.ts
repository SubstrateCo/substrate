import type { FieldDeletion } from "@substrate/contracts/objects/fields";
import type { CreateTable } from "@substrate/contracts/tables/input";

import type { ObjectField, ObjectIdentity, ObjectReference } from "../../core/objects";

export interface DiscoveredField extends FieldDeletion {
  readonly id: string;
  readonly owner: string;
  readonly label: string;
  readonly description?: string;
  readonly type: string;
  readonly cardinality: ObjectField["cardinality"];
  readonly operations: ObjectField["operations"];
  readonly operators?: ObjectField["operators"];
  readonly protected: boolean;
  readonly reference?:
    | ObjectReference
    | {
        readonly target: { readonly type: "unavailable" };
        readonly inverse: string;
        readonly inverseName?: string;
      };
}

/** Schema capabilities are not record grants. Native repositories still authorize every operation. */
export interface DiscoveredObject extends Partial<
  Pick<CreateTable, "description" | "aliases" | "terms" | "rules" | "actions">
> {
  readonly identity: ObjectIdentity;
  readonly name: string;
  readonly revision: number;
  readonly extensionRevision: number;
  readonly primaryFieldId?: string;
  readonly fields: readonly DiscoveredField[];
}

export interface ObjectDiscoveryPage {
  readonly builtins: readonly DiscoveredObject[];
  readonly tables: readonly DiscoveredObject[];
  readonly afterTableId: string | null;
}
