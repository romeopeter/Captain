import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import { cn } from '@/lib/utils';

let counter = 0;
const newKey = () => `k${Date.now().toString(36)}${(counter++).toString(36)}`;

/**
 * Stable React/dnd keys for a list of plain values: block ids when present (`__id`), else client
 * keys that follow the items through moves, inserts and removals.
 */
export function useListKeys(items: readonly unknown[]) {
  const keys = useRef<string[]>([]);
  if (keys.current.length !== items.length) {
    keys.current = items.map((item, index) => {
      const id = (item as { __id?: unknown } | null)?.__id;
      return typeof id === 'string' ? id : (keys.current[index] ?? newKey());
    });
  }
  return {
    keys: keys.current,
    insert(index: number) {
      keys.current = [...keys.current.slice(0, index), newKey(), ...keys.current.slice(index)];
    },
    remove(index: number) {
      keys.current = keys.current.filter((_, i) => i !== index);
    },
    move(from: number, to: number) {
      keys.current = arrayMove(keys.current, from, to);
    },
  };
}

/** Pure helper: the list after moving one item (exported for tests). */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  return arrayMove([...items], from, to);
}

/** Vertical drag-and-drop list (pointer and keyboard: focus the handle, Space, arrows, Space). */
export function SortableList(props: {
  keys: string[];
  onMove(from: number, to: number): void;
  children: (index: number, handle: ReactNode) => ReactNode;
  disabled?: boolean;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (event: DragEndEvent) => {
    if (event.over === null || event.active.id === event.over.id) return;
    const from = props.keys.indexOf(String(event.active.id));
    const to = props.keys.indexOf(String(event.over.id));
    if (from >= 0 && to >= 0) props.onMove(from, to);
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext
        items={props.keys}
        strategy={verticalListSortingStrategy}
        disabled={props.disabled}
      >
        <ul className="grid gap-2">
          {props.keys.map((key, index) => (
            <SortableItem key={key} id={key} disabled={props.disabled}>
              {(handle) => props.children(index, handle)}
            </SortableItem>
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function SortableItem(props: {
  id: string;
  disabled?: boolean;
  children: (handle: ReactNode) => ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: props.id, disabled: props.disabled });
  const handle = (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      aria-label="Drag to reorder"
      className="inline-flex size-6 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-accent active:cursor-grabbing disabled:cursor-default"
      disabled={props.disabled}
    >
      <GripVertical className="size-3.5" />
    </button>
  );
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn('relative', isDragging && 'z-10 opacity-80 shadow-lg')}
    >
      {props.children(handle)}
    </li>
  );
}
