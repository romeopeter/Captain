# @cpt/payment-paystack

[Paystack](https://paystack.com) for Captain commerce: hosted checkout, verification, refunds and
signed webhooks.

```ts
plugins: [
  paystackPayments({
    secretKey: process.env.PAYSTACK_SECRET_KEY,       // required
    callbackUrl: process.env.PAYSTACK_CALLBACK_URL,   // default return URL (checkout can override)
    currencies: ['NGN', 'USD'],                       // what your Paystack account accepts
  }),
],
```

Flow:

1. `POST /store/checkout` with `provider: "paystack"` returns `payment.redirectUrl` (Paystack's
   hosted page). The order is `pending` with stock reserved.
2. Paystack calls `POST /store/payment-providers/paystack/webhook` (set this URL in the Paystack
   dashboard). The `x-paystack-signature` HMAC-SHA512 is verified, and `charge.success` captures
   the payment and confirms the order after checking the amount.
3. When the shopper returns, the storefront may call `POST /store/orders/{id}/payment/verify`
   (`transaction/verify`), which covers delayed webhooks.

Refunds: `POST /admin/commerce/orders/{id}/refund` (Paystack `refund` API). Amounts are passed in
subunits (kobo), which is Captain's native money format.
