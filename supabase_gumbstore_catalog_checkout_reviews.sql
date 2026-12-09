-- GUMBSTORE — catálogo digital, aviso de Pix com baixa de estoque e avaliações públicas.
-- IMPORTANTE: esta migração NÃO zera nem inicializa estoque e NÃO apaga pedidos ou avaliações.
-- Pré-requisito: migrações V32.7 de reserva de estoque e segurança de pedido já aplicadas.
-- Execute uma única vez no SQL Editor do Supabase conectado ao projeto da loja.

BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.store_settings') IS NULL THEN
    RAISE EXCEPTION 'Tabela public.store_settings não encontrada.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.store_settings WHERE id=1) THEN
    RAISE EXCEPTION 'Configuração da loja (store_settings.id=1) não encontrada.';
  END IF;
  IF to_regclass('public.orders') IS NULL
     OR to_regclass('public.order_items') IS NULL
     OR to_regclass('public.products') IS NULL
     OR to_regclass('public.product_stock_reservations') IS NULL
     OR to_regclass('public.product_stock_movements') IS NULL
     OR to_regclass('public.payments') IS NULL
  THEN
    RAISE EXCEPTION 'Schema incompleto: confira as migrações V32.7 de pedidos e estoque antes de continuar.';
  END IF;
  IF to_regprocedure('public.gumbo_guest_order_token_valid(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'Função de validação do token do pedido não encontrada. Execute primeiro a migração de segurança V32.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='orders' AND column_name='guest_access_token'
  ) THEN
    RAISE EXCEPTION 'orders.guest_access_token não existe.';
  END IF;
END;
$preflight$;

-- O catálogo não usa mais alternância online/offline no painel. Mantém o checkout liberado.
UPDATE public.store_settings SET online=true WHERE id=1;

-- A baixa passa a ocorrer quando o cliente declara que fez o Pix.
-- O pagamento permanece pendente: o clique do cliente NÃO é confirmação bancária.
DO $constraint$
BEGIN
  ALTER TABLE public.product_stock_movements
    DROP CONSTRAINT IF EXISTS product_stock_movements_movement_type_check;
  ALTER TABLE public.product_stock_movements
    ADD CONSTRAINT product_stock_movements_movement_type_check
    CHECK (movement_type IN ('delivery','pix_submitted'));
END;
$constraint$;

CREATE OR REPLACE FUNCTION public.request_guest_payment_verification(
  p_order_id uuid,
  p_access_token uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item record;
  v_reservation public.product_stock_reservations%ROWTYPE;
  v_stock integer;
  v_reserved integer;
BEGIN
  IF p_order_id IS NULL OR p_access_token IS NULL
     OR NOT public.gumbo_guest_order_token_valid(p_order_id,p_access_token) THEN
    RAISE EXCEPTION 'Pedido não encontrado ou credencial inválida.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id=p_order_id AND guest_access_token=p_access_token
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado ou credencial inválida.'; END IF;

  -- Repetição segura: não desconta estoque duas vezes.
  IF v_order.status='awaiting_verification' THEN
    RETURN jsonb_build_object('success',true,'status','awaiting_verification','already_submitted',true,'payment_confirmed',false);
  END IF;
  IF v_order.status <> 'awaiting_payment' THEN
    RETURN jsonb_build_object('success',false,'status',v_order.status,'message','Este pedido não pode mais receber o aviso de Pix.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.payments WHERE order_id=p_order_id) THEN
    RAISE EXCEPTION 'Registro de pagamento não encontrado.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.order_items WHERE order_id=p_order_id) THEN
    RAISE EXCEPTION 'O pedido não possui produtos.';
  END IF;

  -- Valida todas as reservas antes de alterar qualquer quantidade.
  FOR v_item IN
    SELECT oi.product_id, sum(oi.quantity)::integer AS quantity
    FROM public.order_items oi
    WHERE oi.order_id=p_order_id
    GROUP BY oi.product_id
    ORDER BY oi.product_id
  LOOP
    SELECT * INTO v_reservation
    FROM public.product_stock_reservations r
    WHERE r.order_id=p_order_id AND r.product_id=v_item.product_id
    FOR UPDATE;
    IF NOT FOUND OR v_reservation.status <> 'reserved'
       OR v_reservation.quantity <> v_item.quantity THEN
      RAISE EXCEPTION 'Reserva de estoque ausente ou inconsistente para um produto do pedido.';
    END IF;

    SELECT p.stock,p.stock_reserved INTO v_stock,v_reserved
    FROM public.products p
    WHERE p.id=v_item.product_id
    FOR UPDATE;
    IF NOT FOUND OR v_stock < v_item.quantity OR v_reserved < v_item.quantity THEN
      RAISE EXCEPTION 'Estoque reservado inconsistente. Nenhuma baixa foi concluída.';
    END IF;
  END LOOP;

  -- Converte cada reserva em baixa física dentro da mesma transação.
  FOR v_item IN
    SELECT oi.product_id, sum(oi.quantity)::integer AS quantity
    FROM public.order_items oi
    WHERE oi.order_id=p_order_id
    GROUP BY oi.product_id
    ORDER BY oi.product_id
  LOOP
    UPDATE public.products
    SET stock=stock-v_item.quantity,
        stock_reserved=stock_reserved-v_item.quantity,
        updated_at=now()
    WHERE id=v_item.product_id;

    UPDATE public.product_stock_reservations
    SET status='consumed',updated_at=now()
    WHERE order_id=p_order_id AND product_id=v_item.product_id AND status='reserved';

    INSERT INTO public.product_stock_movements(order_id,product_id,quantity,movement_type)
    VALUES(p_order_id,v_item.product_id,v_item.quantity,'pix_submitted')
    ON CONFLICT (order_id,product_id,movement_type) DO NOTHING;
  END LOOP;

  UPDATE public.orders
  SET status='awaiting_verification',
      rejection_reason=NULL,
      updated_at=now()
  WHERE id=p_order_id;

  -- Não atualizamos payments.status: continua pendente até conferência manual do banco.
  RETURN jsonb_build_object(
    'success',true,
    'status','awaiting_verification',
    'stock_deducted',true,
    'payment_confirmed',false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_guest_payment_verification(uuid,uuid) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.request_guest_payment_verification(uuid,uuid) TO anon;

-- Avaliação aberta a qualquer visitante. Continua pendente até aprovação no painel.
CREATE OR REPLACE FUNCTION public.submit_public_review(
  p_tiktok_username text,
  p_rating integer,
  p_text text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_username text := lower(regexp_replace(trim(coalesce(p_tiktok_username,'')), '^@+', ''));
  v_comment text := trim(coalesce(p_text,''));
BEGIN
  IF v_username !~ '^[a-z0-9._]{2,24}$' THEN
    RAISE EXCEPTION 'Informe um usuário válido do TikTok.';
  END IF;
  IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
    RAISE EXCEPTION 'A nota deve estar entre 1 e 5.';
  END IF;
  IF length(v_comment) < 3 OR length(v_comment) > 1000 THEN
    RAISE EXCEPTION 'O comentário deve ter entre 3 e 1000 caracteres.';
  END IF;

  -- Pequena proteção contra envios repetidos em sequência pelo mesmo @.
  PERFORM pg_advisory_xact_lock(hashtextextended('gumbstore-review:'||v_username,0));
  IF EXISTS (
    SELECT 1 FROM public.reviews r
    WHERE lower(regexp_replace(coalesce(r.tiktok_username,''),'^@+',''))=v_username
      AND r.created_at > now() - interval '10 minutes'
  ) THEN
    RAISE EXCEPTION 'Já recebemos uma avaliação recente deste @. Tente novamente mais tarde.';
  END IF;

  INSERT INTO public.reviews(customer_id,order_id,tiktok_username,rating,text,status)
  VALUES(NULL,NULL,v_username,p_rating,v_comment,'pending');

  RETURN jsonb_build_object('success',true,'status','pending');
END;
$$;

REVOKE ALL ON FUNCTION public.submit_public_review(text,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_public_review(text,integer,text) TO anon,authenticated;

COMMIT;

-- Verificação pós-migração: status de pagamento continua separado do aviso do cliente.
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS arguments, p.prosecdef AS security_definer
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public'
  AND p.proname IN ('request_guest_payment_verification','submit_public_review')
ORDER BY p.proname;
