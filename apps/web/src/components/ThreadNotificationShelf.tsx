import { Toast } from "@base-ui/react/toast";
import { useGT } from "gt-react";
import { createBufferedToastManager, type ThreadToastData } from "./ui/toast";

export const threadNotifications = createBufferedToastManager();

export function ThreadNotificationShelf() {
  return (
    <Toast.Provider toastManager={threadNotifications} limit={3}>
      <NotificationRows />
    </Toast.Provider>
  );
}

function NotificationRows() {
  const { toasts, close } = Toast.useToastManager<ThreadToastData>();
  const gt = useGT();
  return (
    <Toast.Portal>
      <Toast.Viewport
        aria-label={gt({ context: "screen reader name of the toast area" })`Notifications`}
        className="pointer-events-none fixed bottom-4 left-4 z-100 flex w-60 max-w-[calc(100vw-2rem)] flex-col-reverse gap-1 [position-anchor:--thread-shelf] supports-[position-anchor:--thread-shelf]:bottom-[clamp(1rem,calc(anchor(top,0px)+0.375rem),100dvh-8rem)] supports-[position-anchor:--thread-shelf]:left-[max(0.5rem,anchor(left,1rem))] supports-[position-anchor:--thread-shelf]:w-[anchor-size(width,15rem)]"
      >
        {toasts.map((toast) => (
          <Toast.Root
            key={toast.id}
            toast={toast}
            className="pointer-events-auto rounded-md bg-sidebar shadow-sm transition-[opacity,translate] duration-200 data-ending-style:translate-y-1 data-ending-style:opacity-0 data-starting-style:translate-y-3 data-starting-style:opacity-0 data-limited:hidden motion-reduce:transition-none"
          >
            <button
              type="button"
              className="group/notice relative flex h-8 w-full items-center gap-2 overflow-hidden rounded-md bg-sidebar-row-active px-2 text-start text-xs font-medium text-sidebar-foreground outline-ring hover:bg-sidebar-row-hover focus-visible:outline-2"
              onClick={toast.actionProps?.onClick}
            >
              {toast.data?.leadingIcon}
              <Toast.Title className="truncate" render={<span />} />
              <Toast.Description className="sr-only" render={<span />} />
              <span
                aria-hidden
                className="thread-notice-countdown pointer-events-none absolute inset-x-0 bottom-0 h-px origin-left bg-current/35 rtl:origin-right"
                style={{ animationDuration: toast.type === "success" ? "4s" : "7.5s" }}
                onAnimationEnd={() => close(toast.id)}
              />
            </button>
          </Toast.Root>
        ))}
      </Toast.Viewport>
    </Toast.Portal>
  );
}
