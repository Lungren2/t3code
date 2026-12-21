import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Textarea } from "../ui/textarea";

const preferencesSchema = Schema.Struct({
  instructions: Schema.String.check(Schema.isMaxLength(600)),
  // The old automatic flag defaulted to true for startup, not for user-initiated visits.
  generateOnOpen: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  includeYesterday: Schema.Boolean,
});
type Preferences = typeof preferencesSchema.Type;
const defaults: Preferences = { instructions: "", generateOnOpen: false, includeYesterday: true };

export function useBriefingPreferences(scope: string) {
  return useLocalStorage("briefing:preferences:" + scope, defaults, preferencesSchema);
}

export type ReportOptions = {
  since: number;
  today: number;
  yesterday: number;
  preferences: string;
  automatic: boolean;
};

export function BriefingPreferences({
  initial,
  onSave,
  onClose,
  hosts,
}: {
  initial: Preferences;
  onSave: (value: Preferences) => void;
  onClose: () => void;
  hosts: string;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(initial);
  return (
    <form
      className="mb-7 max-w-3xl space-y-3 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        onSave({ ...draft, instructions: draft.instructions.trim() });
        onClose();
      }}
    >
      <label className="block space-y-2">
        <span className="font-medium">
          <T>What should future briefings include?</T>
        </span>
        <Textarea
          rows={3}
          maxLength={600}
          value={draft.instructions}
          onChange={(event) => setDraft({ ...draft, instructions: event.currentTarget.value })}
          placeholder={gt`Include a concise changelog of what landed yesterday. Separate mockups from releases.`}
        />
      </label>
      <label className="flex items-center gap-2">
        <Checkbox
          checked={draft.includeYesterday}
          onCheckedChange={(includeYesterday) => setDraft({ ...draft, includeYesterday })}
        />
        <T>Include yesterday’s messages</T>
      </label>
      <label className="flex items-center gap-2">
        <Checkbox
          checked={draft.generateOnOpen}
          onCheckedChange={(generateOnOpen) => setDraft({ ...draft, generateOnOpen })}
        />
        <T>Generate recaps when I open this report</T>
      </label>
      <p className="text-xs leading-relaxed text-foreground/80">
        <T>
          Writing uses model credits. Each group’s model receives your instructions, group messages,
          and recent commit subjects and short hashes. Private chats and file contents are excluded.
        </T>{" "}
        <bdi>{hosts}</bdi>
      </p>
      <div className="flex gap-2">
        <Button type="submit" size="sm">
          <T>Save</T>
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          <T>Cancel</T>
        </Button>
      </div>
    </form>
  );
}
