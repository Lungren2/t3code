import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { spring } from "~/lib/springs";
import { cn } from "~/lib/utils";

type TitleFit = "wrap" | "truncate" | undefined;

function Revision({
  children,
  icon,
  title,
}: {
  children: ReactNode;
  icon: boolean;
  title: TitleFit;
}) {
  const present = useIsPresent();
  const hidden = icon ? { opacity: 0, scale: 0.55 } : { opacity: 0, y: 6 };
  return (
    <motion.span
      aria-hidden={!present || undefined}
      className={cn(
        title === "truncate" && "block truncate",
        title === "wrap" && "line-clamp-2 break-words whitespace-normal",
        !present && "pointer-events-none absolute inset-0 overflow-hidden",
        icon && "grid place-items-center",
      )}
      initial={hidden}
      animate={{ opacity: 1, ...(icon ? { scale: 1 } : { y: 0 }) }}
      transition={spring.moderate}
      exit={{
        opacity: 0,
        ...(icon ? { scale: 0.55 } : { y: -6 }),
        transition: spring.moderate.exit,
      }}
    >
      {children}
    </motion.span>
  );
}

/** Keep only the current value in the layout and the accessibility tree. */
export function SidebarSwap({
  value,
  icon = false,
  title,
  className,
  children,
}: {
  value: string | number;
  icon?: boolean;
  title?: TitleFit;
  className?: string | undefined;
  children?: ReactNode;
}) {
  const reduced = useReducedMotion();
  const content = reduced ? (
    (children ?? value)
  ) : (
    <AnimatePresence initial={false}>
      <Revision key={value} icon={icon} title={title}>
        {children ?? value}
      </Revision>
    </AnimatePresence>
  );
  if (title) return content;
  return (
    <span className={cn("relative", icon && "inline-grid shrink-0", className)}>{content}</span>
  );
}
