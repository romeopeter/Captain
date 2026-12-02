import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { groupNavigation, isActivePath } from '@/app/sidebar';
import { type Column, DataTable } from '@/components/data-table';
import { iconFor } from '@/components/icon';
import { moveItem } from '@/features/content/sortable';
import { ApiError, toSearch } from '@/lib/api';
import { formatMoney, humanize, minorUnits, moneyInput, parseMoney, slugify } from '@/lib/format';
import { isGranted } from '@/lib/permissions';
import { safeRedirect } from '@/lib/redirect';
import type { NavItem, SlotContribution } from '@/lib/types';
import { slotRegistry } from '@/slots/registry';

describe('permissions mirror the server grammar', () => {
  it('matches exact keys, namespace wildcards and *', () => {
    expect(isGranted(['commerce.*'], 'commerce.orders.write')).toBe(true);
    expect(isGranted(['commerce.*'], 'content.entries.read')).toBe(false);
    expect(isGranted(['content.entries.read'], 'content.entries.read')).toBe(true);
    expect(isGranted(['*'], 'anything.at.all')).toBe(true);
    expect(isGranted([], 'core.users.read')).toBe(false);
  });
});

describe('money', () => {
  it('formats and parses integer minor units per currency exponent', () => {
    expect(minorUnits('NGN')).toBe(2);
    expect(minorUnits('JPY')).toBe(0);
    expect(parseMoney('1,500.50', 'NGN')).toBe(150050);
    expect(parseMoney('1500', 'JPY')).toBe(1500);
    expect(parseMoney('abc', 'USD')).toBeNull();
    expect(parseMoney('-3', 'USD')).toBeNull();
    expect(moneyInput(150000, 'NGN')).toBe('1500.00');
    expect(formatMoney(150000, 'USD')).toContain('1,500.00');
    expect(formatMoney(null, 'USD')).toBe('—');
  });
});

describe('text helpers', () => {
  it('humanizes identifiers and slugifies titles', () => {
    expect(humanize('featuredProducts')).toBe('Featured products');
    expect(humanize('blocks.hero_banner')).toBe('Hero banner');
    expect(slugify('Été Sale: 50%!')).toBe('ete-sale-50');
  });
});

describe('API client', () => {
  it('serializes queries and exposes field errors', () => {
    expect(toSearch({ page: 2, q: '', status: undefined, expand: ['content', 'reviews'] })).toBe(
      '?page=2&expand=content%2Creviews',
    );
    expect(toSearch({})).toBe('');
    const error = new ApiError(400, {
      type: 'urn:cpt:problem:validation_failed',
      title: 'Validation failed',
      status: 400,
      code: 'validation_failed',
      issues: [
        { path: 'title', message: 'Required.' },
        { path: 'title', message: 'Too short.' },
        { path: 'blocks.0.heading', message: 'Required.' },
      ],
    });
    expect(error.fieldErrors()).toEqual({ title: 'Required.', 'blocks.0.heading': 'Required.' });
    expect(new ApiError(502, undefined).code).toBe('http_502');
  });
});

describe('navigation', () => {
  const nav = (id: string, path: string, group?: string): NavItem => ({
    id,
    label: id,
    path,
    module: 'core',
    ...(group ? { group } : {}),
  });

  it('groups items by manifest group, keeping order', () => {
    const groups = groupNavigation([
      nav('a', '/', 'main'),
      nav('b', '/settings/users', 'settings'),
      nav('c', '/content'),
    ]);
    expect(groups.map((g) => [g.group, g.items.map((i) => i.id)])).toEqual([
      ['main', ['a', 'c']],
      ['settings', ['b']],
    ]);
  });

  it('matches sections, not prefixes of other words', () => {
    expect(isActivePath('/', '/')).toBe(true);
    expect(isActivePath('/', '/content')).toBe(false);
    expect(isActivePath('/content', '/content/articles/1')).toBe(true);
    expect(isActivePath('/content', '/contents')).toBe(false);
  });

  it('only redirects to in-app pages after sign-in', () => {
    expect(safeRedirect('/commerce/orders?page=2')).toBe('/commerce/orders?page=2');
    expect(safeRedirect('//evil.example.com')).toBeUndefined();
    expect(safeRedirect('https://evil.example.com')).toBeUndefined();
    expect(safeRedirect('/login?redirect=%2F')).toBeUndefined();
  });

  it('falls back to a neutral icon for unknown manifest icons', () => {
    expect(iconFor('package')).not.toBe(iconFor('no-such-icon'));
    expect(iconFor(undefined)).toBe(iconFor('no-such-icon'));
  });
});

const Widget = () => <p>widget</p>;

describe('slot registry', () => {
  const contribution = (slot: string, id: string): SlotContribution => ({
    slot,
    id,
    label: id,
    module: 'test',
  });

  it('resolves a component only for the slot it was registered for', () => {
    slotRegistry.register('dashboard.widgets', 'test.widget', Widget);
    expect(
      slotRegistry.resolve('dashboard.widgets', contribution('dashboard.widgets', 'test.widget')),
    ).toBe(Widget);
    expect(
      slotRegistry.resolve(
        'product.detail.tabs',
        contribution('product.detail.tabs', 'test.widget'),
      ),
    ).toBeUndefined();
    expect(
      slotRegistry.resolve('dashboard.widgets', contribution('dashboard.widgets', 'unknown')),
    ).toBeUndefined();
    render(<Widget />);
    expect(screen.getByText('widget')).toBeTruthy();
  });
});

describe('sortable lists', () => {
  it('moves items', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
  });
});

function Counter() {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount(count + 1)}>
      clicked {count}
    </button>
  );
}

let rerenderPage: (n: number) => void = () => undefined;

/** Declares its columns inline: a new array and new cell functions on every render. */
function InlineColumnsPage() {
  const [n, setN] = useState(0);
  rerenderPage = setN;
  const columns: Array<Column<{ id: string }>> = [
    { id: 'label', header: 'Label', cell: ({ row }) => `${row.original.id}-${n}` },
    // A column that appears later (like price columns once currencies load) must not remount others.
    ...(n > 0
      ? [{ id: 'extra', header: 'Extra', cell: () => 'extra' } satisfies Column<{ id: string }>]
      : []),
    { id: 'state', header: 'State', cell: () => <Counter /> },
  ];
  return <DataTable columns={columns} data={DATA} rowKey={(row) => row.id} />;
}

describe('DataTable', () => {
  it('keeps cell state across re-renders with inline column definitions', () => {
    render(<InlineColumnsPage />);
    act(() => screen.getByRole('button', { name: 'clicked 0' }).click());
    expect(screen.getByRole('button', { name: 'clicked 1' })).toBeTruthy();
    act(() => rerenderPage(1));
    // Fresh closures are used (the label updates) but the cell was not remounted (count kept).
    expect(screen.getByText('a-1')).toBeTruthy();
    expect(screen.getByText('extra')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'clicked 1' })).toBeTruthy();
  });
});

const DATA = [{ id: 'a' }];
