export interface DadosContratoExtraidos {
  numero_proposta?: string;
  data_proposta?: string;
  nome_cliente?: string;
  cpf_cliente?: string;
  telefone_cliente?: string;
  agencia_cliente?: string;
  conta_cliente?: string;
  valor_contratado?: string;
  valor_parcela?: string;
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

export function extrairDadosContrato(texto: string): DadosContratoExtraidos {
  const conteudo = texto.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  const cpf = capturar(
    conteudo,
    ["CPF do cliente", "CPF do titular", "CPF/CNPJ", "CPF"],
    String.raw`(?:\D{0,12})(\d{3}\D?\d{3}\D?\d{3}\D?\d{2})`
  )?.replace(/\D/g, "");

  const nomeMatch = conteudo.match(
    /(?:nome(?: completo)?(?: do cliente| do titular| do proponente)?|cliente)\s*[:=-]\s*([A-ZÀ-Ý][A-ZÀ-Ý'’.-]*(?:\s+[A-ZÀ-Ý][A-ZÀ-Ý'’.-]*){1,5})/i
  );
  const nome = nomeMatch?.[1]
    ?.replace(/\s+(?:CPF|CNPJ|DATA|ENDEREÇO|TELEFONE|NASCIMENTO)\b.*$/i, "")
    .trim();

  const numeroProposta = conteudo.match(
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
    ["valor da parcela", "parcela mensal", "prestação mensal", "valor mensal"],
    String.raw`[:\s-]*(?:R\$\s*)?(${VALOR_MONETARIO})`
  );
  const taxa = capturar(
    conteudo,
    ["taxa efetiva de juros", "taxa de juros", "taxa mensal", "juros ao mês"],
    String.raw`[:\s-]*(\d+(?:[,.]\d+)?)\s*%?`
  );
  const prazo = capturar(
    conteudo,
    ["prazo do contrato", "prazo do financiamento", "prazo"],
    String.raw`[:\s-]*(\d{1,3})\s*(?:meses|mês|x)?`
  );
  const telefone = capturar(
    conteudo,
    ["telefone do cliente", "telefone celular", "telefone", "celular"],
    String.raw`[:\s-]*(\(?\d{2}\)?\s*\d{4,5}[-.\s]?\d{4})`
  );
  const agencia = capturar(
    conteudo,
    ["agência", "agencia"],
    String.raw`[:\s-]*(\d{3,6}(?:-\d)?)`
  );
  const conta = capturar(
    conteudo,
    ["número da conta", "conta corrente", "conta"],
    String.raw`[:\s-]*(\d{4,12}(?:-[0-9Xx])?)`
  );

  return {
    ...(numeroProposta ? { numero_proposta: numeroProposta } : {}),
    ...(dataIso(data) ? { data_proposta: dataIso(data) } : {}),
    ...(nome ? { nome_cliente: nome } : {}),
    ...(cpf?.length === 11 ? { cpf_cliente: cpf } : {}),
    ...(telefone ? { telefone_cliente: telefone } : {}),
    ...(agencia ? { agencia_cliente: agencia } : {}),
    ...(conta ? { conta_cliente: conta } : {}),
    ...(valorContratado ? { valor_contratado: valorContratado } : {}),
    ...(valorParcela ? { valor_parcela: valorParcela } : {}),
    ...(taxa ? { taxa_juros: taxa.replace(",", ".") } : {}),
    ...(prazo ? { prazo } : {}),
  };
}
