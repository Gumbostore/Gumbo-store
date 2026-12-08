-- GUMBO STORE V32.7 — promoções globais independentes por jogo.
-- Execute uma única vez no SQL Editor do Supabase.
-- Mantém os campos antigos para compatibilidade; checkout passa a usar as promoções por jogo.

BEGIN;

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS discount_percent_ftf numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_active_ftf boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS discount_event_ftf text,
  ADD COLUMN IF NOT EXISTS discount_percent_mm2 numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_active_mm2 boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS discount_event_mm2 text;

-- Migra a promoção antiga para FTF, preservando o comportamento já configurado.
UPDATE public.store_settings
SET discount_percent_ftf = coalesce(discount_percent,0),
    discount_active_ftf = coalesce(discount_active,false),
    discount_event_ftf = discount_event
WHERE id = 1
  AND discount_percent_ftf = 0
  AND discount_active_ftf = false
  AND discount_event_ftf IS NULL;

CREATE OR REPLACE FUNCTION public.create_guest_order(
  p_items jsonb,
  p_tiktok_username text,
  p_delivery_username text,
  p_pix_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_id uuid;
  v_access_token uuid := gen_random_uuid();
  v_item jsonb;
  v_product_id uuid;
  v_quantity integer;
  v_product_name text;
  v_product_price numeric;
  v_effective_price numeric;
  v_total numeric := 0;
  v_discount_percent numeric := 0;
  v_discount_active boolean := false;
  v_discount_event text := null;
  v_discount_percent_ftf numeric := 0;
  v_discount_active_ftf boolean := false;
  v_discount_event_ftf text := null;
  v_discount_percent_mm2 numeric := 0;
  v_discount_active_mm2 boolean := false;
  v_discount_event_mm2 text := null;
  v_product_game text := 'ftf';
  v_product_event text := null;
  v_product_discount_percent numeric := 0;
  v_product_discount_active boolean := false;
  v_tiktok text := trim(coalesce(p_tiktok_username, ''));
  v_roblox text := trim(coalesce(p_delivery_username, ''));
  v_pix_name text := trim(coalesce(p_pix_name, ''));
  v_store_online boolean := false;
BEGIN
  IF v_tiktok = '' THEN RAISE EXCEPTION 'Usuário do TikTok é obrigatório'; END IF;
  IF v_roblox = '' THEN RAISE EXCEPTION 'Usuário do Roblox é obrigatório'; END IF;
  IF v_pix_name = '' THEN RAISE EXCEPTION 'Nome do remetente do Pix é obrigatório'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Carrinho vazio'; END IF;

  SELECT coalesce(online,false) INTO v_store_online FROM public.store_settings WHERE id = 1;
  IF NOT coalesce(v_store_online,false) THEN RAISE EXCEPTION 'A loja está offline no momento'; END IF;

  SELECT
    coalesce(discount_percent,0), coalesce(discount_active,false), discount_event,
    coalesce(discount_percent_ftf,0), coalesce(discount_active_ftf,false), discount_event_ftf,
    coalesce(discount_percent_mm2,0), coalesce(discount_active_mm2,false), discount_event_mm2
    INTO v_discount_percent, v_discount_active, v_discount_event,
         v_discount_percent_ftf, v_discount_active_ftf, v_discount_event_ftf,
         v_discount_percent_mm2, v_discount_active_mm2, v_discount_event_mm2
  FROM public.store_settings WHERE id = 1;
  IF v_discount_percent_ftf < 0 OR v_discount_percent_ftf > 100 OR v_discount_percent_mm2 < 0 OR v_discount_percent_mm2 > 100 THEN
    RAISE EXCEPTION 'Percentual de desconto global inválido';
  END IF;

  -- Validar os identificadores/quantidades antes de qualquer gravação.
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF NOT (v_item ? 'product_id') OR NOT (v_item ? 'quantity') THEN RAISE EXCEPTION 'Item do carrinho inválido'; END IF;
    BEGIN
      v_product_id := (v_item->>'product_id')::uuid;
      v_quantity := (v_item->>'quantity')::integer;
    EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Produto ou quantidade inválida';
    END;
    IF v_quantity IS NULL OR v_quantity <= 0 THEN RAISE EXCEPTION 'Quantidade inválida'; END IF;
  END LOOP;

  -- Bloqueio determinístico dos produtos evita deadlock em carrinhos com vários itens.
  FOR v_product_id IN
    SELECT DISTINCT (value->>'product_id')::uuid
    FROM jsonb_array_elements(p_items)
    ORDER BY 1
  LOOP
    PERFORM 1 FROM public.products p
    WHERE p.id = v_product_id AND p.active = true AND coalesce(p.out_of_stock,false) = false
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Produto não encontrado ou indisponível.'; END IF;
  END LOOP;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_product_id := (v_item->>'product_id')::uuid;
    v_quantity := (v_item->>'quantity')::integer;
    SELECT name, price, coalesce(discount_percent,0), coalesce(discount_active,false), event_name, coalesce(game,'ftf')
      INTO v_product_name, v_product_price, v_product_discount_percent, v_product_discount_active, v_product_event, v_product_game
    FROM public.products
    WHERE id = v_product_id AND active = true AND coalesce(out_of_stock,false) = false;
    IF NOT FOUND THEN RAISE EXCEPTION 'Produto indisponível: %', v_product_id; END IF;

    IF v_product_discount_active AND v_product_discount_percent > 0 THEN
      IF v_product_discount_percent > 100 THEN RAISE EXCEPTION 'Desconto individual inválido para: %', v_product_name; END IF;
      v_effective_price := round(v_product_price * (1 - v_product_discount_percent / 100), 2);
    ELSIF v_product_game = 'mm2' AND v_discount_active_mm2 AND v_discount_percent_mm2 > 0 AND (v_discount_event_mm2 IS NULL OR v_discount_event_mm2 = v_product_event) THEN
      v_effective_price := round(v_product_price * (1 - v_discount_percent_mm2 / 100), 2);
    ELSIF v_product_game <> 'mm2' AND v_discount_active_ftf AND v_discount_percent_ftf > 0 AND (v_discount_event_ftf IS NULL OR v_discount_event_ftf = v_product_event) THEN
      v_effective_price := round(v_product_price * (1 - v_discount_percent_ftf / 100), 2);
    ELSE
      v_effective_price := v_product_price;
    END IF;
    v_total := v_total + (v_effective_price * v_quantity);
  END LOOP;
  v_total := round(v_total, 2);

  INSERT INTO public.orders(customer_id,status,total,pix_name,delivery_username,tiktok_username,guest_access_token)
  VALUES (NULL,'awaiting_payment',v_total,v_pix_name,v_roblox,v_tiktok,v_access_token)
  RETURNING id INTO v_order_id;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_product_id := (v_item->>'product_id')::uuid;
    v_quantity := (v_item->>'quantity')::integer;
    SELECT name, price, coalesce(discount_percent,0), coalesce(discount_active,false), event_name, coalesce(game,'ftf')
      INTO v_product_name, v_product_price, v_product_discount_percent, v_product_discount_active, v_product_event, v_product_game
    FROM public.products WHERE id = v_product_id AND active = true AND coalesce(out_of_stock,false) = false;
    IF NOT FOUND THEN RAISE EXCEPTION 'Produto indisponível: %', v_product_id; END IF;

    IF v_product_discount_active AND v_product_discount_percent > 0 THEN
      v_effective_price := round(v_product_price * (1 - v_product_discount_percent / 100), 2);
    ELSIF v_product_game = 'mm2' AND v_discount_active_mm2 AND v_discount_percent_mm2 > 0 AND (v_discount_event_mm2 IS NULL OR v_discount_event_mm2 = v_product_event) THEN
      v_effective_price := round(v_product_price * (1 - v_discount_percent_mm2 / 100), 2);
    ELSIF v_product_game <> 'mm2' AND v_discount_active_ftf AND v_discount_percent_ftf > 0 AND (v_discount_event_ftf IS NULL OR v_discount_event_ftf = v_product_event) THEN
      v_effective_price := round(v_product_price * (1 - v_discount_percent_ftf / 100), 2);
    ELSE
      v_effective_price := v_product_price;
    END IF;

    INSERT INTO public.order_items(order_id,product_id,product_name,product_price,quantity)
    VALUES (v_order_id,v_product_id,v_product_name,v_effective_price,v_quantity);
    -- O trigger gumbo_reserve_product_stock_on_order_item valida disponibilidade e reserva atomicamente.
  END LOOP;

  INSERT INTO public.payments(order_id,method,pix_name,status)
  VALUES (v_order_id,'pix',v_pix_name,'pending');

  RETURN jsonb_build_object('success',true,'order_id',v_order_id,'guest_access_token',v_access_token,'total',v_total,'status','awaiting_payment');
END;
$$;
REVOKE ALL ON FUNCTION public.create_guest_order(jsonb,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_guest_order(jsonb,text,text,text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_public_checkout_settings()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'pix_key', coalesce(s.pix_key, ''),
    'delivery_bot_url', coalesce(s.delivery_bot_url, ''),
    'join_open', coalesce(s.join_open, true),
    'discount_percent', coalesce(s.discount_percent, 0),
    'discount_active', coalesce(s.discount_active, false),
    'discount_event', coalesce(s.discount_event, ''),
    'discount_percent_ftf', coalesce(s.discount_percent_ftf, 0),
    'discount_active_ftf', coalesce(s.discount_active_ftf, false),
    'discount_event_ftf', coalesce(s.discount_event_ftf, ''),
    'discount_percent_mm2', coalesce(s.discount_percent_mm2, 0),
    'discount_active_mm2', coalesce(s.discount_active_mm2, false),
    'discount_event_mm2', coalesce(s.discount_event_mm2, '')
  )
  FROM public.store_settings AS s WHERE s.id = 1;
$$;
REVOKE ALL ON FUNCTION public.get_public_checkout_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_checkout_settings() TO anon, authenticated;

COMMIT;

SELECT
  discount_percent_ftf, discount_active_ftf, discount_event_ftf,
  discount_percent_mm2, discount_active_mm2, discount_event_mm2
FROM public.store_settings WHERE id = 1;
