import { describe, expect, inject, it } from 'vitest';
import { renderAdmin, screen, waitFor, within } from './render';
import { ADMIN } from './shared';

async function api<T>(base: string, path: string): Promise<T> {
  const login = (await (
    await fetch(`${base}/admin/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(ADMIN),
    })
  ).json()) as { token: string };
  return (await (
    await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${login.token}` } })
  ).json()) as T;
}

describe('content views', () => {
  it('lists entries and edits one with dynamic-zone blocks, then publishes it', async () => {
    const seed = inject('seed');
    const { user, router, base } = await renderAdmin('cms', '/content/articles');
    const title = await screen.findByText('Indigo dyeing basics');
    expect(within(title.closest('tr') as HTMLElement).getByText('Draft')).toBeTruthy();
    await user.click(title);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/content/articles/${seed.articleId}`),
    );

    const input = await screen.findByLabelText(/^Title/);
    await user.clear(input);
    await user.type(input, 'Indigo dyeing, step by step');
    await user.click(screen.getByRole('button', { name: 'Add block' }));
    await user.click(await screen.findByRole('menuitem', { name: /Hero/ }));
    const block = document.querySelector('[data-block="blocks.hero"]') as HTMLElement;
    await user.type(within(block).getByLabelText(/^Heading/), 'Deep blue');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Save & publish' }));
    expect(await screen.findByRole('button', { name: 'Published' })).toBeTruthy();
    const entry = await api<{
      data: {
        title: string;
        publicationState: string;
        blocks: Array<{ __component: string; heading: string; __id: string }>;
      };
    }>(base, `/api/content/articles/${seed.articleId}?status=draft`);
    expect(entry.data).toMatchObject({
      title: 'Indigo dyeing, step by step',
      publicationState: 'published',
    });
    expect(entry.data.blocks).toEqual([
      expect.objectContaining({
        __component: 'blocks.hero',
        heading: 'Deep blue',
        __id: expect.any(String),
      }),
    ]);
  });

  it('shows field-level validation errors from the server', async () => {
    const { user } = await renderAdmin('cms', '/content/articles/new');
    await user.click(await screen.findByRole('button', { name: /publish/i }));
    const field = await waitFor(() => {
      const row = document.querySelector('[data-field="title"]') as HTMLElement;
      expect(within(row).getByRole('alert')).toBeTruthy();
      return row;
    });
    expect(field.textContent).toMatch(/required/i);
  });

  it('adds a field in the Content-Type Builder', async () => {
    const { user, base } = await renderAdmin('cms', '/content/builder?type=article');
    expect(await screen.findByRole('heading', { name: 'Article' })).toBeTruthy();
    expect(
      [...document.querySelectorAll('[data-field-row]')].map((row) =>
        row.getAttribute('data-field-row'),
      ),
    ).toEqual(['title', 'body', 'category', 'blocks']);
    await user.click(screen.getByRole('button', { name: 'Add field' }));
    await user.click(await screen.findByRole('button', { name: /^Number/ }));
    await user.type(screen.getByLabelText(/^Name/), 'readingTime');
    await user.click(screen.getByRole('switch', { name: /integer/i }));
    await user.click(screen.getByRole('button', { name: 'Add field' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Saved\. The API/)).toBeTruthy();
    const type = await api<{ fields: Array<{ name: string; type: string; integer?: boolean }> }>(
      base,
      '/admin/content/types/article',
    );
    expect(type.fields.at(-1)).toEqual({ name: 'readingTime', type: 'number', integer: true });
  });

  it('full 2cMS: product pickers use the editor contributed by the bridge', async () => {
    const { user } = await renderAdmin('full', '/content/articles/new');
    const picker = await waitFor(() => {
      const element = document.querySelector(
        '[data-product-picker="products"]',
      ) as HTMLElement | null;
      expect(element).not.toBeNull();
      return element as HTMLElement;
    });
    await user.click(within(picker).getByRole('button', { name: 'Pick products' }));
    await user.click(await screen.findByRole('option', { name: /Adire Scarf/ }));
    expect(await within(picker).findByText('Adire Scarf')).toBeTruthy();
  });
});
