import type { Toggle as TogglePrimitive } from "@base-ui/react/toggle";
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group";
import type { VariantProps } from "class-variance-authority";
import { AnimatePresence, motion } from "motion/react";
import * as React from "react";

import { spring } from "@/lib/springs";
import { cn } from "~/lib/utils";
import { Toggle as ToggleComponent, type toggleVariants } from "~/components/ui/toggle";

const ToggleGroupContext = React.createContext<
  VariantProps<typeof toggleVariants> & {
    highlightId?: string;
    hovered?: string | null;
    setHovered?: (value: string | null) => void;
  }
>({
  size: "default",
  variant: "default",
});

function ToggleGroup({
  className,
  variant = "segmented",
  size: sizeProp,
  orientation = "horizontal",
  children,
  ...props
}: ToggleGroupPrimitive.Props & VariantProps<typeof toggleVariants>) {
  const size =
    sizeProp === undefined ? (variant === "segmented" ? "segmented" : "default") : sizeProp;
  const highlightId = React.useId();
  const [hovered, setHovered] = React.useState<string | null>(null);
  const value =
    variant === "segmented"
      ? { size, variant, highlightId, hovered, setHovered }
      : { size, variant };
  return (
    <ToggleGroupPrimitive
      className={cn(
        "flex w-fit *:focus-visible:z-10 dark:*:[[data-slot=separator]:has(+[data-slot=toggle]:hover)]:before:bg-input/64 dark:*:[[data-slot=separator]:has(+[data-slot=toggle][data-pressed])]:before:bg-input dark:*:[[data-slot=toggle]:hover+[data-slot=separator]]:before:bg-input/64 dark:*:[[data-slot=toggle][data-pressed]+[data-slot=separator]]:before:bg-input",
        orientation === "horizontal"
          ? "*:pointer-coarse:after:min-w-auto"
          : "*:pointer-coarse:after:min-h-auto",
        variant === "segmented"
          ? "gap-0.5 rounded-lg bg-input/40 p-0.5"
          : variant === "default"
            ? "gap-0.5"
            : orientation === "horizontal"
              ? "*:not-first:not-data-[slot=separator]:before:-start-[0.5px] *:not-last:not-data-[slot=separator]:before:-end-[0.5px] *:not-first:rounded-s-none *:not-last:rounded-e-none *:not-first:border-s-0 *:not-last:border-e-0 *:not-first:before:rounded-s-none *:not-last:before:rounded-e-none"
              : "*:not-first:not-data-[slot=separator]:before:-top-[0.5px] *:not-last:not-data-[slot=separator]:before:-bottom-[0.5px] flex-col *:not-first:rounded-t-none *:not-last:rounded-b-none *:not-first:border-t-0 *:not-last:border-b-0 *:not-first:before:rounded-t-none *:not-last:before:rounded-b-none *:data-[slot=toggle]:not-last:before:hidden dark:*:last:before:hidden dark:*:first:before:block",
        className,
      )}
      data-size={size}
      data-slot="toggle-group"
      data-variant={variant}
      orientation={orientation}
      {...props}
      onPointerLeave={(event) => {
        props.onPointerLeave?.(event);
        setHovered(null);
      }}
    >
      <ToggleGroupContext value={value}>{children}</ToggleGroupContext>
    </ToggleGroupPrimitive>
  );
}

function Toggle({
  className,
  children,
  variant,
  size,
  ...props
}: TogglePrimitive.Props & VariantProps<typeof toggleVariants>) {
  const context = React.use(ToggleGroupContext);

  const resolvedVariant = variant ?? context.variant;
  const resolvedSize = size ?? context.size;
  const highlightId = resolvedVariant === "segmented" ? context.highlightId : undefined;
  const segmented = highlightId !== undefined;

  return (
    <ToggleComponent
      className={className}
      data-size={resolvedSize}
      data-variant={resolvedVariant}
      size={resolvedSize}
      variant={resolvedVariant}
      {...props}
      onPointerEnter={(event) => {
        props.onPointerEnter?.(event);
        if (!segmented || event.pointerType === "touch") return;
        const inactive = event.currentTarget.matches(
          ":disabled,[aria-disabled=true],[data-pressed]",
        );
        context.setHovered?.(inactive ? null : (props.value ?? null));
      }}
    >
      {segmented && (
        <AnimatePresence>
          {context.hovered === props.value && (
            <motion.span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit] bg-background/55 group-data-pressed/segment:hidden dark:bg-input/32"
              layoutId={highlightId}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={spring.fast}
              exit={{ opacity: 0, transition: spring.fast.exit }}
            />
          )}
        </AnimatePresence>
      )}
      {segmented && typeof children === "string" ? (
        <span className="relative inline-grid">
          <span
            aria-hidden="true"
            data-label={children}
            className="invisible [font-variation-settings:var(--fluid-semibold)] after:content-[attr(data-label)]"
          />
          <span className="absolute inset-0 text-center [font-variation-settings:var(--fluid-normal)] transition-[font-variation-settings] duration-(--spring-fast-exit) ease-out group-data-pressed/segment:[font-variation-settings:var(--fluid-semibold)] group-data-pressed/segment:spring-fast">
            {children}
          </span>
        </span>
      ) : (
        children
      )}
    </ToggleComponent>
  );
}

export { ToggleGroup, Toggle, Toggle as ToggleGroupItem };
