import { DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { extrairDadosContrato } from "@/lib/extrairDadosContrato";

export const runtime = "nodejs";
export const maxDuration = 60;

const TAMANHO_MAXIMO = 15 * 1024 * 1024;
const MAXIMO_PAGINAS = 100;

Object.assign(globalThis, {
  DOMMatrix: globalThis.DOMMatrix ?? DOMMatrix,
  ImageData: globalThis.ImageData ?? ImageData,
  Path2D: globalThis.Path2D ?? Path2D,
});

async function carregarParserPdf() {
  const { PDFParse } = await import("pdf-parse");
  PDFParse.setWorker(
    pathToFileURL(
      resolve(
        process.cwd(),
        "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"
      )
    ).href
  );
  return PDFParse;
}

async function usuarioAutenticado() {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: porAuthId } = await supabase
    .from("usuarios")
    .select("id")
    .eq("auth_id", user.id)
    .maybeSingle();
  if (porAuthId) return porAuthId;

  if (!user.email) return null;
  const { data: porEmail } = await supabase
    .from("usuarios")
    .select("id")
    .eq("email", user.email)
    .maybeSingle();
  return porEmail;
}

export async function POST(request: NextRequest) {
  try {
    const tamanhoRequisicao = Number(request.headers.get("content-length"));
    if (
      Number.isFinite(tamanhoRequisicao) &&
      tamanhoRequisicao > TAMANHO_MAXIMO + 1024 * 1024
    ) {
      return NextResponse.json(
        { error: "O PDF deve ter até 15 MB." },
        { status: 413 }
      );
    }

    const usuario = await usuarioAutenticado();
    if (!usuario) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const formulario = await request.formData();
    const arquivo = formulario.get("arquivo");
    if (!(arquivo instanceof File)) {
      return NextResponse.json(
        { error: "Selecione um arquivo PDF." },
        { status: 400 }
      );
    }
    if (arquivo.size === 0 || arquivo.size > TAMANHO_MAXIMO) {
      return NextResponse.json(
        { error: "O PDF deve ter até 15 MB." },
        { status: 400 }
      );
    }

    const bytes = new Uint8Array(await arquivo.arrayBuffer());
    if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
      return NextResponse.json(
        { error: "O arquivo selecionado não é um PDF válido." },
        { status: 400 }
      );
    }

    const PDFParse = await carregarParserPdf();
    const parser = new PDFParse({ data: bytes });
    try {
      const informacoes = await parser.getInfo();
      if (informacoes.total > MAXIMO_PAGINAS) {
        return NextResponse.json(
          { error: "O contrato deve ter no máximo 100 páginas." },
          { status: 413 }
        );
      }

      const resultado = await parser.getText();
      if (!resultado.text.trim()) {
        return NextResponse.json(
          {
            error:
              "Este PDF não contém texto selecionável (pode ser digitalizado). Você ainda pode anexá-lo e preencher os campos manualmente.",
          },
          { status: 422 }
        );
      }

      const campos = extrairDadosContrato(resultado.text);
      if (Object.keys(campos).length === 0) {
        return NextResponse.json(
          {
            error:
              "Não encontrei campos reconhecíveis neste contrato. Você ainda pode anexá-lo e preencher os campos manualmente.",
          },
          { status: 422 }
        );
      }

      return NextResponse.json({ campos });
    } finally {
      await parser.destroy();
    }
  } catch (error) {
    console.error("Erro ao extrair dados do contrato PDF:", error);
    return NextResponse.json(
      { error: "Não foi possível ler o PDF. Verifique se o arquivo está íntegro e tente novamente." },
      { status: 422 }
    );
  }
}
