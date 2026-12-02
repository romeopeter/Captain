# @cpt/payment-manual

Manual payments for Captain commerce: bank transfer, cash on delivery, invoices.

```ts
plugins: [manualPayments()]; // authorize at checkout, capture in the admin
plugins: [manualPayments({ autoCapture: true })]; // collected at checkout (point of sale)
```

Checkout confirms the order and commits stock immediately; staff record the money with
`POST /admin/commerce/orders/{id}/capture`. Active only when `modules.commerce` is enabled.
