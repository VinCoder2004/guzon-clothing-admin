# P Retail Clothing — implementation and verification status

This archive is the completion pass for the uploaded `pretail-clothing-progress-v4` project. It preserves the existing Vite + React + Tailwind CSS + Supabase stack and the established UI direction. It does not recreate or reset the user's Supabase project.

## Working features implemented in source

- Supabase Auth email/password sign-in and sign-out, with an active `user_staff` profile and organization gate.
- Organization-scoped data reads for products, categories, suppliers, customers, inventory, transaction history, purchase orders, audit records, settings, and notifications.
- Admin/Staff navigation separation. Staff can work in the permitted operational screens; Admin-only catalog administration, supplier/purchasing administration, reports, audit management, and settings are hidden from Staff.
- Product create/edit/archive through RPCs. Editing preserves stock; opening stock for a new product is recorded as a stock movement.
- Category and supplier create/edit/deactivate through Admin-checked RPCs, with duplicate-name safeguards.
- Customer create/edit and customer sales history; Admin deletion is blocked for customers with transaction history.
- Inventory stock-in, stock-out, and directional stock adjustments with required reasons, row locking, no-negative-stock checks, stock history, audit entries, and low-stock notifications.
- Purchase orders with multiple lines, details view, supplier purchasing history, receive-once behavior, cancellation before receiving, atomic inventory increase on receipt, and weighted-average cost update.
- Multi-line sales using authoritative database prices and totals, optional customer/discount, paid or pending payment, stock deduction, payment capture, pending cancellation with stock reversal, and Admin-only full refund/restock.
- Database-derived dashboard and reports; report net sales allocate order-level discounts proportionally across product lines. Purchasing and stock movement summaries and CSV export are available.
- Persistent notification read state, derived low/out-of-stock alert fallback, company/store/appearance settings in `system_settings`, and Admin-only audit-log view/export.
- Data table pagination, responsive navigation/layout, dark-mode styling, and a top-bar status indicator that reflects refresh/loading errors.
- No fake business records or local data fallback is used for operational records. `sessionStorage` is only used to remember the current navigation page/tab, not business data.

## Database migration required

Run `supabase/migrations/003_clothing_business_workflows.sql` in Supabase SQL Editor after confirming the existing Clothing schema and helpers `public.current_org_id()` and `public.is_org_admin(uuid)` are present. This migration:

- Adds `system_notifications` with indexes, RLS and an organization foreign key.
- Creates/replaces the RPCs used by product/category/supplier/customer maintenance, inventory movement, sales, payment capture, refunds/cancellation, purchase orders/receiving, and settings.
- Adds restrictive organization-scope RLS guards to protect existing tables from older permissive cross-organization policies.
- Adds restrictive Admin-only guards for direct browser writes to administrative and transactional tables; staff operational changes use the validated SECURITY DEFINER RPCs.
- Does not drop, truncate, reset, or seed existing business tables or records.

Migration 003 defines the current `record_clothing_stock_movement` routine itself. If migration 002 was previously applied, do not rerun it; migration 003 replaces its earlier routine. If 002 was not applied, 003 alone contains the current stock-movement implementation.

## Verification performed in this environment

- Extracted and inspected the user-uploaded v4 ZIP.
- Checked all React/JSX source files with the available TypeScript JSX parser; no syntax diagnostics were reported after the final code changes.
- Checked that every RPC called by the frontend has a matching function in migration 003 and that the supplied argument names match the SQL parameter names.
- Statically reviewed the migration for function ordering, organization checks, role checks, inventory locking, transaction atomicity, cancellation/refund guards, restrictive role policies, and non-destructive migration behavior.
- Checked the archive contents and source for placeholder/demo operational records.

## Verification that still must happen in the user's Supabase environment

A live Supabase database/session and npm dependency installation were not available in this environment. Therefore, the migration has **not** been executed against the user's live project, and a real sign-in, RLS, workflow integration test or Vite production build cannot truthfully be certified here. After applying migration 003, install packages and run `npm run build`, then follow the end-to-end checklist in `README.md` using non-production test records and both Admin and Staff accounts. Do not process real sales or purchase receipts until those checks pass.

## Operational boundaries

- Payment method/status recording is not a payment processor integration. The app does not charge cards, banks or e-wallets.
- A full refund marks the payment/transaction refunded and restores all sold quantities to inventory; it does not move money. Process the real money refund separately through the actual provider/store procedure.
- Receiving a purchase order is an all-lines operation; partial receiving is not implemented because the existing schema does not contain received-quantity fields.
- Existing SELECT policies and grants must still allow the intended organization-scoped reads. Migration 003 layers restrictive organization guards over prior policies and Admin-only restrictive guards over direct browser writes. Staff operational write workflows run through the validated SECURITY DEFINER RPCs.
- Test using non-production records before live retail use.
