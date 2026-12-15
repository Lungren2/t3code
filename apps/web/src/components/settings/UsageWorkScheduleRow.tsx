import { DEFAULT_USAGE_WORK_SCHEDULE } from "@t3tools/contracts/settings";
import * as Equal from "effect/Equal";
import { useGT } from "gt-react";
import { useState } from "react";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ScopedSwitch } from "./ScopedSwitch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function UsageWorkScheduleRow() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const { usageWorkSchedule: schedule } = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const [draft, setDraft] = useState<{ key: "start" | "end"; value: string } | null>(null);
  const locale = useFormattingLocale();
  const short = new Intl.DateTimeFormat(locale, { weekday: "short" });
  const long = new Intl.DateTimeFormat(locale, { weekday: "long" });
  const change = (patch: Partial<typeof schedule>) =>
    updateSettings({ usageWorkSchedule: { ...schedule, ...patch } });
  return (
    <SettingsRow
      {...setting("usage-work-schedule")}
      serverScoped
      settingKeys={["usageWorkSchedule"]}
      description={gt`Only working hours count toward usage pace. The catch-up wait includes downtime. Times follow your system time zone.`}
      resetAction={
        !Equal.equals(schedule, DEFAULT_USAGE_WORK_SCHEDULE) ? (
          <SettingResetButton
            ariaLabel={gt`Reset to default`}
            onClick={() => change(DEFAULT_USAGE_WORK_SCHEDULE)}
          />
        ) : null
      }
      control={
        <ScopedSwitch
          settingKeys={["usageWorkSchedule"]}
          checked={schedule.enabled}
          aria-label={gt`Work schedule`}
          onCheckedChange={(enabled) => change({ enabled })}
        />
      }
    >
      {schedule.enabled && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 py-3">
          <div className="flex flex-wrap gap-1">
            {[1, 2, 3, 4, 5, 6, 0].map((day) => {
              const date = new Date(2026, 0, 4 + day);
              const active = schedule.days.includes(day);
              return (
                <Button
                  key={day}
                  type="button"
                  size="compact"
                  variant={active ? "default" : "outline"}
                  aria-label={long.format(date)}
                  aria-pressed={active}
                  disabled={active && schedule.days.length === 1}
                  onClick={() =>
                    change({
                      days: active
                        ? schedule.days.filter((d) => d !== day)
                        : [...schedule.days, day].toSorted(),
                    })
                  }
                >
                  {short.format(date)}
                </Button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {(["start", "end"] as const).map((key) => (
              <label key={key} className="flex items-center gap-2">
                {key === "start" ? gt`Start` : gt`End`}
                <Input
                  nativeInput
                  size="sm"
                  type="time"
                  className="w-32"
                  value={draft?.key === key ? draft.value : schedule[key]}
                  onChange={(event) => setDraft({ key, value: event.target.value })}
                  onBlur={() => {
                    if (draft?.key !== key) return;
                    setDraft(null);
                    if (draft.value && draft.value !== schedule[key]) {
                      change({ [key]: draft.value });
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                    if (event.key === "Escape" && draft?.key === key) {
                      event.preventDefault();
                      event.stopPropagation();
                      setDraft(null);
                    } else if (event.key === "Enter") {
                      event.preventDefault();
                      event.currentTarget.blur();
                    }
                  }}
                />
              </label>
            ))}
            <span>{short.resolvedOptions().timeZone}</span>
          </div>
        </div>
      )}
    </SettingsRow>
  );
}
