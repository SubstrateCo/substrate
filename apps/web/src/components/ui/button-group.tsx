import { cn } from "cn";

function ButtonGroup(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      role="group"
      {...props}
      data-slot="button-group"
      className={cn(
        "group/button-group flex w-fit items-stretch *:focus-visible:relative *:focus-visible:z-10 has-[>[data-slot=button-group]]:gap-2 has-[select[aria-hidden=true]:last-child]:[&>[data-slot=select-trigger]:last-of-type]:rounded-r-lg [&>[data-slot=select-trigger]:not([class*='w-'])]:w-fit [&>input]:flex-1",
        "[&>*:not(:first-child)]:rounded-l-none [&>*:not(:first-child)]:border-l-0 [&>*:not(:last-child)]:rounded-r-none [&>[data-slot]:not(:has(~[data-slot]))]:rounded-r-lg!",
      )}
      style={undefined}
    />
  );
}

export { ButtonGroup };
