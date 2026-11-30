export interface DadosContratoExtraidos {
  numero_proposta?: string;
  data_proposta?: string;
  tipo_proposta_codigo?: string;
  nome_cliente?: string;
  cpf_cliente?: string;
  telefone_cliente?: string;
  agencia_cliente?: string;
  conta_cliente?: string;
  valor_contratado?: string;
  valor_parcela?: string;
  margem_inicial_cliente?: string;
  taxa_juros?: string;
  prazo?: string;
}

const VALOR_MONETARIO = String.raw`(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?`;

function capturar(texto: string, rotulos: string[], valor: string): string | undefined {
  const lista = rotulos
    .sort((a, b) => b.length - a.length)
    .map((rotulo) => rotulo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const resultado = texto.match(
    new RegExp(`(?:${lista})\\s*(?:[:=\\-]\\s*)?${valor}`, "i")
  );
  return resultado?.[1]?.trim();
}

function dataIso(data: string | undefined): string | undefined {
  if (!data) return undefined;
  const partes = data.match(/^(\d{2})[./-](\d{2})[./-](\d{4})$/);
  return partes ? `${partes[3]}-${partes[2]}-${partes[1]}` : undefined;
}

function capturarRotuloEmLinha(
  linhas: string[],
  rotulo: RegExp,
  valor: RegExp
): string | undefined {
  for (let indice = 0; indice < linhas.length; indice += 1) {
    const linha = linhas[indice];
    const correspondencia = linha.match(rotulo);
    if (!correspondencia) continue;

    const inline = linha.slice(correspondencia[0].length).trim();
    const valorInline = inline.match(valor)?.[1];
    if (valorInline) return valorInline;

    const proximaLinha = linhas[indice + 1]?.trim();
    const valorProximaLinha = proximaLinha?.match(valor)?.[1];
    if (valorProximaLinha) return valorProximaLinha;
  }
  return undefined;
}

export function extrairDadosContrato(texto: string): DadosContratoExtraidos {
  const linhas = texto
    .replace(/\u00a0/g, " ")
    .split(/\r?\n/)
    .map((linha) => linha.trim())
    .filter(Boolean);
  const conteudo = linhas.join(" ");

  const cpf = capturarRotuloEmLinha(
    linhas,
    /^CPF(?:\s*:\s*|\s*$)/i,
    /^(\d{3}\D?\d{3}\D?\d{3}\D?\d{2})\b/
  )?.replace(/\D/g, "");

  const nome = capturarRotuloEmLinha(
    linhas,
    /^Nome(?:\s*:\s*|\s*$)/i,
    /^([\p{L}][\p{L}'’.-]*(?:\s+[\p{L}][\p{L}'’.-]*){1,5})$/u
  );

  const numeroProposta = conteudo.match(
    /número\s+da\s+proposta\s*[:=#-]?\s*([A-Z0-9][A-Z0-9./-]{3,})/i
  )?.[1] ?? conteudo.match(
    /(?:n[º°o.]?\s*(?:da\s*)?proposta|(?<!data da )proposta\s*(?:n[º°o.]?|número)?|n[º°o.]?\s*(?:do\s*)?contrato|contrato\s*(?:n[º°o.]?|número))\s*(?:[:=#-]\s*)?([A-Z0-9][A-Z0-9./-]{3,})/i
  )?.[1];

  const data = capturar(
    conteudo,
    [
      "data da proposta",
      "data proposta",
      "data de contratação",
      "data da contratação",
      "data da operação",
      "data do contrato",
      "data de assinatura",
    ],
    String.raw`[:\s-]*(\d{2}[./-]\d{2}[./-]\d{4})`
  );

  const valorContratado = capturar(
    conteudo,
    [
      "valor solicitado",
      "valor líquido recebido",
      "valor liberado",
      "valor financiado",
      "valor contratado",
      "valor do empréstimo",
      "valor da operação",
      "valor da proposta",
    ],
    String.raw`[:\s-]*(?:R\$\s*)?(${VALOR_MONETARIO})`
  );
  const valorParcela = capturar(
    conteudo,
    [
      "valor da parcela mensal",
      "valor da prestação mensal",
      "valor da prestacao mensal",
      "valor da parcela",
      "valor parcela",
      "prestação mensal",
      "prestacao mensal",
      "valor da prestação",
      "valor da prestacao",
      "parcela mensal",
      "valor mensal",
    ],
    String.raw`[:\s-]*(?:R\$\s*)?(${VALOR_MONETARIO})`
  );
  const margemInicialCliente = capturar(
    conteudo,
    [
      "margem consignável disponível",
      "margem consignavel disponivel",
      "margem disponível",
      "margem disponivel",
      "margem consignável",
      "margem consignavel",
    ],
    String.raw`[:\s-]*(?:R\$\s*)?(${VALOR_MONETARIO})`
  );
  const taxa = capturar(
    conteudo,
    ["taxa mensal de juros (%)", "taxa mensal de juros", "taxa efetiva de juros", "taxa de juros", "taxa mensal", "juros ao mês"],
    String.raw`[:\s-]*(\d+(?:[,.]\d+)?)\s*%?`
  );
  const prazo = capturar(
    conteudo,
    ["prazo em meses", "prazo do contrato", "prazo do financiamento", "prazo"],
    String.raw`[:\s-]*(\d{1,3})\s*(?:meses|mês|x)?`
  );
  const telefone = capturarRotuloEmLinha(
    linhas,
    /^(?:telefone do cliente|telefone celular|telefone|celular)\s*:?\s*/i,
    /^(\(?\d{2}\)?\s*\d{4,5}[-.\s]?\d{4})/
  );
  const agencia = capturarRotuloEmLinha(
    linhas,
    /^ag[eê]ncia(?:\s*:\s*|\s*$)/i,
    /^(\d{3,6}(?:-\d)?)\b/
  );
  const conta = capturarRotuloEmLinha(
    linhas,
    /^(?:número da conta|conta corrente|conta)\s*:?\s*/i,
    /^(\d{4,12}(?:-[0-9Xx])?)\b/
  );
  const conteudoNormalizado = conteudo
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const contratoInss = /\binss\b/i.test(conteudoNormalizado);
  const tipoPropostaCodigo = /13\s*[º°o]?\s*salario/i.test(conteudo)
    ? "DECIMO_TERCEIRO"
    : contratoInss && /\b(renovacao|renovado|renovar|refinanciamento)\b/i.test(conteudoNormalizado)
      ? "INSS_RENOV"
      : contratoInss && /\bnovo\b|\bnova\b|\bcredito\s+novo\b|\bemprestimo\s+novo\b/i.test(conteudoNormalizado)
        ? "INSS_NOVO"
      : undefined;

  return {
    ...(numeroProposta ? { numero_proposta: numeroProposta } : {}),
    ...(dataIso(data) ? { data_proposta: dataIso(data) } : {}),
    ...(tipoPropostaCodigo ? { tipo_proposta_codigo: tipoPropostaCodigo } : {}),
    ...(nome ? { nome_cliente: nome } : {}),
    ...(cpf?.length === 11 ? { cpf_cliente: cpf } : {}),
    ...(telefone ? { telefone_cliente: telefone } : {}),
    ...(agencia ? { agencia_cliente: agencia } : {}),
    ...(conta ? { conta_cliente: conta } : {}),
    ...(valorContratado ? { valor_contratado: valorContratado } : {}),
    ...(valorParcela ? { valor_parcela: valorParcela } : {}),
    ...(margemInicialCliente ? { margem_inicial_cliente: margemInicialCliente } : {}),
    ...(taxa ? { taxa_juros: taxa.replace(",", ".") } : {}),
    ...(prazo ? { prazo } : {}),
  };
}
