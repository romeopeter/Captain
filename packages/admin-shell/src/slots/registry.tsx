import type { ComponentType, ReactNode } from 'react';
import { useManifest } from '@/lib/auth';
import type { FieldDefinition, ProductDto, SlotContribution } from '@/lib/types';

/** What each well-known slot hands its components. Modules may define further slots. */
export interface SlotContexts {
  'dashboard.widgets': Record<string, never>;
  'product.detail.tabs': { product: ProductDto };
  'content.field.types': FieldEditorProps;
}

/** Props of a field editor contributed to `content.field.types`. */
export interface FieldEditorProps {
  field: FieldDefinition;
  value: unknown;
  onChange(value: unknown): void;
  disabled?: boolean;
  error?: string;
  /** Entry locale, for locale-aware pickers. */
  locale: string | null;
}

export type SlotName = keyof SlotContexts | (string & {});
type ContextOf<S extends SlotName> = S extends keyof SlotContexts
  ? SlotContexts[S]
  : Record<string, unknown>;

export type SlotComponent<S extends SlotName = SlotName> = ComponentType<{
  contribution: SlotContribution;
  context: ContextOf<S>;
}>;

/**
 * The UI half of extension slots. The server half is the manifest: modules declare contributions
 * (`{ slot, id, label, order, permission }`) and `/admin/manifest` returns only those of *active*
 * modules the viewer may see. The shell renders a contribution when it also has a component
 * registered under the contribution id. So disabling a module in cpt.config.ts removes its tabs,
 * widgets and field types from the UI with no client change.
 */
class SlotRegistry {
  readonly #components = new Map<string, { slot: SlotName; component: SlotComponent<never> }>();

  register<S extends SlotName>(slot: S, id: string, component: SlotComponent<S>): void {
    this.#components.set(id, { slot, component: component as SlotComponent<never> });
  }

  resolve<S extends SlotName>(
    slot: S,
    contribution: SlotContribution,
  ): SlotComponent<S> | undefined {
    const entry = this.#components.get(contribution.id);
    return entry !== undefined && entry.slot === slot
      ? (entry.component as unknown as SlotComponent<S>)
      : undefined;
  }

  has(id: string): boolean {
    return this.#components.has(id);
  }
}

export const slotRegistry = new SlotRegistry();

export interface ResolvedSlot<S extends SlotName> {
  contribution: SlotContribution;
  Component: SlotComponent<S>;
}

/** Contributions to a slot that are active, permitted and have a UI component, in manifest order. */
export function useSlot<S extends SlotName>(slot: S): Array<ResolvedSlot<S>> {
  const { data } = useManifest();
  const resolved: Array<ResolvedSlot<S>> = [];
  for (const contribution of data?.slots[slot] ?? []) {
    const Component = slotRegistry.resolve(slot, contribution);
    if (Component !== undefined) resolved.push({ contribution, Component });
  }
  return resolved;
}

/** Renders every contribution of a slot, optionally wrapping each one. */
export function Slot<S extends SlotName>(props: {
  name: S;
  context: ContextOf<S>;
  wrap?: (child: ReactNode, contribution: SlotContribution) => ReactNode;
}) {
  const items = useSlot(props.name);
  return (
    <>
      {items.map(({ contribution, Component }) => {
        const child = (
          <Component key={contribution.id} contribution={contribution} context={props.context} />
        );
        return props.wrap === undefined ? (
          child
        ) : (
          <div key={contribution.id}>{props.wrap(child, contribution)}</div>
        );
      })}
    </>
  );
}

/** Field editors contributed through `content.field.types`, keyed by the field type they edit. */
export function useFieldTypeEditors(): Map<string, SlotComponent<'content.field.types'>> {
  const editors = new Map<string, SlotComponent<'content.field.types'>>();
  const contributions = useSlot('content.field.types');
  for (const { contribution, Component } of contributions) {
    const fieldType = contribution.meta?.fieldType;
    if (typeof fieldType === 'string') editors.set(fieldType, Component);
  }
  return editors;
}
