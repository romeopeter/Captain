import { describe, expect, inject, it } from 'vitest';
import { navLabels, renderAdmin, screen, waitFor } from './render';

const CORE = ['Dashboard', 'Media Library', 'Users', 'Roles & Permissions', 'Webhooks'];
const CONTENT = ['Content Manager', 'Content-Type Builder'];
const COMMERCE = [
  'Orders',
  'Products',
  'Inventory',
  'Customers',
  'Discounts',
  'Shipping & payments',
];

async function tabLabels(): Promise<string[]> {
  await screen.findByRole('tab', { name: 'Details' });
  await waitFor(() => expect(screen.getAllByRole('tab').length).toBeGreaterThan(1));
  return screen.getAllByRole('tab').map((tab) => tab.textContent?.trim() ?? '');
}

async function widgets(): Promise<string[]> {
  await screen.findByText('Active modules');
  await waitFor(() => expect(document.querySelectorAll('[data-widget]').length).toBeGreaterThan(0));
  return [...document.querySelectorAll('[data-widget]')].map(
    (widget) => widget.getAttribute('data-widget') ?? '',
  );
}

describe('the admin adapts to the modules enabled in cpt.config.ts', () => {
  it('CMS only: content navigation and widgets, no commerce anywhere', async () => {
    await renderAdmin('cms');
    const labels = await navLabels();
    expect(labels).toEqual(expect.arrayContaining([...CORE, ...CONTENT]));
    for (const label of COMMERCE) expect(labels).not.toContain(label);
    expect(await widgets()).toEqual(['content.recent-entries']);
    expect(screen.getByTestId('active-modules').textContent).toContain('content');
    expect(screen.getByTestId('active-modules').textContent).not.toContain('commerce');
  });

  it('CMS only: a bookmarked commerce URL explains that the module is off', async () => {
    await renderAdmin('cms', '/commerce/orders');
    expect(await screen.findByText('This module is not enabled')).toBeTruthy();
    expect(screen.getByText('commerce')).toBeTruthy();
  });

  it('commerce only: commerce navigation, no content, no Story tab', async () => {
    await renderAdmin('commerce');
    const labels = await navLabels();
    expect(labels).toEqual(expect.arrayContaining([...CORE, ...COMMERCE]));
    for (const label of CONTENT) expect(labels).not.toContain(label);
    expect(await widgets()).toEqual(['commerce.sales']);
  });

  it('commerce only: the product editor shows the commerce tabs', async () => {
    await renderAdmin('commerce', `/commerce/products/${inject('seed').productId}`);
    expect(await tabLabels()).toEqual(['Details', 'Variants & pricing', 'Inventory']);
  });

  it('full 2cMS: both modules plus the bridge contributions', async () => {
    await renderAdmin('full');
    const labels = await navLabels();
    expect(labels).toEqual(expect.arrayContaining([...CORE, ...CONTENT, ...COMMERCE]));
    expect(await widgets()).toEqual(['commerce.sales', 'content.recent-entries']);
    expect(screen.getByTestId('active-modules').textContent).toContain('bridge-2cms');
  });

  it('full 2cMS: the bridge adds a Story tab to products', async () => {
    const { user } = await renderAdmin(
      'full',
      `/commerce/products/${inject('seed').storyProductId}`,
    );
    expect(await tabLabels()).toEqual(['Details', 'Variants & pricing', 'Inventory', 'Story']);
    await user.click(screen.getByRole('tab', { name: 'Story' }));
    expect(await screen.findByRole('link', { name: /Edit story/ })).toBeTruthy();
    expect(screen.getByText(/expand=content/)).toBeTruthy();
  });
});
