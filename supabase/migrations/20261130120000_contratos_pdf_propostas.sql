ALTER TABLE public.propostas
ADD COLUMN IF NOT EXISTS contrato_pdf_path text;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'contratos-propostas',
  'contratos-propostas',
  false,
  15728640,
  ARRAY['application/pdf']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Usuários podem anexar seus contratos PDF" ON storage.objects;
CREATE POLICY "Usuários podem anexar seus contratos PDF"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'contratos-propostas'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

DROP POLICY IF EXISTS "Restringir inserção nos contratos PDF" ON storage.objects;
CREATE POLICY "Restringir inserção nos contratos PDF"
ON storage.objects
AS RESTRICTIVE
FOR INSERT
TO public
WITH CHECK (
  bucket_id <> 'contratos-propostas'
  OR (storage.foldername(name))[1] = auth.uid()::text
);

DROP POLICY IF EXISTS "Usuários podem ler contratos PDF permitidos" ON storage.objects;
CREATE POLICY "Usuários podem ler contratos PDF permitidos"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'contratos-propostas'
  AND (
    (storage.foldername(name))[1] = auth.uid()::text
    OR EXISTS (
      SELECT 1
      FROM public.usuarios
      WHERE auth_id = auth.uid()
        AND is_master = true
    )
  )
);

DROP POLICY IF EXISTS "Restringir leitura dos contratos PDF" ON storage.objects;
CREATE POLICY "Restringir leitura dos contratos PDF"
ON storage.objects
AS RESTRICTIVE
FOR SELECT
TO public
USING (
  bucket_id <> 'contratos-propostas'
  OR (storage.foldername(name))[1] = auth.uid()::text
  OR EXISTS (
    SELECT 1
    FROM public.usuarios
    WHERE auth_id = auth.uid()
      AND is_master = true
  )
);

DROP POLICY IF EXISTS "Usuários podem remover contratos PDF permitidos" ON storage.objects;
CREATE POLICY "Usuários podem remover contratos PDF permitidos"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'contratos-propostas'
  AND (
    (storage.foldername(name))[1] = auth.uid()::text
    OR EXISTS (
      SELECT 1
      FROM public.usuarios
      WHERE auth_id = auth.uid()
        AND is_master = true
    )
  )
);

DROP POLICY IF EXISTS "Restringir remoção dos contratos PDF" ON storage.objects;
CREATE POLICY "Restringir remoção dos contratos PDF"
ON storage.objects
AS RESTRICTIVE
FOR DELETE
TO public
USING (
  bucket_id <> 'contratos-propostas'
  OR (storage.foldername(name))[1] = auth.uid()::text
  OR EXISTS (
    SELECT 1
    FROM public.usuarios
    WHERE auth_id = auth.uid()
      AND is_master = true
  )
);

DROP POLICY IF EXISTS "Restringir atualização dos contratos PDF" ON storage.objects;
CREATE POLICY "Restringir atualização dos contratos PDF"
ON storage.objects
AS RESTRICTIVE
FOR UPDATE
TO public
USING (
  bucket_id <> 'contratos-propostas'
  OR (storage.foldername(name))[1] = auth.uid()::text
  OR EXISTS (
    SELECT 1
    FROM public.usuarios
    WHERE auth_id = auth.uid()
      AND is_master = true
  )
)
WITH CHECK (
  bucket_id <> 'contratos-propostas'
  OR (storage.foldername(name))[1] = auth.uid()::text
  OR EXISTS (
    SELECT 1
    FROM public.usuarios
    WHERE auth_id = auth.uid()
      AND is_master = true
  )
);
