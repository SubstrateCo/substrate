function Skeleton(props: Omit<React.ComponentProps<"div">, "className" | "style">) {
  return (
    <div
      {...props}
      data-slot="skeleton"
      className="h-full w-full animate-pulse rounded-md bg-muted motion-reduce:animate-none"
      style={undefined}
    />
  );
}

export { Skeleton };
