# P Retail Clothing Management System

A continuation of the existing P Retail Clothing workspace. The project keeps the existing Vite + React + Tailwind CSS + Supabase stack and the existing visual design. It uses the current Supabase organization, authentication, and business tables; it does not recreate or reset the database.

## Technology

- Vite
- React
- Tailwind CSS v4
- Supabase Auth
- Supabase PostgreSQL
- lucide-react icons

## Local setup

Requirements: Node.js 20.19+ or 22.12+.

```bash
npm install
```

Keep your existing `.env` file. This archive intentionally does not include secrets. If setting up a fresh local copy, create `.env` from `.env.example` and set:

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
```

Use only the Supabase publishable key (or legacy anon key). Never put the `service_role` key, a secret key, or the database password in a browser application.

Run locally:

```bash
npm run dev
```

Build for production:

```bash
npm run build
```

## Supabase prerequisites

This application expects the P Retail Clothing schema and existing organization-scoping helpers to be present. It uses these existing operational tables:

- `organizations`
- `roles`
- `user_staff`
- `categories`
- `suppliers`
- `products`
- `inventory`
- `customers`
- `transactions`
- `transaction_items`
- `payments`
- `purchase_orders`
- `purchase_items`
- `stock_adjustments`
- `audit_logs`
- `system_settings`

It also creates/uses `public.system_notifications` for persistent in-app notifications and expects the existing helper functions `public.current_org_id()` and `public.is_org_admin(uuid)`. The notification organization key references `organizations.org_id`. The login requires a Supabase Auth user with an active matching row in `public.user_staff`, including its role and organization relationships. Public signup must remain disabled.

### Apply the workflow migration

Run `supabase/migrations/003_clothing_business_workflows.sql` in the Supabase SQL Editor after the existing Clothing schema and its `current_org_id()` / `is_org_admin()` helper functions are installed. Migration 003 contains the current stock movement RPC as well as the sales, purchasing, catalog, customer, settings, and notification workflows; it can be applied directly to the existing Clothing schema.

- If `002_stock_movement_rpc.sql` has already been applied, do not run it again. Migration 003 replaces that earlier routine with the current version.
- If migration 002 has not been applied, migration 003 is sufficient; it defines the current stock movement routine itself.
- Migration 003 adds `system_notifications`, its indexes and organization foreign key, creates transactional RPC functions, and adds restrictive organization-scope RLS guards over existing organization tables.
- It does not drop, truncate, reset, or seed any existing business table or business records. Back up the project before applying any database migration.

Refresh the Supabase API schema cache if PostgREST does not immediately show the new RPCs (Supabase SQL Editor: `NOTIFY pgrst, 'reload schema';`).

## Implemented modules and workflows

### Authentication and access

- Email/password sign-in and sign-out through Supabase Auth.
- Active `user_staff` profile is required before entering the workspace.
- Organization context comes from the signed-in staff profile.
- Administrator navigation includes all operational and administrative modules.
- Staff navigation is limited to workspace, read-only product/category catalog, inventory operations, customer records, sales, and notifications.
- The write RPCs check the active organization staff profile and enforce Administrator-only operations where applicable. Migration 003 also layers restrictive organization and direct-write role guards over existing RLS policies; table RLS remains required for all reads.

### Catalog and relationships

- Products: create and edit through `save_clothing_product`; product archive through `archive_clothing_product`.
- Editing a product never replaces its existing stock balance.
- Initial stock for a new product is recorded through the stock movement routine and its stock adjustment history.
- Categories: create/edit through `save_clothing_category`.
- Suppliers: create/edit/deactivate through `save_clothing_supplier`.
- Customers: create/edit through `save_clothing_customer`; customer sales history is available from the customer list. Deletion is Administrator-only through `delete_clothing_customer` and is blocked when the customer has transaction history so sales records remain intact.

### Inventory

- Current stock, reorder level, low-stock and out-of-stock views.
- Stock-in and stock-out use `record_clothing_stock_movement`.
- The RPC locks the inventory row, validates quantity, prevents negative balances, records `stock_adjustments`, writes an audit event, and emits low-stock notifications.
- Inventory history reads actual `stock_adjustments` records.

### Purchasing

- Administrators create purchase orders with one or more product lines; supplier purchase history and purchase-order details are viewable from the supplier and purchasing screens.
- Creating an order does not increase stock.
- Receiving a purchase order adds the ordered quantities to inventory, records stock adjustments, updates product cost using a weighted-average method, writes an audit event, and marks the order received in one database transaction.
- Purchase orders can be cancelled by an Administrator before receiving. Received purchase orders cannot be cancelled; use a supplier-return or stock-adjustment workflow instead.

### Sales and payments

- Sales can contain multiple products and an optional customer and discount.
- The database validates product status and available inventory, calculates totals using stored selling prices, locks inventory rows, inserts the transaction, transaction items and payment row, deducts stock, records stock adjustments, and writes audit/notification records atomically.
- Pending transactions reserve/deduct stock. Recording their payment completes the transaction.
- Pending transactions can be cancelled; cancellation restores the stock exactly once.
- Paid transactions can be refunded by an Administrator; the database marks payment/transaction refunded and restores stock exactly once.
- **This app does not connect to a payment processor.** Recording a Cash/Card/E-Wallet method is an internal record only. A real card/e-wallet charge is not initiated. A refund RPC updates the sales and stock records but does not move money; process the actual money refund separately through the provider or store cash procedure.

### Reports, data management, notifications, settings

- Dashboard metrics and charts are derived from Supabase records loaded for the signed-in organization.
- Reports use transaction, transaction-item, purchase-order, and stock-movement records with period/date filtering and CSV export. Product net sales allocate the transaction discount proportionally across transaction lines.
- Data Management includes operational record counts and an Administrator-only audit-log view/export.
- Notifications persist in `system_notifications`; live low-stock alerts are derived from current inventory as a fallback.
- Company, store and appearance preferences persist to `system_settings` using an Administrator-only RPC.

## RPC functions added by migration 003

- `record_clothing_stock_movement`
- `save_clothing_product`
- `save_clothing_category`
- `save_clothing_supplier`
- `archive_clothing_product`
- `save_clothing_customer`
- `delete_clothing_customer`
- `save_clothing_settings`
- `create_clothing_sale`
- `record_clothing_payment`
- `cancel_clothing_sale`
- `refund_clothing_sale`
- `create_clothing_purchase_order`
- `receive_clothing_purchase_order`
- `cancel_clothing_purchase_order`

Each function is granted to `authenticated`, revoked from `PUBLIC`, and performs its own authentication, organization, and (where required) role checks. Do not expose a service key in the browser.

## Important operational notes

- Never run a schema reset or sample-data seed against the existing Clothing database.
- Back up the Supabase project before applying any database migration.
- Existing permissive SELECT policies and grants must still allow the intended organization-scoped reads. Migration 003 restricts cross-organization access and direct browser writes; operational Staff writes use role-checked RPCs. Test with both an Administrator and a Staff account; the app cannot replace database-level RLS.
- Test with non-production products/customers and small quantities before recording actual sales or purchases.
- Check foreign-key constraints before deleting referenced customers or products. Product archival is preferred to deletion because transaction history must remain intact.
- Use the same organization and auth profile already assigned to P Retail Clothing. Do not change Super Admin, Data Warehouse, or other organization data from this project.

## End-to-end verification checklist

After applying migration 003 and installing dependencies, test all of the following in the actual Supabase project:

1. Sign in as the existing Clothing Administrator and as a non-admin Staff account.
2. Confirm each account sees only its permitted navigation and records from its own organization.
3. Create/edit/archive a product; confirm an edit does not change current stock.
4. Create/edit a category and supplier; create/edit a customer.
5. Stock in and stock out; confirm stock-out cannot exceed available stock and history/audit entries are written.
6. Create a purchase order; confirm stock stays unchanged until Receive; receive it once and confirm duplicate receiving is blocked.
7. Create a paid sale and a pending sale; confirm correct totals, payment rows, and inventory deductions.
8. Record payment for a pending sale; cancel another pending sale and confirm inventory is restored.
9. Refund a completed sale as Admin; confirm the stock is restored and the payment/transaction statuses are refunded. Handle the real-world cash/card refund separately.
10. Confirm reports, dashboard metrics, notifications, settings and CSV exports reflect actual rows.
11. Verify Admin-only RPCs fail when invoked by Staff, even if a user manually calls them from the browser console.
12. Run `npm run build`, and check desktop, tablet, mobile, and dark mode.

A successful local build and these live Supabase checks are the release gate. The implementation cannot be called production-certified until these tests pass on the user's own Supabase project.
