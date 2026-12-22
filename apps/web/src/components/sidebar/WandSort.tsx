import {
  DndContext,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS, useCombinedRefs } from "@dnd-kit/utilities";
import { createContext, use, useEffect, useRef, useState, type ReactNode } from "react";
import { GripVerticalIcon } from "lucide-react";
import { cn } from "../../lib/utils";
import {
  SidebarPointerSensor,
  SIDEBAR_DRAG_DISTANCE,
  SIDEBAR_AUTO_SCROLL,
} from "../Sidebar.pointer";
import { createSidebarCollisionDetection } from "../Sidebar.drag";
import type { Change } from "./wandProposal";

export const bucket = (item: Change) => (item.settle ? "settle" : (item.group?.id ?? ""));
const rowId = (id: string) => "row:" + id;
const heading = (key: string) => "heading:" + key;
type PreviewDrag = {
  selected: readonly string[];
  moving: readonly string[];
  over: string | null;
  target: string | null;
  after: boolean;
  targetLabel: string;
  select: (id: string, range: boolean, add: boolean) => void;
};
const Preview = createContext<PreviewDrag | null>(null);
const modifiers = [restrictToVerticalAxis, restrictToFirstScrollableAncestor];

// Nested so a preview gesture cannot reach the live list's workspace,
// context-drop, pin, reorder or settlement handlers.
export function WandSort({
  ordered,
  label,
  move,
  children,
}: {
  ordered: readonly Change[];
  label: (target: string) => string;
  move: (ids: readonly string[], to: string, anchor?: string, after?: boolean) => void;
  children: (dragging: boolean) => ReactNode;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [moving, setMoving] = useState<string[]>([]);
  const [over, setOver] = useState<string | null>(null);
  const [activeId, setActiveId] = useState("");
  const anchor = useRef<string | null>(null);
  const sensor = useRef<SidebarPointerSensor | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const reset = () => {
    setMoving([]);
    setOver(null);
  };
  const sensors = useSensors(
    useSensor(SidebarPointerSensor, {
      distance: SIDEBAR_DRAG_DISTANCE,
      commitReleasePosition: true,
      onAttach: (s: SidebarPointerSensor) => {
        sensor.current = s;
      },
      onFinish: () => {
        sensor.current = null;
      },
      onDrop: (point: { x: number; y: number }) => {
        const bounds = root.current?.getBoundingClientRect();
        return (
          !bounds ||
          point.x < bounds.left ||
          point.x > bounds.right ||
          point.y < bounds.top ||
          point.y > bounds.bottom
        );
      },
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sidebar sensor owns document listeners until release or unmount
  useEffect(() => () => sensor.current?.cancel(), []);
  const ids = ordered.map((c) => c.id as string);
  const rowFor = (key: string) => ordered.find((c) => rowId(c.id) === key);
  const targetFor = (key: string) => {
    if (key.startsWith("heading:")) return key.slice("heading:".length);
    const row = rowFor(key);
    return row ? bucket(row) : null;
  };
  const valid = (id: string) =>
    targetFor(id) !== "settle" || !ordered.some((c) => moving.includes(c.id) && !c.thread);
  const targetKey = over ? targetFor(over) : null;
  const end = (event: DragEndEvent) => {
    const key = event.collisions?.[0]?.id ?? event.over?.id;
    reset();
    if (typeof key !== "string" || !valid(key)) return;
    const target = targetFor(key),
      hit = rowFor(key),
      active = rowFor(String(event.active.id));
    if (!active || target === null || !moving.length || (hit && moving.includes(hit.id))) return;
    move(moving, target, hit?.id, !!hit && ids.indexOf(active.id) < ids.indexOf(hit.id));
    setSelected([]);
    anchor.current = null;
  };
  const select = (id: string, range: boolean, add: boolean) => {
    const first = anchor.current ? ids.indexOf(anchor.current) : -1;
    const last = ids.indexOf(id);
    if (range && first >= 0) {
      setSelected(ids.slice(Math.min(first, last), Math.max(first, last) + 1));
      return;
    }
    anchor.current = id;
    setSelected((old) =>
      add
        ? old.includes(id)
          ? old.filter((k) => k !== id)
          : [...old, id]
        : old.length === 1 && old[0] === id
          ? []
          : [id],
    );
  };
  return (
    <div ref={root} data-wand-sort="">
      <DndContext
        sensors={sensors}
        autoScroll={SIDEBAR_AUTO_SCROLL}
        modifiers={modifiers}
        collisionDetection={createSidebarCollisionDetection(valid)}
        onDragStart={({ active }) => {
          const row = rowFor(String(active.id));
          if (!row) return;
          const batch = selected.includes(row.id)
            ? ids.filter((id) => selected.includes(id))
            : [row.id];
          setSelected(batch);
          setActiveId(row.id);
          setMoving(batch);
        }}
        onDragOver={(e) => setOver(e.over ? String(e.over.id) : null)}
        onDragCancel={reset}
        onDragEnd={end}
      >
        <Preview
          value={{
            selected,
            moving,
            over,
            after: ids.indexOf(activeId) < ids.indexOf(rowFor(over ?? "")?.id ?? ""),
            target: targetKey,
            targetLabel: targetKey === null ? "" : label(targetKey),
            select,
          }}
        >
          {children(moving.length > 0)}
        </Preview>
      </DndContext>
    </div>
  );
}

export function WandSection({ target, children }: { target: string; children: ReactNode }) {
  const drag = use(Preview);
  const { setNodeRef } = useDroppable({ id: heading(target) });
  return (
    <section
      className={cn(
        "relative my-1 rounded-lg",
        drag?.target === target && "bg-sidebar-row-hover ring-1 ring-ring/50",
      )}
    >
      <div
        ref={setNodeRef}
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 h-8",
          drag?.over === heading(target) && "border-b-2 border-primary",
        )}
      />
      {children}
    </section>
  );
}

export function WandDragRow({
  item,
  disabled,
  children,
}: {
  item: Change;
  disabled: boolean;
  children: ReactNode;
}) {
  const drag = use(Preview)!;
  const id = rowId(item.id);
  const { setNodeRef: lift, listeners, transform, isDragging } = useDraggable({ id, disabled });
  const { setNodeRef: land } = useDroppable({ id, disabled });
  const setNodeRef = useCombinedRefs(lift, land);
  const selected = drag.selected.includes(item.id);
  return (
    <div
      ref={setNodeRef}
      data-wand-drag={item.id}
      data-wand-lifted={isDragging ? "" : undefined}
      style={{ transform: CSS.Translate.toString(transform) }}
      className={cn(
        "group/wand relative flex min-h-9 select-none items-center gap-1 rounded-lg hover:bg-sidebar-row-hover",
        selected && "bg-sidebar-row-selected",
        isDragging && "z-20 bg-sidebar shadow-lg ring-1 ring-ring pointer-events-none",
        drag.moving.includes(item.id) && !isDragging && "opacity-40",
      )}
    >
      <div
        className="absolute inset-y-0 start-0 z-10 flex w-5 touch-none items-center pointer-fine:opacity-0 group-hover/wand:opacity-100 cursor-grab"
        {...listeners}
      >
        <GripVerticalIcon className="size-3.5 text-muted-foreground" />
      </div>
      <button
        type="button"
        disabled={disabled}
        aria-label={item.title}
        role="checkbox"
        aria-checked={selected}
        className="absolute inset-0 cursor-grab rounded-lg focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        {...listeners}
        onClick={(e) => drag.select(item.id, e.shiftKey, e.ctrlKey || e.metaKey)}
      />
      {children}
      {isDragging && (drag.targetLabel || drag.moving.length > 1) && (
        <span className="absolute end-1 z-20 max-w-[50%] truncate rounded-full bg-primary px-2 py-0.5 text-xs text-primary-foreground">
          {drag.moving.length > 1 ? drag.moving.length : null}
          {drag.targetLabel && " → " + drag.targetLabel}
        </span>
      )}
      {drag.over === id && !drag.moving.includes(item.id) && (
        <span
          className={cn(
            "pointer-events-none absolute inset-x-0 h-0.5 bg-primary",
            drag.after ? "bottom-0" : "top-0",
          )}
        />
      )}
    </div>
  );
}
