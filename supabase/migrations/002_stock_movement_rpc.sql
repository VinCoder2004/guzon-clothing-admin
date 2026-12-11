-- P Retail Clothing: transactional stock movement RPC
-- Run once in Supabase SQL Editor before using Stock In / Stock Adjustment.

CREATE OR REPLACE FUNCTION public.record_clothing_stock_movement(
    p_product_id uuid,
    p_adjustment_type text,
    p_quantity integer,
    p_reason text,
    p_reference text DEFAULT NULL,
    p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_org_id uuid;
    v_user_id uuid := auth.uid();
    v_current_stock integer;
    v_new_stock integer;
    v_adjustment_id uuid;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF p_adjustment_type NOT IN ('increase', 'decrease') THEN
        RAISE EXCEPTION 'Invalid stock movement type';
    END IF;

    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        RAISE EXCEPTION 'Quantity must be a positive whole number';
    END IF;

    IF NULLIF(trim(p_reason), '') IS NULL THEN
        RAISE EXCEPTION 'A reason is required';
    END IF;

    SELECT org_id
      INTO v_org_id
      FROM public.products
     WHERE product_id = p_product_id;

    IF v_org_id IS NULL OR v_org_id <> public.current_org_id() THEN
        RAISE EXCEPTION 'Product not found in your organization';
    END IF;

    IF NOT EXISTS (
        SELECT 1
          FROM public.user_staff
         WHERE user_id = v_user_id
           AND org_id = v_org_id
           AND account_status = 'active'
    ) THEN
        RAISE EXCEPTION 'Active organization staff profile required';
    END IF;

    -- Ensure inventory row exists, then lock it to prevent concurrent lost updates.
    INSERT INTO public.inventory (product_id, current_stock, reorder_level, updated_at)
    VALUES (p_product_id, 0, 0, now())
    ON CONFLICT (product_id) DO NOTHING;

    SELECT current_stock
      INTO v_current_stock
      FROM public.inventory
     WHERE product_id = p_product_id
     FOR UPDATE;

    IF p_adjustment_type = 'increase' THEN
        v_new_stock := v_current_stock + p_quantity;
    ELSE
        IF v_current_stock < p_quantity THEN
            RAISE EXCEPTION 'Insufficient stock. Current stock: %', v_current_stock;
        END IF;
        v_new_stock := v_current_stock - p_quantity;
    END IF;

    UPDATE public.inventory
       SET current_stock = v_new_stock,
           updated_at = now()
     WHERE product_id = p_product_id;

    INSERT INTO public.stock_adjustments (
        product_id, user_id, adjustment_type, quantity,
        reason, adjustment_date, reference, notes
    )
    VALUES (
        p_product_id, v_user_id, p_adjustment_type, p_quantity,
        trim(p_reason), now(), NULLIF(trim(p_reference), ''), NULLIF(trim(p_notes), '')
    )
    RETURNING adjustment_id INTO v_adjustment_id;

    INSERT INTO public.audit_logs (user_id, action, module, entity_id, details, created_at)
    VALUES (
        v_user_id,
        CASE WHEN p_adjustment_type = 'increase' THEN 'STOCK_IN' ELSE 'STOCK_OUT' END,
        'Inventory',
        p_product_id,
        jsonb_build_object(
            'adjustment_id', v_adjustment_id,
            'quantity', p_quantity,
            'previous_stock', v_current_stock,
            'new_stock', v_new_stock,
            'reason', trim(p_reason),
            'reference', p_reference
        ),
        now()
    );

    RETURN jsonb_build_object(
        'adjustment_id', v_adjustment_id,
        'current_stock', v_new_stock,
        'adjustment_type', p_adjustment_type,
        'quantity', p_quantity
    );
END;
$$;

REVOKE ALL ON FUNCTION public.record_clothing_stock_movement(uuid, text, integer, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_clothing_stock_movement(uuid, text, integer, text, text, text) TO authenticated;
