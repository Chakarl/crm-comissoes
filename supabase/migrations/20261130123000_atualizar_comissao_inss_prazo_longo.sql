UPDATE public.tabela_comissao
SET comissao_pct = CASE tipo_proposta_codigo
  WHEN 'INSS_NOVO' THEN 2.85
  WHEN 'INSS_RENOV' THEN 2.30
END
WHERE tipo_proposta_codigo IN ('INSS_NOVO', 'INSS_RENOV')
  AND prazo_min = 85
  AND prazo_max = 999;
