UPDATE public.tabela_comissao
SET comissao_pct = 1.84
WHERE tipo_proposta_codigo = 'INSS_RENOV'
  AND prazo_min = 85
  AND prazo_max = 999
  AND tiquete_min = 100;

UPDATE public.tabela_comissao
SET comissao_pct = 2.30
WHERE tipo_proposta_codigo = 'INSS_RENOV'
  AND prazo_min = 85
  AND prazo_max = 85
  AND tiquete_min = 20000.01;

INSERT INTO public.tabela_comissao (
  tipo_proposta_codigo,
  taxa_min,
  taxa_max,
  prazo_min,
  prazo_max,
  tiquete_min,
  comissao_pct,
  comissao_fixa
)
SELECT
  'INSS_RENOV',
  1,
  99.99,
  85,
  85,
  20000.01,
  2.30,
  NULL
WHERE NOT EXISTS (
  SELECT 1
  FROM public.tabela_comissao
  WHERE tipo_proposta_codigo = 'INSS_RENOV'
    AND prazo_min = 85
    AND prazo_max = 85
    AND tiquete_min = 20000.01
);
