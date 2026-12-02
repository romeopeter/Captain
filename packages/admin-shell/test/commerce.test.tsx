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

describe('commerce views', () => {
  it('lists orders in a dense table and captures a payment from the order page', async () => {
    const seed = inject('seed');
    const { user, router, base } = await renderAdmin('commerce', '/commerce/orders');
    const row = await screen.findByText(`#${seed.orderNumber}`);
    const tr = row.closest('tr') as HTMLElement;
    expect(within(tr).getByText('ada@example.com')).toBeTruthy();
    expect(within(tr).getByText('Authorized')).toBeTruthy();

    await user.click(row);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/commerce/orders/${seed.orderId}`),
    );
    expect(await screen.findByRole('heading', { name: `Order #${seed.orderNumber}` })).toBeTruthy();
    expect(screen.getByText('Adire Scarf')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Capture payment/ }));
    expect(await screen.findByText('Payment captured')).toBeTruthy();
    const order = await api<{ paymentStatus: string }>(
      base,
      `/admin/commerce/orders/${seed.orderId}`,
    );
    expect(order.paymentStatus).toBe('captured');
  });

  it('edits a variant and adjusts stock in slide-over sheets', async () => {
    const seed = inject('seed');
    const { user, base } = await renderAdmin(
      'commerce',
      `/commerce/products/${seed.productId}?tab=commerce.variants`,
    );
    await user.click(await screen.findByRole('button', { name: 'Actions for SCARF-1' }));
    await user.click(await screen.findByRole('menuitem', { name: /Edit details/ }));
    const sheet = await screen.findByRole('dialog', { name: /^Edit / });
    const title = within(sheet).getByLabelText('Title');
    await user.clear(title);
    await user.type(title, 'One size');
    await user.click(within(sheet).getByRole('button', { name: 'Save variant' }));
    expect(await screen.findByText('Variant saved')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await user.click(screen.getByRole('tab', { name: 'Inventory' }));
    await user.click(await screen.findByRole('button', { name: 'Adjust' }));
    const stock = await screen.findByRole('dialog', { name: 'Adjust stock' });
    await user.type(within(stock).getByLabelText('Change'), '5');
    await user.click(within(stock).getByRole('button', { name: 'Update stock' }));
    expect(await screen.findByText('Stock updated')).toBeTruthy();

    const product = await api<{
      variants: Array<{ title: string; inventory: { stockedQuantity: number } }>;
    }>(base, `/admin/commerce/products/${seed.productId}`);
    expect(product.variants[0]).toMatchObject({
      title: 'One size',
      inventory: { stockedQuantity: 11 },
    });
  });
});
