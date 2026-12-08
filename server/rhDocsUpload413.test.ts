/**
 * 8 dez 2026: carregar documentos de RH dava "Unexpected token 'R', "Request
 * En"... is not valid JSON" — a Vercel cortava o pedido (>4,5 MB) com um 413
 * em texto. Fotos reduzidas, nada acima de ~3 MB, pedidos abaixo do limite e
 * erros em texto legíveis.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DOC_REQUEST_MAX_BASE64_CHARS, DOC_REQUEST_MAX_FILES, docTooLargeMessage, groupForRequests } from "../client/src/lib/docUpload";
import { assertTrpcResponse, nonJsonErrorMessage } from "../client/src/lib/trpcFetch";

const src = (p: string) => readFileSync(path.resolve(__dirname, "..", p), "utf8");
const VERCEL_BODY_LIMIT = 4_500_000;
const f = (chars: number, name = "x") => ({ fileBase64: "a".repeat(chars), mimeType: "image/jpeg", fileName: name });

describe("limites do pedido", () => {
  it("um pedido cheio (com folga para o JSON à volta) cabe no limite da Vercel", () => {
    expect(DOC_REQUEST_MAX_BASE64_CHARS + 50_000).toBeLessThan(VERCEL_BODY_LIMIT);
  });
  it("o máximo de ficheiros por pedido é o mesmo do servidor (.max(10))", () => {
    expect(DOC_REQUEST_MAX_FILES).toBe(10);
    expect(src("server/rhRouter.ts")).toMatch(/fileName: z\.string\(\)\.max\(200\),\s*label: z\.string\(\)\.max\(255\)\.optional\(\),\s*\}\)\)\.min\(1\)\.max\(10\)/);
  });
});

describe("groupForRequests", () => {
  it("2-3 fotos pequenas continuam a ir num só pedido (uma entrega, como antes)", () => {
    const g = groupForRequests([f(500_000, "frente"), f(600_000, "verso"), f(400_000, "outro")]);
    expect(g).toHaveLength(1);
    expect(g[0].map((x) => x.fileName)).toEqual(["frente", "verso", "outro"]);
  });
  it("parte quando a soma passaria do limite, mantendo a ordem", () => {
    const g = groupForRequests([f(2_000_000, "a"), f(2_000_000, "b"), f(2_000_000, "c")]);
    expect(g.map((x) => x.map((y) => y.fileName))).toEqual([["a", "b"], ["c"]]);
    for (const grp of g) expect(grp.reduce((s, x) => s + x.fileBase64.length, 0)).toBeLessThanOrEqual(DOC_REQUEST_MAX_BASE64_CHARS);
  });
  it("nunca mais de 10 ficheiros por pedido", () => {
    const g = groupForRequests(Array.from({ length: 23 }, (_, i) => f(10, String(i))));
    expect(g.map((x) => x.length)).toEqual([10, 10, 3]);
  });
  it("lista vazia → nenhum pedido", () => {
    expect(groupForRequests([])).toEqual([]);
  });
});

describe("mensagens", () => {
  it("ficheiro grande: diz o nome, o que fazer e que nada foi enviado", () => {
    const m = docTooLargeMessage(["cc.jpg"]);
    expect(m).toContain("Ficheiro demasiado grande");
    expect(m).toContain("cc.jpg");
    expect(m).toContain("Nada foi enviado");
    expect(docTooLargeMessage(["a.pdf", "b.pdf"])).toContain("Ficheiros demasiado grandes");
  });
});

describe("assertTrpcResponse (cliente tRPC)", () => {
  const res = (status: number, type: string | null) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(type ? { "content-type": type } : {}) });
  it("respostas OK e erros do tRPC (JSON) passam como antes", () => {
    expect(() => assertTrpcResponse(res(200, "application/json"))).not.toThrow();
    expect(() => assertTrpcResponse(res(403, "application/json"))).not.toThrow();
    expect(() => assertTrpcResponse(res(500, "application/json; charset=utf-8"))).not.toThrow();
  });
  it("413 em texto da Vercel → mensagem legível, sem 'Unexpected token'", () => {
    expect(() => assertTrpcResponse(res(413, "text/plain"))).toThrow(nonJsonErrorMessage(413));
    expect(nonJsonErrorMessage(413)).toMatch(/demasiado grande/);
  });
  it("504 e outros erros sem JSON também", () => {
    expect(() => assertTrpcResponse(res(504, "text/html"))).toThrow(/demorou demasiado/);
    expect(() => assertTrpcResponse(res(502, null))).toThrow(/HTTP 502/);
  });
});

describe("os ecrãs usam o caminho novo", () => {
  it("compressão das fotos a 2000 px (os PDFs ficam iguais)", () => {
    const lib = src("client/src/lib/docUpload.ts");
    expect(lib).toContain('original.type.startsWith("image/") ? await compressImage(original, 2000, 0.85) : original');
  });
  it("ficha (HRPage) e ecrã de bloqueio preparam, recusam os grandes e partem em pedidos", () => {
    for (const p of ["client/src/pages/HRPage.tsx", "client/src/components/BlockedOwnDocuments.tsx"]) {
      const s = src(p);
      expect(s).toContain("await prepareDocFiles(picked)");
      expect(s).toContain("toast.error(docTooLargeMessage(tooLarge)); return;");
      expect(s).toContain("for (const group of groupForRequests(files))");
      expect(s).not.toMatch(/readAsDataURL/);
    }
  });
  it("o cliente tRPC passa as respostas por assertTrpcResponse", () => {
    expect(src("client/src/main.tsx")).toContain("assertTrpcResponse(res);");
  });
});
