"use client";

import { useState, useEffect, useRef } from "react";
import { createClient } from "@/lib/supabase";
import { useUsuario } from "@/hooks/useUsuario";
import { calcularComissao } from "@/lib/calcularComissao";
import { gerarParcelasConsorcio, gerarParcelaUnica } from "@/lib/gerarParcelas";
import { useRouter } from "next/navigation";
import { Loader2, CheckCircle, UserPlus, FileUp } from "lucide-react";
import { formatarNomeProprio } from "@/lib/formatarNome";
import { isTipoPropostaConsignado } from "@/lib/consignado";

const supabase = createClient();

interface TipoProposta {
  id: number;
  codigo: string;
  nome: string;
  categoria: string;
}

const TIPOS_SEM_TAXA = [
  "CONTA_PF","CONTA_PJ","PORT_SALARIO","PORT_INSS",
  "CAP_UNICO_1000","CAP_UNICO_2000","CAP_MENSAL_4800",
  "CAP_MENSAL_7200","CAP_MENSAL_3000","BB_DENTAL_MENSAL",
  "BB_DENTAL_ANUAL","CONSORCIO_IMOVEL","CONSORCIO_GERAL",
];

const TIPOS_SEM_PRAZO = [
  "CONTA_PF","CONTA_PJ","PORT_SALARIO","PORT_INSS",
  "CAP_UNICO_1000","CAP_UNICO_2000","CAP_MENSAL_4800",
  "CAP_MENSAL_7200","CAP_MENSAL_3000","BB_DENTAL_MENSAL",
  "BB_DENTAL_ANUAL","CONSORCIO_IMOVEL","CONSORCIO_GERAL",
];

const TIPOS_VALOR_FIXO: Record<string, number> = {
  CONTA_PF: 0,
  CONTA_PJ: 0,
  PORT_SALARIO: 0,
  PORT_INSS: 0,
  CAP_UNICO_1000: 1000,
  CAP_UNICO_2000: 2000,
  CAP_MENSAL_4800: 4800,
  CAP_MENSAL_7200: 7200,
  CAP_MENSAL_3000: 3000,
  BB_DENTAL_MENSAL: 0,
  BB_DENTAL_ANUAL: 0,
};

const TIPOS_SEM_NUMERO_PROPOSTA = [
  "CONTA_PF",
  "CONTA_PJ",
  "PORT_SALARIO",
  "PORT_INSS",
];

/* ─── Máscaras ─── */
function maskCPF(v: string) {
  return v
    .replace(/\D/g, "")
    .slice(0, 11)
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
}

function maskTelefone(v: string) {
  return v
    .replace(/\D/g, "")
    .slice(0, 11)
    .replace(/(\d{2})(\d)/, "($1) $2")
    .replace(/(\d{5})(\d{1,4})$/, "$1-$2");
}

function maskBRL(v: string) {
  const nums = v.replace(/\D/g, "");
  if (!nums) return "";
  const centavos = parseInt(nums, 10);
  return (centavos / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function parseBRL(v: string): number {
  const nums = v.replace(/\D/g, "");
  if (!nums) return 0;
  return parseInt(nums, 10) / 100;
}

export function PropostaForm() {
  const { usuario, loading: loadingUser } = useUsuario();
  const router = useRouter();
  const [tipos, setTipos] = useState<TipoProposta[]>([]);
  const [loading, setLoading] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [erroPdf, setErroPdf] = useState<string | null>(null);
  const [leituraPdf, setLeituraPdf] = useState<string | null>(null);
  const [contratoPdf, setContratoPdf] = useState<File | null>(null);
  const [processandoPdf, setProcessandoPdf] = useState(false);
  const contratoInputRef = useRef<HTMLInputElement>(null);

  const [buscandoCpf, setBuscandoCpf] = useState(false);
  const [clienteEncontrado, setClienteEncontrado] = useState(false);
  const [clienteId, setClienteId] = useState<string | null>(null);
  const [clienteMargem, setClienteMargem] = useState<number | null>(null);

  async function handleContratoPdfChange(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const arquivo = input.files?.[0];
    if (!arquivo) return;

    setErroPdf(null);
    setLeituraPdf(null);
    setErro(null);
    setResultado(null);
    if (!arquivo.name.toLowerCase().endsWith(".pdf")) {
      setContratoPdf(null);
      setErroPdf("Selecione um arquivo com extensão PDF.");
      input.value = "";
      return;
    }
    if (arquivo.size === 0 || arquivo.size > 15 * 1024 * 1024) {
      setContratoPdf(null);
      setErroPdf("O PDF deve ter até 15 MB.");
      input.value = "";
      return;
    }
    setContratoPdf(null);
    setProcessandoPdf(true);
    try {
      const assinatura = new TextDecoder().decode(
        await arquivo.slice(0, 5).arrayBuffer()
      );
      if (assinatura !== "%PDF-") {
        setContratoPdf(null);
        setErroPdf("O arquivo selecionado não é um PDF válido.");
        input.value = "";
        return;
      }

      setContratoPdf(arquivo);
      const dados = new FormData();
      dados.append("arquivo", arquivo);
      const resposta = await fetch("/api/propostas/extrair-pdf", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: dados,
      });
      const tipoConteudo = resposta.headers.get("content-type") || "";
      if (!tipoConteudo.includes("application/json")) {
        const caminhoResposta = new URL(resposta.url).pathname;
        if (caminhoResposta === "/login") {
          throw new Error("Sua sessão expirou. Entre novamente no CRM e tente ler o contrato.");
        }
        if (resposta.status === 404) {
          throw new Error("O serviço de leitura de contratos ainda não está disponível nesta versão publicada. Aguarde a atualização do deploy e tente novamente.");
        }
        throw new Error(`O serviço de leitura retornou uma resposta inesperada (HTTP ${resposta.status}). O PDF continua anexado; você pode preencher os dados manualmente.`);
      }

      const resultado = await resposta.json();
      if (!resposta.ok) {
        throw new Error(resultado.error || "Não foi possível ler o contrato.");
      }

      const campos = resultado.campos as {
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
      };
      const paraMascaraBRL = (valor?: string) => {
        if (!valor) return "";
        const numero = Number(valor.replace(/\./g, "").replace(",", "."));
        return Number.isFinite(numero) ? maskBRL(String(Math.round(numero * 100))) : "";
      };

      setForm((anterior) => ({
        ...anterior,
        ...(campos.numero_proposta ? { numero_proposta: campos.numero_proposta } : {}),
        ...(campos.data_proposta ? { data_proposta: campos.data_proposta } : {}),
        ...(campos.tipo_proposta_codigo
          ? { tipo_proposta_codigo: campos.tipo_proposta_codigo }
          : {}),
        ...(campos.nome_cliente ? { nome_cliente: campos.nome_cliente } : {}),
        ...(campos.cpf_cliente ? { cpf_cliente: maskCPF(campos.cpf_cliente) } : {}),
        ...(campos.telefone_cliente
          ? { telefone_cliente: maskTelefone(campos.telefone_cliente) }
          : {}),
        ...(campos.agencia_cliente
          ? { agencia_cliente: campos.agencia_cliente.replace(/\D/g, "").slice(0, 6) }
          : {}),
        ...(campos.conta_cliente ? { conta_cliente: campos.conta_cliente } : {}),
        ...(campos.valor_contratado
          ? { valor_contratado: paraMascaraBRL(campos.valor_contratado) }
          : {}),
        ...(campos.valor_parcela
          ? { valor_parcela: paraMascaraBRL(campos.valor_parcela) }
          : {}),
        ...(campos.margem_inicial_cliente
          ? { margem_inicial_cliente: paraMascaraBRL(campos.margem_inicial_cliente) }
          : {}),
        ...(campos.taxa_juros ? { taxa_juros: campos.taxa_juros } : {}),
        ...(campos.prazo ? { prazo: campos.prazo } : {}),
      }));
      setLeituraPdf("Dados identificados. Confira e complete os campos antes de salvar.");
    } catch (error) {
      setErroPdf(
        error instanceof Error ? error.message : "Não foi possível ler o contrato."
      );
    } finally {
      setProcessandoPdf(false);
    }
  }

  const [form, setForm] = useState({
    numero_proposta: "",
    data_proposta: new Date().toISOString().split("T")[0],
    tipo_proposta_codigo: "",
    nome_cliente: "",
    cpf_cliente: "",
    telefone_cliente: "",
    agencia_cliente: "",
    conta_cliente: "",
    valor_parcela: "",
    margem_inicial_cliente: "",
    valor_contratado: "",
    taxa_juros: "",
    prazo: "",
  });

  useEffect(() => {
    supabase
      .from("tipos_proposta")
      .select("*")
      .order("categoria, nome")
      .then(({ data }) => {
        if (data) setTipos(data);
      });
  }, []);

  useEffect(() => {
    const cpfLimpo = form.cpf_cliente.replace(/\D/g, "");

    if (cpfLimpo.length !== 11) {
      setClienteEncontrado(false);
      setClienteId(null);
      setClienteMargem(null);
      return;
    }

    setClienteEncontrado(false);
    setClienteId(null);
    setClienteMargem(null);

    const cpfMascara = `${cpfLimpo.slice(0, 3)}.${cpfLimpo.slice(3, 6)}.${cpfLimpo.slice(6, 9)}-${cpfLimpo.slice(9)}`;

    const timeout = setTimeout(async () => {
      setBuscandoCpf(true);
      try {
        const { data } = await supabase
          .from("clientes")
          .select("*")
          .or(`cpf.eq.${cpfMascara},cpf.eq.${cpfLimpo}`)
          .limit(1)
          .maybeSingle();

        if (data) {
          setClienteEncontrado(true);
          setClienteId(data.id);
          setClienteMargem(
            data.margem_disponivel == null ? null : Number(data.margem_disponivel)
          );
          setForm((prev) => ({
            ...prev,
            nome_cliente: data.nome || prev.nome_cliente,
            telefone_cliente: data.telefone ? maskTelefone(data.telefone) : prev.telefone_cliente,
            agencia_cliente: data.agencia || prev.agencia_cliente,
            conta_cliente: data.conta || prev.conta_cliente,
          }));
        } else {
          setClienteEncontrado(false);
          setClienteId(null);
          setClienteMargem(null);
        }
      } catch (err) {
        console.error("Erro busca CPF:", err);
        setClienteEncontrado(false);
        setClienteId(null);
        setClienteMargem(null);
      } finally {
        setBuscandoCpf(false);
      }
    }, 400);

    return () => clearTimeout(timeout);
  }, [form.cpf_cliente]);

  const precisaTaxa = !TIPOS_SEM_TAXA.includes(form.tipo_proposta_codigo);
  const precisaPrazo = !TIPOS_SEM_PRAZO.includes(form.tipo_proposta_codigo);
  const valorFixo = TIPOS_VALOR_FIXO[form.tipo_proposta_codigo];
  const precisaValor = valorFixo === undefined;
  const precisaNumeroProposta = !TIPOS_SEM_NUMERO_PROPOSTA.includes(form.tipo_proposta_codigo);
  const tipoSelecionado = tipos.find((tipo) => tipo.codigo === form.tipo_proposta_codigo);
  const propostaConsignada = isTipoPropostaConsignado(tipoSelecionado);
  const cpfCompleto = form.cpf_cliente.replace(/\D/g, "").length === 11;
  const margemConsignavelObrigatoria =
    propostaConsignada &&
    cpfCompleto &&
    !buscandoCpf &&
    (!clienteEncontrado || clienteMargem === null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!usuario) {
      setErro("Usuário não autenticado. Faça login novamente.");
      return;
    }
    setLoading(true);
    setErro(null);
    setResultado(null);

    let contratoPdfPath: string | null = null;
    let contratoPdfEnviado = false;
    let contratoPdfVinculado = false;
    try {
      // Validação do número de proposta
      if (precisaNumeroProposta && !form.numero_proposta.trim()) {
        throw new Error("Informe o número da proposta.");
      }

      // ★ VALIDAÇÃO — CPF e Nome obrigatórios
      const cpfLimpo = form.cpf_cliente.replace(/\D/g, "");
      if (cpfLimpo.length !== 11) {
        throw new Error("CPF é obrigatório (11 dígitos).");
      }
      if (!form.nome_cliente.trim()) {
        throw new Error("Nome do cliente é obrigatório.");
      }

      const valor = precisaValor ? parseBRL(form.valor_contratado) : (valorFixo ?? 0);
      const valorParcela = form.valor_parcela.trim() ? parseBRL(form.valor_parcela) : null;
      const margemInicialCliente = form.margem_inicial_cliente.trim() ? Number(form.margem_inicial_cliente) : null;
      if (
        form.margem_inicial_cliente.trim() &&
        (margemInicialCliente === null ||
          !Number.isFinite(margemInicialCliente) ||
          margemInicialCliente < 0)
      ) {
        throw new Error("Informe uma margem disponível válida, maior ou igual a zero.");
      }
      if (propostaConsignada && (!valorParcela || valorParcela <= 0)) {
        throw new Error("Informe um valor de parcela maior que zero para a contratação consignada.");
      }
      if (precisaValor && valor <= 0) throw new Error("Informe um valor contratado válido.");

      const taxa = precisaTaxa ? parseFloat(form.taxa_juros) : null;
      const prazo = precisaPrazo ? parseInt(form.prazo) : null;

      const calc = await calcularComissao({
        tipo_proposta_codigo: form.tipo_proposta_codigo,
        valor_contratado: valor,
        taxa_juros: taxa,
        prazo: prazo,
      });

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Usuário não autenticado. Faça login novamente.");

      if (contratoPdf) {
        contratoPdfPath = `${user.id}/${crypto.randomUUID()}.pdf`;
        const { error: erroUpload } = await supabase.storage
          .from("contratos-propostas")
          .upload(contratoPdfPath, contratoPdf, {
            contentType: "application/pdf",
            upsert: false,
          });
        if (erroUpload) {
          throw new Error(
            `Não foi possível anexar o contrato PDF: ${erroUpload.message}. Verifique se a migração de contratos foi aplicada.`
          );
        }
        contratoPdfEnviado = true;
      }

      // ---------- CLIENTE ----------
      const cpfMascara = `${cpfLimpo.slice(0, 3)}.${cpfLimpo.slice(3, 6)}.${cpfLimpo.slice(6, 9)}-${cpfLimpo.slice(9)}`;
      const { data: clienteExistente, error: erroExistente } = await supabase
        .from("clientes")
        .select("id, margem_disponivel")
        .or(`cpf.eq.${cpfMascara},cpf.eq.${cpfLimpo}`)
        .limit(1)
        .maybeSingle();

      if (erroExistente) throw erroExistente;

      let idCliente = clienteExistente?.id || clienteId;
      let margemAtual =
        clienteExistente?.margem_disponivel == null
          ? null
          : Number(clienteExistente.margem_disponivel);

      if (
        propostaConsignada &&
        !clienteExistente &&
        !idCliente &&
        (margemInicialCliente === null || margemInicialCliente < valorParcela!)
      ) {
        throw new Error(
          "Informe a margem disponível inicial do cliente. Ela precisa ser igual ou maior que o valor da parcela."
        );
      }

      if (!idCliente) {
        const { data: novoCli, error: errCli } = await supabase
          .from("clientes")
          .insert({
            nome: formatarNomeProprio(form.nome_cliente),
            cpf: cpfMascara,
            telefone: form.telefone_cliente.replace(/\D/g, "") || null,
            agencia: form.agencia_cliente || null,
            conta: form.conta_cliente || null,
            margem_disponivel: propostaConsignada ? margemInicialCliente : null,
            data_cadastro: form.data_proposta,
            usuario_id: usuario.id,
          })
          .select("id, margem_disponivel")
          .single();
        if (errCli) throw errCli;
        idCliente = novoCli.id;
        margemAtual =
          novoCli.margem_disponivel == null
            ? null
            : Number(novoCli.margem_disponivel);
      }

      if (propostaConsignada) {
        if (margemAtual === null) {
          if (margemInicialCliente === null || margemInicialCliente < valorParcela!) {
            throw new Error(
              "Este cliente não tem margem cadastrada. Informe uma margem disponível igual ou maior que a parcela para continuar."
            );
          }

          const { data: clienteAtualizado, error: erroMargem } = await supabase
            .from("clientes")
            .update({ margem_disponivel: margemInicialCliente })
            .eq("id", idCliente)
            .is("margem_disponivel", null)
            .select("margem_disponivel")
            .maybeSingle();

          if (erroMargem) throw erroMargem;

          if (clienteAtualizado) {
            margemAtual = Number(clienteAtualizado.margem_disponivel);
          } else {
            const { data: clienteRecarregado, error: erroRecarregar } = await supabase
              .from("clientes")
              .select("margem_disponivel")
              .eq("id", idCliente)
              .maybeSingle();

            if (erroRecarregar) throw erroRecarregar;
            margemAtual =
              clienteRecarregado?.margem_disponivel == null
                ? null
                : Number(clienteRecarregado.margem_disponivel);
          }
        }

        if (margemAtual === null) {
          throw new Error(
            "Não foi possível salvar a margem do cliente. Verifique suas permissões e tente novamente."
          );
        }
        if (margemAtual < valorParcela!) {
          throw new Error(
            `Margem disponível insuficiente. Saldo atual: ${margemAtual.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}.`
          );
        }
      }
      // ---------- PROPOSTA ----------
      const { data: proposta, error: errProp } = await supabase
        .from("propostas")
        .insert({
          numero_proposta: form.numero_proposta.trim() || "",
          data_proposta: form.data_proposta,
          tipo_proposta_codigo: form.tipo_proposta_codigo,
          nome_cliente: formatarNomeProprio(form.nome_cliente),
          cpf_cliente: cpfMascara,
          telefone_cliente: form.telefone_cliente.replace(/\D/g, "") || null,
          agencia_cliente: form.agencia_cliente || null,
          conta_cliente: form.conta_cliente || null,
          valor_contratado: valor,
          valor_parcela: propostaConsignada ? valorParcela : null,
          taxa_juros: taxa,
          prazo: prazo,
          prazo_meses: prazo,
          comissao_pct: calc.comissao_pct,
          comissao_total: calc.comissao_total,
          is_consorcio: calc.is_consorcio,
          cliente_id: idCliente,
          user_id: user.id,
          usuario_id: usuario.id,
          contrato_pdf_path: contratoPdfPath,
        })
        .select()
        .single();

      if (errProp) throw errProp;
      contratoPdfVinculado = Boolean(contratoPdfPath);

      // ---------- PARCELAS ----------
      let parcelas;
      if (calc.is_consorcio) {
        parcelas = gerarParcelasConsorcio({
          proposta_id: proposta.id,
          data_proposta: form.data_proposta,
          comissao_total: calc.comissao_total,
          tipo_proposta_codigo: form.tipo_proposta_codigo,
        });
      } else {
        parcelas = gerarParcelaUnica({
          proposta_id: proposta.id,
          data_proposta: form.data_proposta,
          comissao_total: calc.comissao_total,
        });
      }

      const { error: errParc } = await supabase
        .from("parcelas_comissao")
        .insert(parcelas);
      if (errParc) {
        const { data: propostaRemovida, error: erroRollback } = await supabase
          .from("propostas")
          .delete()
          .eq("id", proposta.id)
          .select("id")
          .maybeSingle();

        if (erroRollback || !propostaRemovida) {
          throw new Error(
            `Não foi possível registrar as parcelas nem remover a proposta criada. Verifique a proposta ${proposta.numero_proposta || proposta.id}.`
          );
        }
        contratoPdfVinculado = false;
        throw errParc;
      }

      const pctStr = calc.comissao_pct
        ? `${calc.comissao_pct}%`
        : `R$ ${calc.comissao_fixa?.toFixed(2)} (fixo)`;

      setResultado(
        `✅ Proposta salva! Comissão: ${pctStr} → R$ ${calc.comissao_total.toFixed(2)}` +
          (calc.is_consorcio
            ? ` (dividida em ${parcelas.length} parcelas de R$ ${parcelas[0].valor.toFixed(2)})`
            : "") +
          (propostaConsignada ? ` Parcela de ${valorParcela?.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} descontada da margem do cliente.` : "")
      );

      setForm({
        numero_proposta: "",
        data_proposta: new Date().toISOString().split("T")[0],
        tipo_proposta_codigo: "",
        nome_cliente: "",
        cpf_cliente: "",
        telefone_cliente: "",
        agencia_cliente: "",
        conta_cliente: "",
        valor_parcela: "",
        margem_inicial_cliente: "",
        valor_contratado: "",
        taxa_juros: "",
        prazo: "",
      });
      setClienteEncontrado(false);
      setClienteId(null);
      setClienteMargem(null);
      setContratoPdf(null);
      setErroPdf(null);
      setLeituraPdf(null);
      if (contratoInputRef.current) contratoInputRef.current.value = "";
    } catch (err: any) {
      let mensagem = err.message || "Erro ao salvar";
      if (contratoPdfPath && contratoPdfEnviado && !contratoPdfVinculado) {
        try {
          const { error: erroRemoverPdf } = await supabase.storage
            .from("contratos-propostas")
            .remove([contratoPdfPath]);
          if (erroRemoverPdf) {
            mensagem += ` O contrato PDF temporário também não pôde ser removido: ${erroRemoverPdf.message}`;
          }
        } catch (erroRemoverPdf) {
          const detalhe = erroRemoverPdf instanceof Error
            ? erroRemoverPdf.message
            : "falha inesperada";
          mensagem += ` O contrato PDF temporário também não pôde ser removido: ${detalhe}`;
        }
      }
      setErro(mensagem);
    } finally {
      setLoading(false);
    }
  }

  const categorias = tipos.reduce<Record<string, TipoProposta[]>>((acc, t) => {
    if (!acc[t.categoria]) acc[t.categoria] = [];
    acc[t.categoria].push(t);
    return acc;
  }, {});

  if (loadingUser) {
    return <p className="text-sm text-gray-500">Carregando usuário...</p>;
  }

  return (
    <div className="flex justify-center">
      <form onSubmit={handleSubmit} className="space-y-4 w-full max-w-2xl">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <label className="mb-2 block text-sm font-medium">
            Anexar contrato em PDF (opcional)
          </label>
          <input
            ref={contratoInputRef}
            type="file"
            accept="application/pdf,.pdf"
            onChange={handleContratoPdfChange}
            disabled={loading || processandoPdf}
            className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-blue-50 file:px-4 file:py-2 file:font-medium file:text-blue-700 hover:file:bg-blue-100"
          />
          <p className="mt-2 text-xs text-slate-500">
            PDF pesquisável de até 15 MB. Os dados reconhecidos serão preenchidos para sua conferência; o contrato ficará anexado à proposta.
          </p>
          {processandoPdf && (
            <p className="mt-2 flex items-center gap-2 text-sm text-blue-700">
              <Loader2 className="h-4 w-4 animate-spin" />
              Lendo dados do contrato...
            </p>
          )}
          {contratoPdf && !processandoPdf && (
            <p className="mt-2 flex items-center gap-2 text-sm text-slate-700">
              <FileUp className="h-4 w-4" />
              {contratoPdf.name}
            </p>
          )}
          {leituraPdf && (
            <p className="mt-2 text-sm text-emerald-700">{leituraPdf}</p>
          )}
          {erroPdf && (
            <p role="alert" className="mt-2 text-sm text-amber-700">{erroPdf}</p>
          )}
        </div>

        {/* Nº Proposta + Data */}
        <div className={`grid gap-4 ${precisaNumeroProposta ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"}`}>
          {precisaNumeroProposta && (
            <div>
              <label className="block text-sm font-medium mb-1">Nº Proposta</label>
              <input
                required
                type="text"
                value={form.numero_proposta}
                onChange={(e) => setForm({ ...form, numero_proposta: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm"
                placeholder="Ex: 123456"
              />
            </div>
          )}
          <div>
            <label className="block text-sm font-medium mb-1">Data</label>
            <input
              required
              type="date"
              value={form.data_proposta}
              onChange={(e) => setForm({ ...form, data_proposta: e.target.value })}
              className="w-full border rounded-lg px-3 py-2 text-sm"
            />
          </div>
        </div>

        {/* Tipo de Proposta */}
        <div>
          <label className="block text-sm font-medium mb-1">Tipo de Proposta</label>
          <select
            required
            value={form.tipo_proposta_codigo}
            onChange={(e) => setForm({ ...form, tipo_proposta_codigo: e.target.value })}
            className="w-full border rounded-lg px-3 py-2 text-sm"
          >
            <option value="">Selecione...</option>
            {Object.entries(categorias).map(([cat, lista]) => (
              <optgroup key={cat} label={cat}>
                {lista.map((t) => (
                  <option key={t.codigo} value={t.codigo}>
                    {t.nome}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        {/* CPF com busca automática */}
        <div>
          <label className="block text-sm font-medium mb-1">
            CPF <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <input
              required
              type="text"
              inputMode="numeric"
              value={form.cpf_cliente}
              onChange={(e) => setForm({ ...form, cpf_cliente: maskCPF(e.target.value) })}
              className="w-full border rounded-lg px-3 py-2 pr-10 text-sm"
              placeholder="000.000.000-00"
            />
            <div className="absolute right-3 top-1/2 -translate-y-1/2">
              {buscandoCpf && <Loader2 className="w-4 h-4 text-blue-500 animate-spin" />}
              {!buscandoCpf && clienteEncontrado && <CheckCircle className="w-4 h-4 text-emerald-500" />}
            </div>
          </div>

          {cpfCompleto && !buscandoCpf && (
            <div className={`mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium ${
              clienteEncontrado
                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                : "bg-amber-50 text-amber-700 border border-amber-200"
            }`}>
              {clienteEncontrado ? (
                <>
                  <CheckCircle className="w-3 h-3" />
                  Cliente encontrado — campos preenchidos
                </>
              ) : (
                <>
                  <UserPlus className="w-3 h-3" />
                  Novo cliente — preencha os dados
                </>
              )}
            </div>
          )}
        </div>

        {propostaConsignada && (!clienteEncontrado || clienteMargem === null) ? (
          <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-4">
            <label className="block text-sm font-medium mb-1">
              Margem consignável disponível do cliente (R$)
              {margemConsignavelObrigatoria ? " (obrigatória)" : " (opcional)"}
            </label>
            <input
              type="number"
              step="0.01"
              inputMode="decimal"
              required={margemConsignavelObrigatoria}
              value={form.margem_inicial_cliente}
              onChange={(e) => setForm({ ...form, margem_inicial_cliente: e.target.value })}
              className="w-full border border-blue-300 rounded-lg px-3 py-2 text-sm bg-white"
              placeholder="Ex: 500,00"
            />
            <p className="mt-1 text-xs text-slate-600">Se informada, a parcela será abatida da margem após salvar.</p>
          </div>
        ) : propostaConsignada && clienteMargem !== null ? (
          <p className="text-sm text-gray-600">
            Margem disponível:{" "}
            <strong>
              {clienteMargem.toLocaleString("pt-BR", {
                style: "currency",
                currency: "BRL",
              })}
            </strong>
          </p>
        ) : null}
        {/* Nome */}
        <div>
          <label className="block text-sm font-medium mb-1">Nome do Cliente</label>
          <input
            required
            type="text"
            value={form.nome_cliente}
            onChange={(e) => setForm({ ...form, nome_cliente: e.target.value })}
            className="w-full border rounded-lg px-3 py-2 text-sm"
            placeholder="Nome completo"
          />
        </div>

        {/* Telefone + Agência + Conta */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Telefone</label>
            <input
              type="text"
              inputMode="numeric"
              value={form.telefone_cliente}
              onChange={(e) => setForm({ ...form, telefone_cliente: maskTelefone(e.target.value) })}
              className="w-full border rounded-lg px-3 py-2 text-sm"
              placeholder="(00) 00000-0000"
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Agência</label>
            <input
              type="text"
              inputMode="numeric"
              value={form.agencia_cliente}
              onChange={(e) => setForm({ ...form, agencia_cliente: e.target.value.replace(/\D/g, "").slice(0, 6) })}
              className="w-full border rounded-lg px-3 py-2 text-sm"
              placeholder="0000"
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Conta</label>
            <input
              type="text"
              value={form.conta_cliente}
              onChange={(e) => setForm({ ...form, conta_cliente: e.target.value.replace(/[^0-9Xx-]/g, "").slice(0, 15) })}
              className="w-full border rounded-lg px-3 py-2 text-sm"
              placeholder="00000-0"
            />
          </div>
        </div>

        {/* Valor Contratado */}
        {precisaValor && (
          <div>
            <label className="block text-sm font-medium mb-1">Valor Contratado</label>
            <input
              required
              type="text"
              inputMode="numeric"
              value={form.valor_contratado}
              onChange={(e) => setForm({ ...form, valor_contratado: maskBRL(e.target.value) })}
              className="w-full border rounded-lg px-3 py-2 text-sm"
              placeholder="R$ 0,00"
            />
          </div>
        )}

        {propostaConsignada && (
          <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-4">
            <label className="block text-sm font-medium mb-1">Valor da Parcela (R$)</label>
            <input
              required
              type="text"
              inputMode="numeric"
              value={form.valor_parcela}
              onChange={(e) => setForm({ ...form, valor_parcela: maskBRL(e.target.value) })}
              className="w-full border rounded-lg px-3 py-2 text-sm bg-white"
              placeholder="R$ 0,00"
            />
            <p className="mt-1 text-xs text-slate-600">
              Obrigatório para consignado. Ao salvar, esse valor será descontado da margem disponível do cliente.
            </p>
          </div>
        )}
        {/* Taxa de Juros */}
        {precisaTaxa && (
          <div>
            <label className="block text-sm font-medium mb-1">Taxa de Juros (% a.m)</label>
            <input
              required
              type="number"
              step="0.01"
              min="0"
              value={form.taxa_juros}
              onChange={(e) => setForm({ ...form, taxa_juros: e.target.value })}
              className="w-full border rounded-lg px-3 py-2 text-sm"
              placeholder="Ex: 2.15"
            />
          </div>
        )}

        {/* Prazo */}
        {precisaPrazo && (
          <div>
            <label className="block text-sm font-medium mb-1">Prazo (meses)</label>
            <input
              required
              type="number"
              min="1"
              value={form.prazo}
              onChange={(e) => setForm({ ...form, prazo: e.target.value })}
              className="w-full border rounded-lg px-3 py-2 text-sm"
              placeholder="Ex: 60"
            />
          </div>
        )}

        {/* Botão */}
        <button
          type="submit"
          disabled={loading || processandoPdf}
          className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 rounded-lg transition disabled:opacity-50"
        >
          {loading ? "Salvando..." : "Salvar Proposta"}
        </button>

        {/* Feedback */}
        {resultado && (
          <div className="p-3 bg-green-50 border border-green-200 text-green-800 rounded-lg text-sm">
            {resultado}
          </div>
        )}
        {erro && (
          <div className="p-3 bg-red-50 border border-red-200 text-red-800 rounded-lg text-sm">
            ❌ {erro}
          </div>
        )}
      </form>
    </div>
  );
}
