import { createOrganizationFormSchema } from "@substrate/contracts/organizations/forms";
import { workspaceSlug } from "@substrate/contracts/organizations/workspace-slug";

import { useState } from "react";
import { View } from "react-native";

import { AuthField } from "@/components/auth/auth-field";
import { SubmitButton } from "@/components/auth/submit-button";
import { FormMessage } from "@/components/layout/form-message";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import {
  useActivateWorkspace,
  useCreateWorkspace,
} from "@/features/organizations/use-workspace-selection";

/**
 * Create a workspace, as the web `CreateOrganizationForm`. The slug follows the name until the
 * person edits it. A workspace that was created but did not open offers "Continue setup", so a
 * second try does not create another one.
 */
export function CreateWorkspaceForm({ onOpened }: { onOpened: () => void }) {
  const create = useCreateWorkspace();
  const activate = useActivateWorkspace();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [editingSlug, setEditingSlug] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; slug?: string }>();
  const created = create.data;
  const open = (id: string) => activate.mutate(id, { onSuccess: onOpened });
  if (created)
    return (
      <View className="gap-4">
        <Text className="text-sm">{created.name} was created. Continue to open it.</Text>
        <FormMessage
          error={activate.error}
          errorDescription="Your workspace was created, but we couldn’t open it. Try again without creating another one."
        />
        <SubmitButton
          label="Continue setup"
          pending={activate.isPending}
          onPress={() => open(created.id)}
        />
      </View>
    );
  const validate = (values: { name: string; slug: string }) => {
    const result = createOrganizationFormSchema.safeParse(values);
    if (result.success) return undefined;
    const first = (field: "name" | "slug") =>
      result.error.issues.find((issue) => issue.path[0] === field)?.message;
    return { name: first("name"), slug: first("slug") };
  };
  const submit = () => {
    if (create.isPending) return;
    const invalid = validate({ name, slug });
    setErrors(invalid);
    if (invalid) {
      if (invalid.slug && !invalid.name) setEditingSlug(true);
      return;
    }
    create.mutate(createOrganizationFormSchema.parse({ name, slug }), {
      onSuccess: (workspace) => open(workspace.id),
    });
  };
  const showSlugField = editingSlug || (name.trim().length > 0 && !slug);
  return (
    <View className="gap-4">
      <AuthField
        label="Workspace name"
        placeholder="For example: Northwind Labs"
        value={name}
        onChangeText={(value) => {
          setName(value);
          const nextSlug = slugTouched ? slug : workspaceSlug(value);
          if (!slugTouched) setSlug(nextSlug);
          if (errors) setErrors(validate({ name: value, slug: nextSlug }));
        }}
        error={errors?.name}
        autoComplete="organization"
        autoCapitalize="words"
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      {showSlugField ? (
        <AuthField
          label="Workspace slug"
          description="Filled in from the name. Use lowercase letters, numbers, and hyphens."
          placeholder="For example: northwind-labs"
          value={slug}
          onChangeText={(value) => {
            setSlug(value);
            setSlugTouched(true);
            if (errors) setErrors(validate({ name, slug: value }));
          }}
          error={errors?.slug}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={submit}
        />
      ) : null}
      {!showSlugField && slug ? (
        <View className="flex-row flex-wrap items-center gap-2">
          <Text className="shrink text-sm text-muted-foreground">Workspace slug: {slug}</Text>
          <Button
            variant="link"
            size="sm"
            className="min-h-9 px-1"
            accessibilityLabel="Edit workspace slug"
            onPress={() => setEditingSlug(true)}
          >
            <Text>Edit</Text>
          </Button>
        </View>
      ) : null}
      <FormMessage
        error={create.error}
        errorDescription="We couldn’t create your workspace. Check the name and slug, then try again."
      />
      <SubmitButton label="Create workspace" pending={create.isPending} onPress={submit} />
    </View>
  );
}
