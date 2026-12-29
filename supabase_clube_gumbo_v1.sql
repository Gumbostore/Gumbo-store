-- CLUBE GUMBO V1 — fidelidade, brindes progressivos e resgate automático.
-- Execute DEPOIS das migrações atuais da Gumbo Store.
-- O clique "Já realizei o pagamento" registra uma intenção informada pelo cliente;
-- ele NÃO comprova o Pix e NÃO substitui a conferência administrativa do pagamento.

BEGIN;

CREATE TABLE IF NOT EXISTS public.gumbo_loyalty_customers (
  tiktok_username text PRIMARY KEY,
  current_count integer NOT NULL DEFAULT 0 CHECK (current_count BETWEEN 0 AND 50),
  lifetime_purchases bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.gumbo_gift_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tier integer NOT NULL CHECK (tier IN (10,20,30,40,50)),
  item_name text NOT NULL,
  description text,
  image_url text,
  reference_value numeric(10,2) NOT NULL DEFAULT 0 CHECK (reference_value >= 0),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.gumbo_loyalty_purchases (
  id bigserial PRIMARY KEY,
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
  tiktok_username text NOT NULL,
  order_total numeric(10,2) NOT NULL,
  cycle_position integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.gumbo_gift_rewards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
  tiktok_username text NOT NULL,
  tier integer NOT NULL CHECK (tier IN (10,20,30,40,50)),
  gift_id uuid REFERENCES public.gumbo_gift_catalog(id) ON DELETE SET NULL,
  item_name text NOT NULL,
  description text,
  image_url text,
  reference_value numeric(10,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'unclaimed' CHECK (status IN ('unclaimed','claimed')),
  unlocked_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz
);

CREATE INDEX IF NOT EXISTS gumbo_gift_rewards_tiktok_idx ON public.gumbo_gift_rewards(tiktok_username,unlocked_at DESC);
CREATE INDEX IF NOT EXISTS gumbo_loyalty_purchases_tiktok_idx ON public.gumbo_loyalty_purchases(tiktok_username,created_at DESC);

ALTER TABLE public.gumbo_loyalty_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gumbo_gift_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gumbo_loyalty_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gumbo_gift_rewards ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS gumbo_loyalty_admin_customers ON public.gumbo_loyalty_customers;
CREATE POLICY gumbo_loyalty_admin_customers ON public.gumbo_loyalty_customers FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS gumbo_loyalty_admin_catalog ON public.gumbo_gift_catalog;
CREATE POLICY gumbo_loyalty_admin_catalog ON public.gumbo_gift_catalog FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS gumbo_loyalty_admin_purchases ON public.gumbo_loyalty_purchases;
CREATE POLICY gumbo_loyalty_admin_purchases ON public.gumbo_loyalty_purchases FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS gumbo_loyalty_admin_rewards ON public.gumbo_gift_rewards;
CREATE POLICY gumbo_loyalty_admin_rewards ON public.gumbo_gift_rewards FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- RPC público para criar pedido já associado ao @ informado no checkout.
CREATE OR REPLACE FUNCTION public.create_guest_order_with_tiktok(p_items jsonb,p_tiktok_username text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_handle text:=lower(trim(regexp_replace(coalesce(p_tiktok_username,''),'^@+',''))); v_result jsonb; v_id uuid;
BEGIN
  IF v_handle='' OR v_handle !~ '^[a-z0-9._]{2,40}$' THEN RAISE EXCEPTION 'Informe um @ válido do TikTok.'; END IF;
  v_result:=public.create_guest_order(p_items);
  v_id:=(v_result->>'order_id')::uuid;
  UPDATE public.orders SET tiktok_username=v_handle WHERE id=v_id;
  RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.create_guest_order_with_tiktok(jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_guest_order_with_tiktok(jsonb,text) TO anon,authenticated;

-- Substitui a solicitação do cliente: registra o pedido uma única vez e sorteia o brinde do marco.
CREATE OR REPLACE FUNCTION public.request_guest_payment_verification(p_order_id uuid,p_access_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  v_order public.orders%rowtype;
  v_handle text;
  v_count integer;
  v_tier integer;
  v_gift public.gumbo_gift_catalog%rowtype;
  v_reward public.gumbo_gift_rewards%rowtype;
  v_existing public.gumbo_gift_rewards%rowtype;
  v_new_purchase boolean:=false;
BEGIN
  IF p_order_id IS NULL OR p_access_token IS NULL THEN RAISE EXCEPTION 'Credencial do pedido inválida.'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id=p_order_id AND guest_access_token=p_access_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado ou credencial inválida.'; END IF;
  v_handle:=lower(trim(regexp_replace(coalesce(v_order.tiktok_username,''),'^@+','')));
  IF v_handle='' THEN RAISE EXCEPTION 'O pedido não possui TikTok @. Refaça o pedido informando seu usuário.'; END IF;
  IF v_order.status NOT IN ('awaiting_payment','awaiting_verification') THEN
    RETURN jsonb_build_object('success',false,'message','Este pedido não está mais na etapa de pagamento.');
  END IF;
  IF v_order.status='awaiting_payment' THEN
    UPDATE public.orders SET status='awaiting_verification',updated_at=now() WHERE id=p_order_id;
    UPDATE public.payments SET status='pending',updated_at=now() WHERE order_id=p_order_id;
  END IF;

  IF v_order.total >= 5 THEN
    INSERT INTO public.gumbo_loyalty_customers(tiktok_username,current_count,lifetime_purchases)
    VALUES(v_handle,0,0) ON CONFLICT(tiktok_username) DO NOTHING;
    PERFORM 1 FROM public.gumbo_loyalty_customers WHERE tiktok_username=v_handle FOR UPDATE;
    INSERT INTO public.gumbo_loyalty_purchases(order_id,tiktok_username,order_total,cycle_position)
    VALUES(p_order_id,v_handle,v_order.total,0)
    ON CONFLICT(order_id) DO NOTHING;
    v_new_purchase:=FOUND;
    IF v_new_purchase THEN
      UPDATE public.gumbo_loyalty_customers
      SET current_count=current_count+1,lifetime_purchases=lifetime_purchases+1,updated_at=now()
      WHERE tiktok_username=v_handle RETURNING current_count INTO v_count;
      IF v_count IN (10,20,30,40,50) THEN
        v_tier:=v_count;
        SELECT * INTO v_gift FROM public.gumbo_gift_catalog
        WHERE tier=v_tier AND is_active=true AND quantity>0
        ORDER BY random() LIMIT 1 FOR UPDATE SKIP LOCKED;
        IF NOT FOUND THEN RAISE EXCEPTION 'Não há brindes disponíveis cadastrados para o nível %.',v_tier; END IF;
        UPDATE public.gumbo_gift_catalog SET quantity=quantity-1,updated_at=now() WHERE id=v_gift.id;
        INSERT INTO public.gumbo_gift_rewards(order_id,tiktok_username,tier,gift_id,item_name,description,image_url,reference_value)
        VALUES(p_order_id,v_handle,v_tier,v_gift.id,v_gift.item_name,v_gift.description,v_gift.image_url,v_gift.reference_value)
        RETURNING * INTO v_reward;
        UPDATE public.gumbo_loyalty_purchases SET cycle_position=v_count WHERE order_id=p_order_id;
        IF v_tier=50 THEN
          UPDATE public.gumbo_loyalty_customers SET current_count=0,updated_at=now() WHERE tiktok_username=v_handle;
        END IF;
      ELSE
        UPDATE public.gumbo_loyalty_purchases SET cycle_position=v_count WHERE order_id=p_order_id;
      END IF;
    END IF;
  END IF;

  SELECT * INTO v_existing FROM public.gumbo_gift_rewards WHERE order_id=p_order_id;
  IF FOUND THEN v_reward:=v_existing; END IF;
  SELECT current_count INTO v_count FROM public.gumbo_loyalty_customers WHERE tiktok_username=v_handle;
  RETURN jsonb_build_object(
    'success',true,'status','awaiting_verification','already_reported',NOT v_new_purchase,
    'tiktok_username',v_handle,'current_count',coalesce(v_count,0),
    'reward',CASE WHEN v_reward.id IS NOT NULL THEN jsonb_build_object('id',v_reward.id,'tier',v_reward.tier,'item_name',v_reward.item_name,'description',v_reward.description,'image_url',v_reward.image_url,'status',v_reward.status) ELSE NULL END
  );
END $$;
REVOKE ALL ON FUNCTION public.request_guest_payment_verification(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_guest_payment_verification(uuid,uuid) TO anon,authenticated;

CREATE OR REPLACE FUNCTION public.redeem_gumbo_gift(p_reward_id uuid,p_order_id uuid,p_access_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_reward public.gumbo_gift_rewards%rowtype; v_order public.orders%rowtype;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id=p_order_id AND guest_access_token=p_access_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado.'; END IF;
  SELECT * INTO v_reward FROM public.gumbo_gift_rewards WHERE id=p_reward_id AND order_id=p_order_id AND lower(tiktok_username)=lower(v_order.tiktok_username) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recompensa não encontrada para este pedido.'; END IF;
  IF v_reward.status='unclaimed' THEN UPDATE public.gumbo_gift_rewards SET status='claimed',claimed_at=now() WHERE id=v_reward.id RETURNING * INTO v_reward; END IF;
  RETURN jsonb_build_object('success',true,'item_name',v_reward.item_name,'tier',v_reward.tier,'image_url',v_reward.image_url,'status',v_reward.status);
END $$;
REVOKE ALL ON FUNCTION public.redeem_gumbo_gift(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_gumbo_gift(uuid,uuid,uuid) TO anon,authenticated;

CREATE OR REPLACE FUNCTION public.admin_gumbo_gift_catalog()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT coalesce(public.is_admin(),false) THEN RAISE EXCEPTION 'Acesso negado.'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY tier,created_at DESC) FROM public.gumbo_gift_catalog g),'[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.admin_gumbo_gift_save(p_id uuid,p_tier integer,p_item_name text,p_description text,p_image_url text,p_reference_value numeric,p_quantity integer,p_is_active boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_row public.gumbo_gift_catalog%rowtype;
BEGIN
 IF NOT coalesce(public.is_admin(),false) THEN RAISE EXCEPTION 'Acesso negado.'; END IF;
 IF p_tier NOT IN (10,20,30,40,50) OR trim(coalesce(p_item_name,''))='' OR coalesce(p_quantity,-1)<0 OR coalesce(p_reference_value,-1)<0 THEN RAISE EXCEPTION 'Confira nível, nome, quantidade e valor do brinde.'; END IF;
 IF p_id IS NULL THEN
  INSERT INTO public.gumbo_gift_catalog(tier,item_name,description,image_url,reference_value,quantity,is_active)
  VALUES(p_tier,trim(p_item_name),nullif(trim(coalesce(p_description,'')),''),nullif(trim(coalesce(p_image_url,'')),''),p_reference_value,p_quantity,coalesce(p_is_active,true)) RETURNING * INTO v_row;
 ELSE
  UPDATE public.gumbo_gift_catalog SET tier=p_tier,item_name=trim(p_item_name),description=nullif(trim(coalesce(p_description,'')),''),image_url=nullif(trim(coalesce(p_image_url,'')),''),reference_value=p_reference_value,quantity=p_quantity,is_active=coalesce(p_is_active,true),updated_at=now() WHERE id=p_id RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'Brinde não encontrado.'; END IF;
 END IF;
 RETURN to_jsonb(v_row);
END $$;

CREATE OR REPLACE FUNCTION public.admin_gumbo_gift_activity()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT coalesce(public.is_admin(),false) THEN RAISE EXCEPTION 'Acesso negado.'; END IF;
 RETURN jsonb_build_object(
  'customers',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY updated_at DESC) FROM public.gumbo_loyalty_customers c),'[]'::jsonb),
  'rewards',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY unlocked_at DESC) FROM public.gumbo_gift_rewards r),'[]'::jsonb),
  'purchases',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY created_at DESC) FROM public.gumbo_loyalty_purchases p),'[]'::jsonb)
 );
END $$;

REVOKE ALL ON FUNCTION public.admin_gumbo_gift_catalog() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_gumbo_gift_save(uuid,integer,text,text,text,numeric,integer,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_gumbo_gift_activity() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_gumbo_gift_catalog() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gumbo_gift_save(uuid,integer,text,text,text,numeric,integer,boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gumbo_gift_activity() TO authenticated;


-- Confirmação administrativa usa o TikTok que o cliente já informou no checkout.
CREATE OR REPLACE FUNCTION public.admin_confirm_guest_payment_auto(p_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_handle text; v_result jsonb;
BEGIN
 IF NOT coalesce(public.is_admin(),false) THEN RAISE EXCEPTION 'Acesso negado.'; END IF;
 SELECT tiktok_username INTO v_handle FROM public.orders WHERE id=p_order_id FOR UPDATE;
 IF NOT FOUND OR trim(coalesce(v_handle,''))='' THEN RAISE EXCEPTION 'TikTok do cliente não encontrado neste pedido.'; END IF;
 v_result:=public.admin_confirm_guest_payment(p_order_id,v_handle);
 RETURN v_result;
END $$;
REVOKE ALL ON FUNCTION public.admin_confirm_guest_payment_auto(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_confirm_guest_payment_auto(uuid) TO authenticated;

COMMIT;
