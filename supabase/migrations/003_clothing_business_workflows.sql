-- P Retail Clothing: atomic sales, purchases, notifications, and safe reversals.
-- Non-destructive migration. Run after 002_stock_movement_rpc.sql.
-- This migration adds only system_notifications and RPC functions; it does not
-- reset, truncate, or overwrite existing business records.

begin;

create table if not exists public.system_notifications (
  notification_id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  user_id uuid null references auth.users(id) on delete set null,
  title text not null,
  message text not null,
  category text not null default 'General',
  entity_id uuid null,
  read_at timestamptz null,
  created_at timestamptz not null default now()
);

create index if not exists system_notifications_org_created_idx
  on public.system_notifications (org_id, created_at desc);

create index if not exists system_notifications_unread_idx
  on public.system_notifications (org_id, read_at)
  where read_at is null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.system_notifications'::regclass
       and conname = 'system_notifications_org_id_fkey'
  ) then
    alter table public.system_notifications
      add constraint system_notifications_org_id_fkey
      foreign key (org_id) references public.organizations(org_id) on delete cascade;
  end if;
end;
$$;

alter table public.system_notifications enable row level security;

drop policy if exists system_notifications_select_org on public.system_notifications;
create policy system_notifications_select_org
  on public.system_notifications for select to authenticated
  using (org_id = public.current_org_id());

drop policy if exists system_notifications_insert_org on public.system_notifications;
create policy system_notifications_insert_org
  on public.system_notifications for insert to authenticated
  with check (
    org_id = public.current_org_id()
    and (user_id is null or user_id = auth.uid())
  );

drop policy if exists system_notifications_update_org on public.system_notifications;
create policy system_notifications_update_org
  on public.system_notifications for update to authenticated
  using (org_id = public.current_org_id())
  with check (org_id = public.current_org_id());

revoke all on public.system_notifications from anon, authenticated;
grant select on public.system_notifications to authenticated;
grant update (read_at) on public.system_notifications to authenticated;


-- Replace the v2 stock movement routine so the latest movement also emits
-- a persistent low-stock notification. Keeps the same RPC contract as v2.
create or replace function public.record_clothing_stock_movement(
  p_product_id uuid,
  p_adjustment_type text,
  p_quantity integer,
  p_reason text,
  p_reference text default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_current_stock integer;
  v_new_stock integer;
  v_reorder integer;
  v_product_name text;
  v_adjustment_id uuid;
begin
  if v_user_id is null or v_org_id is null then raise exception 'Authentication required'; end if;
  if p_adjustment_type not in ('increase', 'decrease') then raise exception 'Invalid stock movement type'; end if;
  if p_quantity is null or p_quantity <= 0 then raise exception 'Quantity must be a positive whole number'; end if;
  if nullif(trim(coalesce(p_reason, '')), '') is null then raise exception 'A reason is required'; end if;

  if not exists (
    select 1 from public.user_staff
     where user_id = v_user_id and org_id = v_org_id and account_status = 'active'
  ) then raise exception 'Active organization staff profile required'; end if;

  select product_name into v_product_name
    from public.products
   where product_id = p_product_id and org_id = v_org_id
     and coalesce(status, 'active') = 'active'
   for share;
  if not found then raise exception 'Product not found in your organization or is inactive'; end if;

  insert into public.inventory (product_id, current_stock, reorder_level, updated_at)
  values (p_product_id, 0, 0, now())
  on conflict (product_id) do nothing;

  select current_stock, reorder_level
    into v_current_stock, v_reorder
    from public.inventory
   where product_id = p_product_id
   for update;

  if p_adjustment_type = 'increase' then
    v_new_stock := coalesce(v_current_stock, 0) + p_quantity;
  else
    if coalesce(v_current_stock, 0) < p_quantity then
      raise exception 'Insufficient stock. Current stock: %', coalesce(v_current_stock, 0);
    end if;
    v_new_stock := v_current_stock - p_quantity;
  end if;

  update public.inventory set current_stock = v_new_stock, updated_at = now()
   where product_id = p_product_id;

  insert into public.stock_adjustments (
    product_id, user_id, adjustment_type, quantity, reason, adjustment_date, reference, notes
  ) values (
    p_product_id, v_user_id, p_adjustment_type, p_quantity, trim(p_reason), now(),
    nullif(trim(coalesce(p_reference, '')), ''), nullif(trim(coalesce(p_notes, '')), '')
  ) returning adjustment_id into v_adjustment_id;

  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (
    v_user_id,
    case when p_adjustment_type = 'increase' then 'STOCK_IN' else 'STOCK_OUT' end,
    'Inventory', p_product_id,
    jsonb_build_object('adjustment_id', v_adjustment_id, 'quantity', p_quantity,
      'previous_stock', v_current_stock, 'new_stock', v_new_stock, 'reason', trim(p_reason)),
    now()
  );

  if v_new_stock <= coalesce(v_reorder, 0) and not exists (
    select 1 from public.system_notifications n
     where n.org_id = v_org_id and n.entity_id = p_product_id
       and n.category = 'Inventory' and n.read_at is null
  ) then
    insert into public.system_notifications (org_id, user_id, title, message, category, entity_id)
    values (
      v_org_id, null,
      case when v_new_stock = 0 then 'Product out of stock' else 'Product at reorder level' end,
      v_product_name || ' now has ' || v_new_stock || ' unit(s) remaining.',
      'Inventory', p_product_id
    );
  elsif v_new_stock > coalesce(v_reorder, 0) then
    update public.system_notifications set read_at = now()
     where org_id = v_org_id and entity_id = p_product_id
       and category = 'Inventory' and read_at is null;
  end if;

  return jsonb_build_object(
    'adjustment_id', v_adjustment_id, 'current_stock', v_new_stock,
    'adjustment_type', p_adjustment_type, 'quantity', p_quantity
  );
end;
$$;

-- Save a product and its inventory control row atomically. Stock is never
-- overwritten during an edit; opening stock is recorded through the movement RPC.
create or replace function public.save_clothing_product(
  p_product_id uuid,
  p_sku text,
  p_product_name text,
  p_category_id uuid,
  p_supplier_id uuid,
  p_size text,
  p_color text,
  p_cost_price numeric,
  p_selling_price numeric,
  p_description text,
  p_status text,
  p_reorder_level integer,
  p_initial_stock integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_product_id uuid := p_product_id;
  v_existing_stock integer;
begin
  if v_user_id is null or v_org_id is null then raise exception 'Authentication required'; end if;
  if not exists (
    select 1 from public.user_staff
     where user_id = v_user_id and org_id = v_org_id and account_status = 'active'
  ) then raise exception 'Active organization staff profile required'; end if;
  if not public.is_org_admin(v_org_id) then raise exception 'Only an organization administrator can manage products'; end if;

  if nullif(trim(coalesce(p_sku, '')), '') is null
     or nullif(trim(coalesce(p_product_name, '')), '') is null then
    raise exception 'SKU and product name are required';
  end if;
  if coalesce(p_cost_price, -1) < 0 or coalesce(p_selling_price, -1) < 0 then
    raise exception 'Product prices must be non-negative';
  end if;
  if coalesce(p_reorder_level, -1) < 0 or coalesce(p_initial_stock, -1) < 0 then
    raise exception 'Stock and reorder levels must be non-negative whole numbers';
  end if;
  if exists (
    select 1 from public.products p
     where p.org_id = v_org_id and upper(p.sku) = upper(trim(p_sku))
       and p.product_id is distinct from p_product_id
  ) then raise exception 'SKU is already used by another product in this organization'; end if;
  if p_status is null or p_status not in ('active', 'inactive', 'discontinued') then
    raise exception 'Invalid product status';
  end if;
  if p_product_id is null and coalesce(p_initial_stock, 0) > 0 and p_status <> 'active' then
    raise exception 'Opening stock can only be recorded for an active product';
  end if;
  if p_product_id is not null and coalesce(p_initial_stock, 0) <> 0 then
    raise exception 'Opening stock can only be entered when a product is first created; use Inventory for later movements';
  end if;

  if p_category_id is not null and not exists (
    select 1 from public.categories c where c.category_id = p_category_id and c.org_id = v_org_id
  ) then raise exception 'Selected category does not belong to this organization'; end if;
  if p_supplier_id is not null and not exists (
    select 1 from public.suppliers s where s.supplier_id = p_supplier_id and s.org_id = v_org_id
  ) then raise exception 'Selected supplier does not belong to this organization'; end if;

  if v_product_id is null then
    insert into public.products (
      org_id, category_id, supplier_id, sku, product_name, size, color,
      cost_price, selling_price, description, status
    ) values (
      v_org_id, p_category_id, p_supplier_id, upper(trim(p_sku)), trim(p_product_name),
      nullif(trim(coalesce(p_size, '')), ''), nullif(trim(coalesce(p_color, '')), ''),
      p_cost_price, p_selling_price, nullif(trim(coalesce(p_description, '')), ''), p_status
    ) returning product_id into v_product_id;

    insert into public.inventory (product_id, current_stock, reorder_level, updated_at)
    values (v_product_id, 0, p_reorder_level, now());

    if p_initial_stock > 0 then
      perform public.record_clothing_stock_movement(
        v_product_id, 'increase', p_initial_stock, 'Opening stock',
        'Initial product setup', 'Opening balance entered during product creation'
      );
    end if;

    insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
    values (v_user_id, 'PRODUCT_CREATED', 'Products', v_product_id,
      jsonb_build_object('sku', upper(trim(p_sku)), 'initial_stock', p_initial_stock), now());
  else
    perform 1 from public.products p
     where p.product_id = v_product_id and p.org_id = v_org_id
     for update;
    if not found then raise exception 'Product not found in this organization'; end if;

    update public.products set
      category_id = p_category_id,
      supplier_id = p_supplier_id,
      sku = upper(trim(p_sku)),
      product_name = trim(p_product_name),
      size = nullif(trim(coalesce(p_size, '')), ''),
      color = nullif(trim(coalesce(p_color, '')), ''),
      cost_price = p_cost_price,
      selling_price = p_selling_price,
      description = nullif(trim(coalesce(p_description, '')), ''),
      status = p_status
     where product_id = v_product_id and org_id = v_org_id;

    select current_stock into v_existing_stock
      from public.inventory where product_id = v_product_id for update;
    if found then
      update public.inventory set reorder_level = p_reorder_level, updated_at = now()
       where product_id = v_product_id;
    else
      insert into public.inventory (product_id, current_stock, reorder_level, updated_at)
      values (v_product_id, 0, p_reorder_level, now());
    end if;

    insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
    values (v_user_id, 'PRODUCT_UPDATED', 'Products', v_product_id,
      jsonb_build_object('sku', upper(trim(p_sku)), 'stock_preserved', true), now());
  end if;

  return jsonb_build_object('product_id', v_product_id, 'sku', upper(trim(p_sku)));
end;
$$;

-- Create a sale and deduct inventory in the same database transaction.
create or replace function public.create_clothing_sale(
  p_customer_id uuid,
  p_items jsonb,
  p_discount numeric default 0,
  p_payment_method text default 'Cash',
  p_payment_status text default 'paid',
  p_reference_number text default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_transaction_id uuid;
  v_subtotal numeric(14,2) := 0;
  v_discount numeric(14,2) := coalesce(p_discount, 0);
  v_total numeric(14,2);
  v_payment_status text := lower(coalesce(p_payment_status, 'paid'));
  v_item record;
  v_product_price numeric(14,2);
  v_product_name text;
  v_stock integer;
  v_reorder integer;
  v_new_stock integer;
  v_line_subtotal numeric(14,2);
  v_reference text;
begin
  if v_user_id is null or v_org_id is null then
    raise exception 'An authenticated organization staff account is required';
  end if;

  if not exists (
    select 1 from public.user_staff
    where user_id = v_user_id and org_id = v_org_id and account_status = 'active'
  ) then
    raise exception 'An active staff profile in this organization is required';
  end if;

  if p_customer_id is not null and not exists (
    select 1 from public.customers
    where customer_id = p_customer_id and org_id = v_org_id
  ) then
    raise exception 'Customer does not belong to this organization';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'At least one sale item is required';
  end if;

  if v_discount < 0 then
    raise exception 'Discount cannot be negative';
  end if;

  if v_payment_status not in ('paid', 'pending') then
    raise exception 'Payment status must be paid or pending';
  end if;

  if nullif(trim(coalesce(p_payment_method, '')), '') is null then
    raise exception 'Payment method is required';
  end if;

  -- Aggregate repeated product rows and lock inventory in UUID order to avoid deadlocks.
  for v_item in
    select x.product_id, sum(x.quantity)::integer as quantity
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer)
    group by x.product_id
    order by x.product_id
  loop
    if v_item.product_id is null or v_item.quantity is null or v_item.quantity <= 0 then
      raise exception 'Every sale line needs a product and a positive whole-number quantity';
    end if;

    select p.selling_price, p.product_name
      into v_product_price, v_product_name
      from public.products p
     where p.product_id = v_item.product_id
       and p.org_id = v_org_id
       and coalesce(p.status, 'active') = 'active'
     for share;

    if not found then
      raise exception 'A selected product is inactive or does not belong to this organization';
    end if;

    insert into public.inventory (product_id, current_stock, reorder_level, updated_at)
    values (v_item.product_id, 0, 0, now())
    on conflict (product_id) do nothing;

    select current_stock, reorder_level
      into v_stock, v_reorder
      from public.inventory
     where product_id = v_item.product_id
     for update;

    if coalesce(v_stock, 0) < v_item.quantity then
      raise exception 'Insufficient stock for %. Available: %, requested: %',
        v_product_name, coalesce(v_stock, 0), v_item.quantity;
    end if;

    v_subtotal := v_subtotal + (v_product_price * v_item.quantity);
  end loop;

  if v_discount > v_subtotal then
    raise exception 'Discount cannot exceed the sale subtotal';
  end if;

  v_total := v_subtotal - v_discount;
  v_reference := coalesce(
    nullif(trim(coalesce(p_reference_number, '')), ''),
    'TXN-' || to_char(now(), 'YYMMDD-HH24MISS') || '-' || upper(substr(gen_random_uuid()::text, 1, 4))
  );

  insert into public.transactions (
    org_id, customer_id, user_id, txn_datetime, subtotal, discount,
    total_amount, status
  )
  values (
    v_org_id, p_customer_id, v_user_id, now(), v_subtotal, v_discount,
    v_total, case when v_payment_status = 'paid' then 'completed' else 'pending' end
  )
  returning transaction_id into v_transaction_id;

  for v_item in
    select x.product_id, sum(x.quantity)::integer as quantity
    from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer)
    group by x.product_id
    order by x.product_id
  loop
    select p.selling_price, p.product_name
      into v_product_price, v_product_name
      from public.products p
     where p.product_id = v_item.product_id
       and p.org_id = v_org_id
       and coalesce(p.status, 'active') = 'active';

    v_line_subtotal := v_product_price * v_item.quantity;

    insert into public.transaction_items (
      transaction_id, product_id, quantity, unit_price, subtotal
    ) values (
      v_transaction_id, v_item.product_id, v_item.quantity, v_product_price, v_line_subtotal
    );

    update public.inventory
       set current_stock = current_stock - v_item.quantity,
           updated_at = now()
     where product_id = v_item.product_id
     returning current_stock, reorder_level into v_new_stock, v_reorder;

    insert into public.stock_adjustments (
      product_id, user_id, adjustment_type, quantity, reason,
      adjustment_date, reference, notes
    ) values (
      v_item.product_id, v_user_id, 'decrease', v_item.quantity,
      'Sale', now(), v_reference, 'Transaction ' || v_transaction_id::text
    );

    if v_new_stock <= coalesce(v_reorder, 0) and not exists (
      select 1 from public.system_notifications n
       where n.org_id = v_org_id and n.entity_id = v_item.product_id
         and n.category = 'Inventory' and n.read_at is null
    ) then
      insert into public.system_notifications (org_id, user_id, title, message, category, entity_id)
      values (
        v_org_id, null, 'Low stock after sale',
        v_product_name || ' now has ' || v_new_stock || ' unit(s) remaining.',
        'Inventory', v_item.product_id
      );
    end if;
  end loop;

  insert into public.payments (
    transaction_id, payment_method, amount, payment_status, payment_date, reference_number
  ) values (
    v_transaction_id, trim(p_payment_method), v_total, v_payment_status, now(),
    coalesce(nullif(trim(coalesce(p_reference_number, '')), ''), v_reference)
  );

  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (
    v_user_id, 'SALE_CREATED', 'Sales', v_transaction_id,
    jsonb_build_object(
      'reference', v_reference,
      'subtotal', v_subtotal,
      'discount', v_discount,
      'total', v_total,
      'payment_status', v_payment_status,
      'notes', nullif(trim(coalesce(p_notes, '')), '')
    ), now()
  );

  insert into public.system_notifications (org_id, user_id, title, message, category, entity_id)
  values (
    v_org_id, null, 'New sale recorded',
    'Sale ' || v_reference || ' was recorded for ' || to_char(v_total, 'FM999,999,990.00') || '.',
    'Sales', v_transaction_id
  );

  return jsonb_build_object(
    'transaction_id', v_transaction_id,
    'reference_number', v_reference,
    'subtotal', v_subtotal,
    'discount', v_discount,
    'total_amount', v_total,
    'status', case when v_payment_status = 'paid' then 'completed' else 'pending' end
  );
end;
$$;

-- Cancel only unpaid/pending sales. Paid transactions must use the refund workflow.
create or replace function public.cancel_clothing_sale(
  p_transaction_id uuid,
  p_reason text default 'Cancelled'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_status text;
  v_payment_status text;
  v_item record;
  v_before integer;
  v_after integer;
  v_reorder integer;
begin
  if v_user_id is null or v_org_id is null then
    raise exception 'Authentication required';
  end if;
  if not exists (
    select 1 from public.user_staff
     where user_id = v_user_id and org_id = v_org_id and account_status = 'active'
  ) then raise exception 'Active organization staff profile required'; end if;

  select t.status, p.payment_status
    into v_status, v_payment_status
    from public.transactions t
    left join public.payments p on p.transaction_id = t.transaction_id
   where t.transaction_id = p_transaction_id
     and t.org_id = v_org_id
   for update of t;

  if not found then raise exception 'Transaction not found in this organization'; end if;
  if lower(coalesce(v_status, '')) in ('cancelled', 'refunded') then
    raise exception 'Transaction is already cancelled or refunded';
  end if;
  if lower(coalesce(v_status, '')) <> 'pending' then
    raise exception 'Only pending transactions can be cancelled';
  end if;
  if lower(coalesce(v_payment_status, 'pending')) = 'paid' then
    raise exception 'Paid transactions must use the refund workflow';
  end if;

  for v_item in
    select product_id, quantity
      from public.transaction_items
     where transaction_id = p_transaction_id
     order by product_id
  loop
    select current_stock, reorder_level into v_before, v_reorder
      from public.inventory
     where product_id = v_item.product_id
     for update;

    if not found then
      insert into public.inventory (product_id, current_stock, reorder_level, updated_at)
      values (v_item.product_id, 0, 0, now())
      on conflict (product_id) do nothing;
      select current_stock, reorder_level into v_before, v_reorder from public.inventory
       where product_id = v_item.product_id for update;
    end if;

    v_after := coalesce(v_before, 0) + v_item.quantity;

    update public.inventory
       set current_stock = v_after, updated_at = now()
     where product_id = v_item.product_id;

    if v_after > coalesce(v_reorder, 0) then
      update public.system_notifications set read_at = now()
       where org_id = v_org_id and entity_id = v_item.product_id
         and category = 'Inventory' and read_at is null;
    end if;

    insert into public.stock_adjustments (
      product_id, user_id, adjustment_type, quantity, reason,
      adjustment_date, reference, notes
    ) values (
      v_item.product_id, v_user_id, 'increase', v_item.quantity,
      'Cancelled sale reversal: ' || coalesce(nullif(trim(p_reason), ''), 'Cancelled'),
      now(), p_transaction_id::text, 'Automatic stock reversal'
    );
  end loop;

  update public.transactions set status = 'cancelled'
   where transaction_id = p_transaction_id and org_id = v_org_id;

  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (
    v_user_id, 'SALE_CANCELLED', 'Sales', p_transaction_id,
    jsonb_build_object('reason', p_reason, 'stock_reversed', true), now()
  );

  insert into public.system_notifications (org_id, user_id, title, message, category, entity_id)
  values (v_org_id, null, 'Sale cancelled', 'A pending sale was cancelled and its stock was restored.', 'Sales', p_transaction_id);

  return jsonb_build_object('transaction_id', p_transaction_id, 'status', 'cancelled', 'stock_reversed', true);
end;
$$;

-- Refund a paid sale and return its items to available inventory exactly once.
create or replace function public.refund_clothing_sale(
  p_transaction_id uuid,
  p_reason text default 'Refund'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_status text;
  v_payment_status text;
  v_item record;
  v_before integer;
  v_after integer;
  v_reorder integer;
begin
  if v_user_id is null or v_org_id is null then
    raise exception 'Authentication required';
  end if;
  if not exists (
    select 1 from public.user_staff
     where user_id = v_user_id and org_id = v_org_id and account_status = 'active'
  ) then raise exception 'Active organization staff profile required'; end if;
  if not public.is_org_admin(v_org_id) then raise exception 'Only an organization administrator can refund paid sales'; end if;

  select t.status, p.payment_status
    into v_status, v_payment_status
    from public.transactions t
    left join public.payments p on p.transaction_id = t.transaction_id
   where t.transaction_id = p_transaction_id
     and t.org_id = v_org_id
   for update of t;

  if not found then raise exception 'Transaction not found in this organization'; end if;
  if lower(coalesce(v_status, '')) in ('cancelled', 'refunded') then
    raise exception 'Transaction is already cancelled or refunded';
  end if;
  if lower(coalesce(v_status, '')) <> 'completed' then
    raise exception 'Only completed transactions can be refunded';
  end if;
  if lower(coalesce(v_payment_status, '')) <> 'paid' then
    raise exception 'Only paid transactions can be refunded';
  end if;

  for v_item in
    select product_id, quantity
      from public.transaction_items
     where transaction_id = p_transaction_id
     order by product_id
  loop
    select current_stock, reorder_level into v_before, v_reorder
      from public.inventory
     where product_id = v_item.product_id
     for update;

    if not found then
      insert into public.inventory (product_id, current_stock, reorder_level, updated_at)
      values (v_item.product_id, 0, 0, now())
      on conflict (product_id) do nothing;
      select current_stock, reorder_level into v_before, v_reorder from public.inventory
       where product_id = v_item.product_id for update;
    end if;

    v_after := coalesce(v_before, 0) + v_item.quantity;
    update public.inventory set current_stock = v_after, updated_at = now()
     where product_id = v_item.product_id;

    if v_after > coalesce(v_reorder, 0) then
      update public.system_notifications set read_at = now()
       where org_id = v_org_id and entity_id = v_item.product_id
         and category = 'Inventory' and read_at is null;
    end if;

    insert into public.stock_adjustments (
      product_id, user_id, adjustment_type, quantity, reason,
      adjustment_date, reference, notes
    ) values (
      v_item.product_id, v_user_id, 'increase', v_item.quantity,
      'Refund restock: ' || coalesce(nullif(trim(p_reason), ''), 'Refund'),
      now(), p_transaction_id::text, 'Automatic stock reversal for refunded sale'
    );
  end loop;

  update public.payments set payment_status = 'refunded'
   where transaction_id = p_transaction_id;
  update public.transactions set status = 'refunded'
   where transaction_id = p_transaction_id and org_id = v_org_id;

  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (
    v_user_id, 'SALE_REFUNDED', 'Sales', p_transaction_id,
    jsonb_build_object('reason', p_reason, 'stock_reversed', true), now()
  );

  insert into public.system_notifications (org_id, user_id, title, message, category, entity_id)
  values (v_org_id, null, 'Sale refunded', 'A paid sale was refunded and its stock was restored.', 'Sales', p_transaction_id);

  return jsonb_build_object('transaction_id', p_transaction_id, 'status', 'refunded', 'stock_reversed', true);
end;
$$;

-- Create a purchase order. Inventory is not changed until receiving is confirmed.
create or replace function public.create_clothing_purchase_order(
  p_supplier_id uuid,
  p_expected_date date,
  p_reference_number text,
  p_notes text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_purchase_id uuid;
  v_reference text;
  v_total numeric(14,2) := 0;
  v_item record;
begin
  if v_user_id is null or v_org_id is null then
    raise exception 'Authentication required';
  end if;

  if not exists (
    select 1 from public.user_staff
    where user_id = v_user_id and org_id = v_org_id and account_status = 'active'
  ) then
    raise exception 'Active organization staff profile required';
  end if;
  if not public.is_org_admin(v_org_id) then
    raise exception 'Only an organization administrator can create purchase orders';
  end if;

  if not exists (
    select 1 from public.suppliers
    where supplier_id = p_supplier_id and org_id = v_org_id and coalesce(status, 'active') = 'active'
  ) then
    raise exception 'Select an active supplier in this organization';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'At least one purchase order line is required';
  end if;

  for v_item in
    select x.product_id, sum(x.quantity)::integer as quantity,
           min(x.unit_cost)::numeric(14,2) as unit_cost,
           max(x.unit_cost)::numeric(14,2) as max_unit_cost
      from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, unit_cost numeric)
     group by x.product_id
     order by x.product_id
  loop
    if v_item.product_id is null or v_item.quantity is null or v_item.quantity <= 0
       or v_item.unit_cost is null or v_item.unit_cost < 0 then
      raise exception 'Each purchase line needs a product, positive quantity, and non-negative unit cost';
    end if;
    if v_item.unit_cost <> v_item.max_unit_cost then
      raise exception 'Duplicate product lines must use the same unit cost';
    end if;
    if not exists (
      select 1 from public.products
       where product_id = v_item.product_id and org_id = v_org_id
         and coalesce(status, 'active') = 'active'
    ) then
      raise exception 'A selected product is inactive or does not belong to this organization';
    end if;
    v_total := v_total + (v_item.quantity * v_item.unit_cost);
  end loop;

  v_reference := coalesce(
    nullif(trim(coalesce(p_reference_number, '')), ''),
    'PO-' || to_char(now(), 'YYMMDD-HH24MISS') || '-' || upper(substr(gen_random_uuid()::text, 1, 4))
  );
  if exists (
    select 1 from public.purchase_orders po
     where po.org_id = v_org_id and lower(po.reference_number) = lower(v_reference)
  ) then raise exception 'Purchase order reference already exists in this organization'; end if;

  insert into public.purchase_orders (
    org_id, supplier_id, user_id, purchase_date, expected_date,
    status, total_cost, reference_number
  )
  values (
    v_org_id, p_supplier_id, v_user_id, current_date, p_expected_date,
    'pending', v_total, v_reference
  )
  returning purchase_id into v_purchase_id;

  for v_item in
    select x.product_id, sum(x.quantity)::integer as quantity,
           min(x.unit_cost)::numeric(14,2) as unit_cost
      from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, unit_cost numeric)
     group by x.product_id
     order by x.product_id
  loop
    insert into public.purchase_items (purchase_id, product_id, quantity, unit_cost, subtotal)
    values (v_purchase_id, v_item.product_id, v_item.quantity, v_item.unit_cost, v_item.quantity * v_item.unit_cost);
  end loop;

  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (
    v_user_id, 'PURCHASE_ORDER_CREATED', 'Purchasing', v_purchase_id,
    jsonb_build_object('reference', v_reference, 'total_cost', v_total, 'status', 'pending',
      'notes', nullif(trim(coalesce(p_notes, '')), '')), now()
  );

  insert into public.system_notifications (org_id, user_id, title, message, category, entity_id)
  values (v_org_id, null, 'Purchase order created', 'Purchase order ' || v_reference || ' is awaiting receiving.', 'Purchasing', v_purchase_id);

  return jsonb_build_object('purchase_id', v_purchase_id, 'reference_number', v_reference, 'total_cost', v_total, 'status', 'pending');
end;
$$;

-- Receive all outstanding items for a purchase order. Stock changes are atomic.
create or replace function public.receive_clothing_purchase_order(
  p_purchase_id uuid,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_status text;
  v_item record;
  v_before integer;
  v_after integer;
  v_reorder integer;
  v_old_cost numeric(14,2);
  v_new_cost numeric(14,2);
  v_received_count integer := 0;
begin
  if v_user_id is null or v_org_id is null then
    raise exception 'Authentication required';
  end if;
  if not exists (
    select 1 from public.user_staff
     where user_id = v_user_id and org_id = v_org_id and account_status = 'active'
  ) then raise exception 'Active organization staff profile required'; end if;
  if not public.is_org_admin(v_org_id) then
    raise exception 'Only an organization administrator can receive purchase orders';
  end if;

  select status into v_status
    from public.purchase_orders
   where purchase_id = p_purchase_id and org_id = v_org_id
   for update;

  if not found then raise exception 'Purchase order not found in this organization'; end if;
  if lower(coalesce(v_status, '')) in ('received', 'cancelled') then
    raise exception 'This purchase order is already received or cancelled';
  end if;
  if not exists (select 1 from public.purchase_items where purchase_id = p_purchase_id) then
    raise exception 'Purchase order has no line items';
  end if;

  for v_item in
    select product_id, quantity, unit_cost
      from public.purchase_items
     where purchase_id = p_purchase_id
     order by product_id
  loop
    -- Lock the product before inventory, matching the lock order used by sales
    -- and manual stock movements to reduce the chance of cross-workflow deadlocks.
    select cost_price into v_old_cost
      from public.products
     where product_id = v_item.product_id and org_id = v_org_id
     for update;
    if not found then raise exception 'Purchase order contains a product outside this organization'; end if;

    insert into public.inventory (product_id, current_stock, reorder_level, updated_at)
    values (v_item.product_id, 0, 0, now())
    on conflict (product_id) do nothing;

    select current_stock, reorder_level into v_before, v_reorder
      from public.inventory
     where product_id = v_item.product_id
     for update;

    v_after := coalesce(v_before, 0) + v_item.quantity;

    update public.inventory
       set current_stock = v_after, updated_at = now()
     where product_id = v_item.product_id;

    if v_after > coalesce(v_reorder, 0) then
      update public.system_notifications set read_at = now()
       where org_id = v_org_id and entity_id = v_item.product_id
         and category = 'Inventory' and read_at is null;
    elsif not exists (
      select 1 from public.system_notifications n
       where n.org_id = v_org_id and n.entity_id = v_item.product_id
         and n.category = 'Inventory' and n.read_at is null
    ) then
      insert into public.system_notifications (org_id, user_id, title, message, category, entity_id)
      values (v_org_id, null, case when v_after = 0 then 'Product out of stock' else 'Product at reorder level' end,
        'Inventory replenishment left this product at ' || v_after || ' unit(s).', 'Inventory', v_item.product_id);
    end if;

    -- Update the product's reference cost using a weighted average of the
    -- prior on-hand value and the newly received purchase line.
    v_new_cost := case
      when v_after > 0 then
        ((coalesce(v_before, 0) * coalesce(v_old_cost, v_item.unit_cost))
          + (v_item.quantity * v_item.unit_cost)) / v_after
      else v_item.unit_cost
    end;

    update public.products
       set cost_price = round(v_new_cost, 2)
     where product_id = v_item.product_id and org_id = v_org_id;

    insert into public.stock_adjustments (
      product_id, user_id, adjustment_type, quantity, reason,
      adjustment_date, reference, notes
    ) values (
      v_item.product_id, v_user_id, 'increase', v_item.quantity,
      'Purchase order received', now(), p_purchase_id::text,
      coalesce(nullif(trim(p_notes), ''), 'Received purchase order')
    );

    v_received_count := v_received_count + v_item.quantity;
  end loop;

  update public.purchase_orders
     set status = 'received'
   where purchase_id = p_purchase_id and org_id = v_org_id;

  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (
    v_user_id, 'PURCHASE_ORDER_RECEIVED', 'Purchasing', p_purchase_id,
    jsonb_build_object('received_units', v_received_count, 'notes', p_notes), now()
  );

  insert into public.system_notifications (org_id, user_id, title, message, category, entity_id)
  values (
    v_org_id, null, 'Purchase order received',
    v_received_count || ' unit(s) have been added to inventory.',
    'Purchasing', p_purchase_id
  );

  return jsonb_build_object('purchase_id', p_purchase_id, 'status', 'received', 'received_units', v_received_count);
end;
$$;

create or replace function public.cancel_clothing_purchase_order(
  p_purchase_id uuid,
  p_reason text default 'Cancelled'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_status text;
begin
  if v_user_id is null or v_org_id is null then raise exception 'Authentication required'; end if;
  if not exists (
    select 1 from public.user_staff
     where user_id = v_user_id and org_id = v_org_id and account_status = 'active'
  ) then raise exception 'Active organization staff profile required'; end if;
  if not public.is_org_admin(v_org_id) then raise exception 'Only an organization administrator can cancel purchase orders'; end if;

  select status into v_status
    from public.purchase_orders
   where purchase_id = p_purchase_id and org_id = v_org_id
   for update;

  if not found then raise exception 'Purchase order not found in this organization'; end if;
  if lower(coalesce(v_status, '')) = 'received' then
    raise exception 'A received purchase order cannot be cancelled; create a supplier return or stock adjustment instead';
  end if;
  if lower(coalesce(v_status, '')) = 'cancelled' then raise exception 'Purchase order is already cancelled'; end if;

  update public.purchase_orders set status = 'cancelled'
   where purchase_id = p_purchase_id and org_id = v_org_id;

  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (v_user_id, 'PURCHASE_ORDER_CANCELLED', 'Purchasing', p_purchase_id,
          jsonb_build_object('reason', p_reason), now());

  return jsonb_build_object('purchase_id', p_purchase_id, 'status', 'cancelled');
end;
$$;


-- Record collection of a previously pending sale. This prevents a pending order
-- from being stranded without a supported payment-completion action.
create or replace function public.record_clothing_payment(
  p_transaction_id uuid,
  p_payment_method text,
  p_reference_number text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_status text;
  v_total numeric(14,2);
  v_existing_status text;
  v_payment_id uuid;
begin
  if v_user_id is null or v_org_id is null then raise exception 'Authentication required'; end if;
  if not exists (
    select 1 from public.user_staff
     where user_id = v_user_id and org_id = v_org_id and account_status = 'active'
  ) then raise exception 'Active organization staff profile required'; end if;
  if nullif(trim(coalesce(p_payment_method, '')), '') is null then raise exception 'Payment method is required'; end if;

  select t.status, t.total_amount
    into v_status, v_total
    from public.transactions t
   where t.transaction_id = p_transaction_id and t.org_id = v_org_id
   for update;

  if not found then raise exception 'Transaction not found in this organization'; end if;
  if lower(coalesce(v_status, '')) in ('cancelled', 'refunded') then
    raise exception 'Cancelled or refunded transactions cannot be paid';
  end if;
  if lower(coalesce(v_status, '')) in ('completed', 'paid') then
    raise exception 'Transaction is already completed';
  end if;

  select payment_status into v_existing_status
    from public.payments
   where transaction_id = p_transaction_id
   for update;

  if lower(coalesce(v_existing_status, '')) = 'refunded' then
    raise exception 'This payment was refunded';
  end if;

  if v_existing_status is null then
    insert into public.payments (
      transaction_id, payment_method, amount, payment_status, payment_date, reference_number
    ) values (
      p_transaction_id, trim(p_payment_method), v_total, 'paid', now(),
      nullif(trim(coalesce(p_reference_number, '')), '')
    ) returning payment_id into v_payment_id;
  else
    update public.payments
       set payment_method = trim(p_payment_method),
           amount = v_total,
           payment_status = 'paid',
           payment_date = now(),
           reference_number = coalesce(nullif(trim(coalesce(p_reference_number, '')), ''), reference_number)
     where transaction_id = p_transaction_id
     returning payment_id into v_payment_id;
  end if;

  update public.transactions
     set status = 'completed'
   where transaction_id = p_transaction_id and org_id = v_org_id;

  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (
    v_user_id, 'PAYMENT_RECORDED', 'Payments', v_payment_id,
    jsonb_build_object('transaction_id', p_transaction_id, 'amount', v_total, 'payment_method', p_payment_method), now()
  );

  insert into public.system_notifications (org_id, user_id, title, message, category, entity_id)
  values (v_org_id, null, 'Payment received', 'A pending transaction payment was recorded.', 'Payments', p_transaction_id);

  return jsonb_build_object('transaction_id', p_transaction_id, 'payment_id', v_payment_id, 'amount', v_total, 'status', 'paid');
end;
$$;

-- Admin-only catalog and supplier maintenance RPCs keep sensitive writes behind
-- an explicit role check even if older permissive RLS policies still exist.
create or replace function public.save_clothing_category(
  p_category_id uuid,
  p_category_name text,
  p_description text default null,
  p_status text default 'active'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_category_id uuid := p_category_id;
begin
  if v_user_id is null or v_org_id is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from public.user_staff where user_id = v_user_id and org_id = v_org_id and account_status = 'active') then
    raise exception 'Active organization staff profile required';
  end if;
  if not public.is_org_admin(v_org_id) then raise exception 'Only an organization administrator can manage categories'; end if;
  if nullif(trim(coalesce(p_category_name, '')), '') is null then raise exception 'Category name is required'; end if;
  if p_status is null or p_status not in ('active', 'inactive') then raise exception 'Invalid category status'; end if;
  if exists (
    select 1 from public.categories c
     where c.org_id = v_org_id
       and lower(trim(c.category_name)) = lower(trim(p_category_name))
       and c.category_id is distinct from p_category_id
  ) then raise exception 'A category with this name already exists in your organization'; end if;

  if v_category_id is null then
    insert into public.categories (org_id, category_name, description, status)
    values (v_org_id, trim(p_category_name), nullif(trim(coalesce(p_description, '')), ''), p_status)
    returning category_id into v_category_id;
  else
    update public.categories
       set category_name = trim(p_category_name),
           description = nullif(trim(coalesce(p_description, '')), ''),
           status = p_status
     where category_id = v_category_id and org_id = v_org_id;
    if not found then raise exception 'Category not found in this organization'; end if;
  end if;

  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (v_user_id, case when p_category_id is null then 'CATEGORY_CREATED' else 'CATEGORY_UPDATED' end,
          'Categories', v_category_id, jsonb_build_object('category_name', trim(p_category_name), 'status', p_status), now());
  return jsonb_build_object('category_id', v_category_id);
end;
$$;

create or replace function public.save_clothing_supplier(
  p_supplier_id uuid,
  p_supplier_name text,
  p_contact_person text default null,
  p_phone text default null,
  p_email text default null,
  p_address text default null,
  p_payment_terms text default null,
  p_status text default 'active'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_supplier_id uuid := p_supplier_id;
begin
  if v_user_id is null or v_org_id is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from public.user_staff where user_id = v_user_id and org_id = v_org_id and account_status = 'active') then
    raise exception 'Active organization staff profile required';
  end if;
  if not public.is_org_admin(v_org_id) then raise exception 'Only an organization administrator can manage suppliers'; end if;
  if nullif(trim(coalesce(p_supplier_name, '')), '') is null then raise exception 'Supplier name is required'; end if;
  if p_status is null or p_status not in ('active', 'inactive') then raise exception 'Invalid supplier status'; end if;
  if exists (
    select 1 from public.suppliers s
     where s.org_id = v_org_id
       and lower(trim(s.supplier_name)) = lower(trim(p_supplier_name))
       and s.supplier_id is distinct from p_supplier_id
  ) then raise exception 'A supplier with this name already exists in your organization'; end if;

  if v_supplier_id is null then
    insert into public.suppliers (org_id, supplier_name, contact_person, phone, email, address, payment_terms, status)
    values (v_org_id, trim(p_supplier_name), nullif(trim(coalesce(p_contact_person, '')), ''),
      nullif(trim(coalesce(p_phone, '')), ''), nullif(trim(coalesce(p_email, '')), ''),
      nullif(trim(coalesce(p_address, '')), ''), nullif(trim(coalesce(p_payment_terms, '')), ''), p_status)
    returning supplier_id into v_supplier_id;
  else
    update public.suppliers set
      supplier_name = trim(p_supplier_name),
      contact_person = nullif(trim(coalesce(p_contact_person, '')), ''),
      phone = nullif(trim(coalesce(p_phone, '')), ''),
      email = nullif(trim(coalesce(p_email, '')), ''),
      address = nullif(trim(coalesce(p_address, '')), ''),
      payment_terms = nullif(trim(coalesce(p_payment_terms, '')), ''),
      status = p_status
     where supplier_id = v_supplier_id and org_id = v_org_id;
    if not found then raise exception 'Supplier not found in this organization'; end if;
  end if;

  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (v_user_id, case when p_supplier_id is null then 'SUPPLIER_CREATED' else 'SUPPLIER_UPDATED' end,
          'Suppliers', v_supplier_id, jsonb_build_object('supplier_name', trim(p_supplier_name), 'status', p_status), now());
  return jsonb_build_object('supplier_id', v_supplier_id);
end;
$$;

create or replace function public.archive_clothing_product(p_product_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_sku text;
begin
  if v_user_id is null or v_org_id is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from public.user_staff where user_id = v_user_id and org_id = v_org_id and account_status = 'active') then
    raise exception 'Active organization staff profile required';
  end if;
  if not public.is_org_admin(v_org_id) then raise exception 'Only an organization administrator can archive products'; end if;
  update public.products set status = 'inactive'
   where product_id = p_product_id and org_id = v_org_id
   returning sku into v_sku;
  if not found then raise exception 'Product not found in this organization'; end if;
  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (v_user_id, 'PRODUCT_ARCHIVED', 'Products', p_product_id, jsonb_build_object('sku', v_sku), now());
  return jsonb_build_object('product_id', p_product_id, 'status', 'inactive');
end;
$$;

create or replace function public.save_clothing_customer(
  p_customer_id uuid,
  p_full_name text,
  p_email text default null,
  p_phone text default null,
  p_address text default null,
  p_segment text default 'Regular'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_customer_id uuid := p_customer_id;
begin
  if v_user_id is null or v_org_id is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from public.user_staff where user_id = v_user_id and org_id = v_org_id and account_status = 'active') then
    raise exception 'Active organization staff profile required';
  end if;
  if nullif(trim(coalesce(p_full_name, '')), '') is null then raise exception 'Customer name is required'; end if;

  if v_customer_id is null then
    insert into public.customers (org_id, full_name, email, phone, address, segment, registration_date)
    values (v_org_id, trim(p_full_name), nullif(trim(coalesce(p_email, '')), ''),
      nullif(trim(coalesce(p_phone, '')), ''), nullif(trim(coalesce(p_address, '')), ''),
      coalesce(nullif(trim(coalesce(p_segment, '')), ''), 'Regular'), current_date)
    returning customer_id into v_customer_id;
  else
    update public.customers set
      full_name = trim(p_full_name),
      email = nullif(trim(coalesce(p_email, '')), ''),
      phone = nullif(trim(coalesce(p_phone, '')), ''),
      address = nullif(trim(coalesce(p_address, '')), ''),
      segment = coalesce(nullif(trim(coalesce(p_segment, '')), ''), 'Regular')
     where customer_id = v_customer_id and org_id = v_org_id;
    if not found then raise exception 'Customer not found in this organization'; end if;
  end if;

  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (v_user_id, case when p_customer_id is null then 'CUSTOMER_CREATED' else 'CUSTOMER_UPDATED' end,
          'Customers', v_customer_id, jsonb_build_object('full_name', trim(p_full_name)), now());
  return jsonb_build_object('customer_id', v_customer_id);
end;
$$;

create or replace function public.delete_clothing_customer(p_customer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_name text;
begin
  if v_user_id is null or v_org_id is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from public.user_staff where user_id = v_user_id and org_id = v_org_id and account_status = 'active') then
    raise exception 'Active organization staff profile required';
  end if;
  if not public.is_org_admin(v_org_id) then raise exception 'Only an organization administrator can delete customers'; end if;
  if exists (select 1 from public.transactions t where t.customer_id = p_customer_id and t.org_id = v_org_id) then
    raise exception 'This customer has transaction history and cannot be deleted; keep the record to preserve sales history';
  end if;
  delete from public.customers where customer_id = p_customer_id and org_id = v_org_id returning full_name into v_name;
  if not found then raise exception 'Customer not found in this organization'; end if;
  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (v_user_id, 'CUSTOMER_DELETED', 'Customers', p_customer_id, jsonb_build_object('full_name', v_name), now());
  return jsonb_build_object('customer_id', p_customer_id, 'deleted', true);
end;
$$;

create or replace function public.save_clothing_settings(
  p_company jsonb,
  p_store jsonb,
  p_preferences jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org_id uuid := public.current_org_id();
  v_user_id uuid := auth.uid();
  v_key text;
  v_value jsonb;
  v_setting record;
  v_setting_id uuid;
begin
  if v_user_id is null or v_org_id is null then raise exception 'Authentication required'; end if;
  if not exists (select 1 from public.user_staff where user_id = v_user_id and org_id = v_org_id and account_status = 'active') then
    raise exception 'Active organization staff profile required';
  end if;
  if not public.is_org_admin(v_org_id) then raise exception 'Only an organization administrator can change settings'; end if;

  for v_setting in
    select 'company'::text as setting_key, coalesce(p_company, '{}'::jsonb) as setting_value
    union all select 'store'::text, coalesce(p_store, '{}'::jsonb)
    union all select 'preferences'::text, coalesce(p_preferences, '{}'::jsonb)
  loop
    v_key := v_setting.setting_key;
    v_value := v_setting.setting_value;
    select setting_id into v_setting_id
      from public.system_settings
     where org_id = v_org_id and setting_key = v_key
     order by updated_at desc nulls last
     limit 1
     for update;
    if found then
      update public.system_settings
         set setting_value = v_value, updated_at = now()
       where setting_id = v_setting_id and org_id = v_org_id;
    else
      insert into public.system_settings (org_id, setting_key, setting_value)
      values (v_org_id, v_key, v_value);
    end if;
  end loop;

  insert into public.audit_logs (user_id, action, module, entity_id, details, created_at)
  values (v_user_id, 'SETTINGS_UPDATED', 'Settings', null, jsonb_build_object('keys', jsonb_build_array('company','store','preferences')), now());
  return jsonb_build_object('saved', true);
end;
$$;



-- Restrictive organization guards are layered over the existing table policies.
-- This prevents any older permissive policy from exposing or mutating another
-- organization's rows. The app's existing policies still control which actions
-- each role may perform within its own organization.
do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'organizations', 'user_staff', 'categories', 'suppliers', 'products',
    'customers', 'transactions', 'purchase_orders', 'system_settings'
  ] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('drop policy if exists clothing_org_guard on public.%I', v_table);
    execute format(
      'create policy clothing_org_guard on public.%I as restrictive for all to authenticated using (org_id = public.current_org_id()) with check (org_id = public.current_org_id())',
      v_table
    );
  end loop;
end;
$$;

-- Detail tables inherit the organization boundary from their parent row.
alter table public.inventory enable row level security;
drop policy if exists clothing_org_guard on public.inventory;
create policy clothing_org_guard on public.inventory
  as restrictive for all to authenticated
  using (exists (
    select 1 from public.products p
     where p.product_id = inventory.product_id
       and p.org_id = public.current_org_id()
  ))
  with check (exists (
    select 1 from public.products p
     where p.product_id = inventory.product_id
       and p.org_id = public.current_org_id()
  ));

alter table public.transaction_items enable row level security;
drop policy if exists clothing_org_guard on public.transaction_items;
create policy clothing_org_guard on public.transaction_items
  as restrictive for all to authenticated
  using (
    exists (select 1 from public.transactions t
             where t.transaction_id = transaction_items.transaction_id
               and t.org_id = public.current_org_id())
    and exists (select 1 from public.products p
                 where p.product_id = transaction_items.product_id
                   and p.org_id = public.current_org_id())
  )
  with check (
    exists (select 1 from public.transactions t
             where t.transaction_id = transaction_items.transaction_id
               and t.org_id = public.current_org_id())
    and exists (select 1 from public.products p
                 where p.product_id = transaction_items.product_id
                   and p.org_id = public.current_org_id())
  );

alter table public.payments enable row level security;
drop policy if exists clothing_org_guard on public.payments;
create policy clothing_org_guard on public.payments
  as restrictive for all to authenticated
  using (exists (
    select 1 from public.transactions t
     where t.transaction_id = payments.transaction_id
       and t.org_id = public.current_org_id()
  ))
  with check (exists (
    select 1 from public.transactions t
     where t.transaction_id = payments.transaction_id
       and t.org_id = public.current_org_id()
  ));

alter table public.purchase_items enable row level security;
drop policy if exists clothing_org_guard on public.purchase_items;
create policy clothing_org_guard on public.purchase_items
  as restrictive for all to authenticated
  using (
    exists (select 1 from public.purchase_orders po
             where po.purchase_id = purchase_items.purchase_id
               and po.org_id = public.current_org_id())
    and exists (select 1 from public.products p
                 where p.product_id = purchase_items.product_id
                   and p.org_id = public.current_org_id())
  )
  with check (
    exists (select 1 from public.purchase_orders po
             where po.purchase_id = purchase_items.purchase_id
               and po.org_id = public.current_org_id())
    and exists (select 1 from public.products p
                 where p.product_id = purchase_items.product_id
                   and p.org_id = public.current_org_id())
  );

alter table public.stock_adjustments enable row level security;
drop policy if exists clothing_org_guard on public.stock_adjustments;
create policy clothing_org_guard on public.stock_adjustments
  as restrictive for all to authenticated
  using (exists (
    select 1 from public.products p
     where p.product_id = stock_adjustments.product_id
       and p.org_id = public.current_org_id()
  ))
  with check (exists (
    select 1 from public.products p
     where p.product_id = stock_adjustments.product_id
       and p.org_id = public.current_org_id()
  ));

alter table public.system_notifications enable row level security;
drop policy if exists clothing_org_guard on public.system_notifications;
create policy clothing_org_guard on public.system_notifications
  as restrictive for all to authenticated
  using (org_id = public.current_org_id())
  with check (org_id = public.current_org_id());

-- Restrict direct browser writes to Admins even if an older permissive RLS
-- policy exists. Staff operational actions still work through the SECURITY
-- DEFINER RPCs above, which validate the actor, organization and role.
do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'user_staff', 'categories', 'suppliers', 'products', 'customers',
    'transactions', 'transaction_items', 'payments', 'inventory',
    'purchase_orders', 'purchase_items', 'stock_adjustments', 'system_settings'
  ] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('drop policy if exists clothing_admin_insert_guard on public.%I', v_table);
    execute format('drop policy if exists clothing_admin_update_guard on public.%I', v_table);
    execute format('drop policy if exists clothing_admin_delete_guard on public.%I', v_table);
    execute format(
      'create policy clothing_admin_insert_guard on public.%I as restrictive for insert to authenticated with check (public.is_org_admin(public.current_org_id()))',
      v_table
    );
    execute format(
      'create policy clothing_admin_update_guard on public.%I as restrictive for update to authenticated using (public.is_org_admin(public.current_org_id())) with check (public.is_org_admin(public.current_org_id()))',
      v_table
    );
    execute format(
      'create policy clothing_admin_delete_guard on public.%I as restrictive for delete to authenticated using (public.is_org_admin(public.current_org_id()))',
      v_table
    );
  end loop;
end;
$$;

-- Audit rows do not carry org_id directly. Scope them through the actor's
-- user_staff assignment and require an Admin in the active organization.
create or replace function public.clothing_can_read_audit(p_actor_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null
     and public.current_org_id() is not null
     and public.is_org_admin(public.current_org_id())
     and exists (
       select 1 from public.user_staff us
        where us.user_id = p_actor_user_id
          and us.org_id = public.current_org_id()
     );
$$;
revoke all on function public.clothing_can_read_audit(uuid) from public;
grant execute on function public.clothing_can_read_audit(uuid) to authenticated;

alter table public.audit_logs enable row level security;
drop policy if exists clothing_admin_read_audit on public.audit_logs;
drop policy if exists clothing_audit_read_org on public.audit_logs;
create policy clothing_audit_read_org on public.audit_logs
  for select to authenticated
  using (public.clothing_can_read_audit(user_id));
-- A restrictive guard also constrains any older permissive SELECT policy.
drop policy if exists clothing_audit_guard_org on public.audit_logs;
create policy clothing_audit_guard_org on public.audit_logs
  as restrictive for select to authenticated
  using (public.clothing_can_read_audit(user_id));

revoke all on function public.save_clothing_category(uuid, text, text, text) from public;
revoke all on function public.save_clothing_supplier(uuid, text, text, text, text, text, text, text) from public;
revoke all on function public.archive_clothing_product(uuid) from public;
revoke all on function public.save_clothing_customer(uuid, text, text, text, text, text) from public;
revoke all on function public.delete_clothing_customer(uuid) from public;
revoke all on function public.save_clothing_settings(jsonb, jsonb, jsonb) from public;
revoke all on function public.record_clothing_stock_movement(uuid, text, integer, text, text, text) from public;
revoke all on function public.save_clothing_product(uuid, text, text, uuid, uuid, text, text, numeric, numeric, text, text, integer, integer) from public;
revoke all on function public.create_clothing_sale(uuid, jsonb, numeric, text, text, text, text) from public;
revoke all on function public.record_clothing_payment(uuid, text, text) from public;
revoke all on function public.cancel_clothing_sale(uuid, text) from public;
revoke all on function public.refund_clothing_sale(uuid, text) from public;
revoke all on function public.create_clothing_purchase_order(uuid, date, text, text, jsonb) from public;
revoke all on function public.receive_clothing_purchase_order(uuid, text) from public;
revoke all on function public.cancel_clothing_purchase_order(uuid, text) from public;

grant execute on function public.save_clothing_category(uuid, text, text, text) to authenticated;
grant execute on function public.save_clothing_supplier(uuid, text, text, text, text, text, text, text) to authenticated;
grant execute on function public.archive_clothing_product(uuid) to authenticated;
grant execute on function public.save_clothing_customer(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.delete_clothing_customer(uuid) to authenticated;
grant execute on function public.save_clothing_settings(jsonb, jsonb, jsonb) to authenticated;
grant execute on function public.record_clothing_stock_movement(uuid, text, integer, text, text, text) to authenticated;
grant execute on function public.save_clothing_product(uuid, text, text, uuid, uuid, text, text, numeric, numeric, text, text, integer, integer) to authenticated;
grant execute on function public.create_clothing_sale(uuid, jsonb, numeric, text, text, text, text) to authenticated;
grant execute on function public.record_clothing_payment(uuid, text, text) to authenticated;
grant execute on function public.cancel_clothing_sale(uuid, text) to authenticated;
grant execute on function public.refund_clothing_sale(uuid, text) to authenticated;
grant execute on function public.create_clothing_purchase_order(uuid, date, text, text, jsonb) to authenticated;
grant execute on function public.receive_clothing_purchase_order(uuid, text) to authenticated;
grant execute on function public.cancel_clothing_purchase_order(uuid, text) to authenticated;

commit;
