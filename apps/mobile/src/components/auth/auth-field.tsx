import { useId, useState, type ReactNode, type Ref } from "react";
import { View, type TextInput, type TextInputProps } from "react-native";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { Eye, EyeOff } from "lucide-react-native";

/**
 * A labelled field, as the web `NativeField`: the label with an optional action beside it, the
 * input, then the description, which an error replaces. A password field shows or hides its value
 * with an eye inside the input.
 */
export function AuthField({
  label,
  description,
  error,
  labelAction,
  password = false,
  className,
  ref,
  ...props
}: TextInputProps & {
  ref?: Ref<TextInput>;
  label: string;
  description?: string;
  error?: string;
  labelAction?: ReactNode;
  password?: boolean;
  className?: string;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap items-center justify-between gap-x-3">
        <Label nativeID={id}>{label}</Label>
        {labelAction}
      </View>
      <View className="justify-center">
        <Input
          {...props}
          ref={ref}
          aria-labelledby={id}
          accessibilityLabel={label}
          aria-invalid={error ? true : undefined}
          secureTextEntry={password && !visible}
          className={cn(
            "h-11 min-h-11",
            password && "pr-12",
            error && "border-destructive",
            className,
          )}
        />
        {password ? (
          <Button
            variant="ghost"
            size="icon"
            pressScale={false}
            accessibilityLabel={visible ? "Hide password" : "Show password"}
            onPress={() => setVisible(!visible)}
            className="absolute right-0 size-11 rounded-md"
          >
            <Icon as={visible ? EyeOff : Eye} className="size-4 text-muted-foreground" />
          </Button>
        ) : null}
      </View>
      {error ? (
        <Text role="alert" className="text-sm text-destructive">
          {error}
        </Text>
      ) : null}
      {description && !error ? (
        <Text className="text-sm text-muted-foreground">{description}</Text>
      ) : null}
    </View>
  );
}

/** The email field of the sign-in screens, with the email keyboard and autofill. */
export function EmailField(props: Omit<Parameters<typeof AuthField>[0], "label">) {
  return (
    <AuthField
      label="Email"
      autoCapitalize="none"
      autoCorrect={false}
      keyboardType="email-address"
      autoComplete="email"
      textContentType="emailAddress"
      {...props}
    />
  );
}
