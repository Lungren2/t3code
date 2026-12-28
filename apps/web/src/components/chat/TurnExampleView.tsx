import { type TurnExample } from "@t3tools/contracts/orchestrationV2";
import { useGT } from "gt-react";
import { ArrowRightIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { spring } from "~/lib/springs";
import { Button } from "../ui/button";

function Mapping({ input, output }: { input: string | number; output: string | number }) {
  const gt = useGT();
  const numeric = typeof input === "number";
  return (
    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-center">
      <div className="min-w-0">
        <div className="text-2xs text-muted-foreground">{gt`Input`}</div>
        <bdi className={numeric ? "text-lg font-medium tabular-nums" : "font-medium wrap-anywhere"}>
          {input}
        </bdi>
      </div>
      <ArrowRightIcon aria-hidden className="size-4 text-muted-foreground rtl:rotate-180" />
      <div className="min-w-0">
        <div className="text-2xs text-muted-foreground">{gt`Output`}</div>
        <output
          aria-label={gt`Output`}
          className={
            numeric
              ? "text-lg font-semibold text-info-foreground tabular-nums"
              : "font-medium wrap-anywhere text-info-foreground"
          }
        >
          <bdi>{output}</bdi>
        </output>
      </div>
    </div>
  );
}

function RangeExample({ min, max, input }: Extract<TurnExample, { kind: "clamp" }>) {
  const gt = useGT();
  const [value, setValue] = useState(input);
  const result = Math.max(min, Math.min(max, value));
  const padding = Math.max(1, Math.ceil((max - min) / 3), min - input, input - max);
  const low = min - padding;
  const high = max + padding;
  const position = (n: number) => `${(100 * (n - low)) / (high - low)}%`;
  return (
    <>
      <Mapping input={value} output={result} />
      <div className="relative h-12" dir="ltr">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-2 top-4 h-1 rounded-full bg-foreground/15"
        >
          <div
            className="absolute inset-y-0 rounded-full bg-info-foreground"
            style={{ left: position(min), right: position(min) }}
          />
          {value !== result && (
            <span
              className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-info-foreground"
              style={{ left: position(result) }}
            />
          )}
          <span
            className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-foreground shadow-sm"
            style={{ left: position(value) }}
          />
          <span
            className="absolute top-2 -translate-x-1/2 text-2xs tabular-nums text-muted-foreground"
            style={{ left: position(min) }}
          >
            {min}
          </span>
          <span
            className="absolute top-2 -translate-x-1/2 text-2xs tabular-nums text-muted-foreground"
            style={{ left: position(max) }}
          >
            {max}
          </span>
        </div>
        <input
          aria-label={gt`Input`}
          type="range"
          min={low}
          max={high}
          step={1}
          value={value}
          onChange={(event) => setValue(event.currentTarget.valueAsNumber)}
          className="absolute inset-x-0 top-0 m-0 h-9 w-full cursor-ew-resize appearance-none rounded-md bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:bg-transparent [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-transparent forced-colors:appearance-auto"
        />
      </div>
    </>
  );
}

function CaseExample({ pairs }: Extract<TurnExample, { kind: "cases" }>) {
  const gt = useGT();
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);
  const pair = pairs[index] ?? pairs[0];
  if (!pair) return null;
  return (
    <>
      <motion.div
        key={pair.input}
        initial={reduced ? false : { opacity: 0, y: 3 }}
        animate={{ opacity: 1, y: 0 }}
        transition={spring.moderate}
      >
        <Mapping {...pair} />
      </motion.div>
      {pairs.length > 1 && (
        <div className="mt-2 flex items-center justify-between">
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Previous`}
            disabled={index === 0}
            onClick={() => setIndex(index - 1)}
          >
            <ChevronLeftIcon className="rtl:rotate-180" aria-hidden />
          </Button>
          <span className="text-2xs tabular-nums text-muted-foreground">
            {index + 1} / {pairs.length}
          </span>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Next`}
            disabled={index === pairs.length - 1}
            onClick={() => setIndex(index + 1)}
          >
            <ChevronRightIcon className="rtl:rotate-180" aria-hidden />
          </Button>
        </div>
      )}
    </>
  );
}

export function TurnExampleView({ example }: { example: TurnExample }) {
  const gt = useGT();
  return (
    <figure className="rounded-xl bg-foreground/5 px-3 py-2.5">
      <figcaption className="mb-2 text-center text-xs font-medium">{gt`Worked example`}</figcaption>
      {example.kind === "clamp" ? <RangeExample {...example} /> : <CaseExample {...example} />}
    </figure>
  );
}
