import type { ComponentProps } from "react";
import ChatMarkdown from "../ChatMarkdown";
import { cn } from "~/lib/utils";
import {
  MESSAGE_BODY_CLASS,
  MESSAGE_HEADING_LEVEL,
  USER_MESSAGE_MARKDOWN,
} from "./TimelineRowParts";

// Keep the upstream renderer and its capabilities. A room never inherits a thread's
// filesystem context, command handlers or HTML trust from its author.
type Content = Omit<
  ComponentProps<typeof ChatMarkdown>,
  | "extensions"
  | "headingLevelOffset"
  | "renderInsights"
  | "previewMarkdownFences"
  | "parseRawHtml"
  | "className"
>;
type Props =
  | (Content & { surface: "thread" })
  | (Pick<Content, "text" | "renderContextReference" | "lineBreaks"> & { surface: "room" });
export function ConversationMarkdown({
  user = false,
  surface,
  ...props
}: Props & { user?: boolean }) {
  return (
    <ChatMarkdown
      {...props}
      cwd={"cwd" in props ? props.cwd : undefined}
      renderInsights={!user}
      previewMarkdownFences={!user}
      parseRawHtml={!user && surface === "thread"}
      extensions={user ? USER_MESSAGE_MARKDOWN : undefined}
      headingLevelOffset={MESSAGE_HEADING_LEVEL}
      className={cn(
        MESSAGE_BODY_CLASS,
        user && "user-message-markdown",
        user && surface === "thread" && "text-message-foreground",
      )}
    />
  );
}
