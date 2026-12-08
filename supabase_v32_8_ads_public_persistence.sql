-- GUMBO STORE V32.8 — revalida leitura pública e persistência dos anúncios.
-- Execute no SQL Editor do MESMO projeto Supabase usado pela loja.
-- Não apaga anúncios nem arquivos; escrita continua exclusiva do administrador.

BEGIN;

ALTER TABLE public.store_ads ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON TABLE public.store_ads TO anon, authenticated;

DROP POLICY IF EXISTS "Public can read active Gumbo ads" ON public.store_ads;
CREATE POLICY "Public can read active Gumbo ads"
  ON public.store_ads FOR SELECT
  TO anon, authenticated
  USING (is_active IS TRUE);

DROP POLICY IF EXISTS "Admins can read all Gumbo ads" ON public.store_ads;
CREATE POLICY "Admins can read all Gumbo ads"
  ON public.store_ads FOR SELECT
  TO authenticated
  USING (public.is_admin());

UPDATE storage.buckets
SET public = TRUE
WHERE id = 'store-ads';

-- Verificação: anúncios ativos devem aparecer nesta consulta.
SELECT id, title, is_active, file_path, public_url, updated_at
FROM public.store_ads
WHERE is_active IS TRUE
ORDER BY sort_order ASC, created_at DESC;

COMMIT;
