/**
 * 8 dez 2026: carregar documentos de RH dava "Unexpected token 'R', "Request
 * En"... is not valid JSON" — a Vercel cortava o pedido (>4,5 MB) com um 413
 * em texto. Fotos reduzidas, nada acima de ~3 MB, pedidos abaixo do limite,
 * a IA só lê no 1.º pedido e erros em texto legíveis.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import superjson from "superjson";

const compressMock = vi.fn(async (f: File) => f);
vi.mock("@/lib/compressImage", () => ({ compressImage: (f: File, ...rest: unknown[]) => compressMock(f, ...(rest as [])) }));

import {
  DOC_PICK_MAX_FILES, DOC_REQUEST_MAX_BASE64_CHARS, DOC_REQUEST_MAX_FILES, DOC_TOO_MANY_MESSAGE,
  docPartialFailureMessage, docTooLargeMessage, groupForRequests, prepareDocFiles, sendDocGroups, type DocUploadFile,
} from "../client/src/lib/docUpload";
import { assertTrpcResponse, nonJsonErrorMessage } from "../client/src/lib/trpcFetch";

const src = (p: string) => readFileSync(path.resolve(__dirname, "..", p), "utf8");
const VERCEL_BODY_LIMIT = 4_500_000;
const f = (chars: number, name = "x"): DocUploadFile => ({ fileBase64: "a".repeat(chars), mimeType: "image/jpeg", fileName: name });

/** FileReader mínimo (o Node não tem). `failNames` = ficheiros cuja leitura falha. */
let failNames = new Set<string>();
class FakeFileReader {
  result: string | null = null;
  error: Error | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(blob: Blob) {
    const name = (blob as File).name;
    if (failNames.has(name)) { this.error = new Error("NotReadableError"); setTimeout(() => this.onerror?.(), 0); return; }
    blob.arrayBuffer().then((b) => { this.result = `data:${blob.type};base64,${Buffer.from(b).toString("base64")}`; this.onload?.(); });
  }
}

describe("limites do pedido", () => {
  it("o máximo de ficheiros por pedido é o mesmo do servidor (.max(10))", () => {
    expect(DOC_REQUEST_MAX_FILES).toBe(10);
    expect(DOC_PICK_MAX_FILES).toBe(10);
    expect(src("server/rhRouter.ts")).toMatch(/label: z\.string\(\)\.max\(255\)\.optional\(\),\s*\}\)\)\.min\(1\)\.max\(10\)/);
  });
  it("o pior pedido, serializado como o httpBatchLink o manda (superjson), cabe nos 4,5 MB", () => {
    const longName = "ção".repeat(67).slice(0, 200); // nomes não-ASCII no máximo
    const group = Array.from({ length: 10 }, (_, i) => ({ ...f(DOC_REQUEST_MAX_BASE64_CHARS / 10, `${i}${longName}`), mimeType: "x".repeat(100) }));
    expect(groupForRequests(group)).toHaveLength(1);
    const body = JSON.stringify({ 0: superjson.serialize({ employeeId: 2_147_483_647, docType: "work_accident_insurance", files: group, skipAutofill: true }) });
    expect(Buffer.byteLength(body, "utf8")).toBeLessThan(VERCEL_BODY_LIMIT);
  });
});

describe("prepareDocFiles", () => {
  beforeEach(() => { failNames = new Set(); compressMock.mockClear(); vi.stubGlobal("FileReader", FakeFileReader); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("fronteira: 3.225.000 bytes entra, 3.225.001 é recusado (sem ler o ficheiro)", async () => {
    const ok = new File([new Uint8Array(3_225_000)], "ok.pdf", { type: "application/pdf" });
    const big = new File([new Uint8Array(3_225_001)], "grande.pdf", { type: "application/pdf" });
    const r = await prepareDocFiles([ok, big]);
    expect(r.tooLarge).toEqual(["grande.pdf"]);
    expect(r.files.map((x) => x.fileName)).toEqual(["ok.pdf"]);
    expect(r.files[0].fileBase64.length).toBe(DOC_REQUEST_MAX_BASE64_CHARS);
  });
  it("PDF não passa pela compressão; foto passa (2000 px, 0,85)", async () => {
    await prepareDocFiles([new File(["%PDF"], "a.pdf", { type: "application/pdf" })]);
    expect(compressMock).not.toHaveBeenCalled();
    await prepareDocFiles([new File(["img"], "cc.jpg", { type: "image/jpeg" })]);
    expect(compressMock).toHaveBeenCalledWith(expect.anything(), 2000, 0.85);
  });
  it("foto que não se consegue reduzir (ex.: HEIC) fica o original — e se for grande é recusada, não enviada", async () => {
    const heic = new File([new Uint8Array(5_000_000)], "foto.heic", { type: "image/heic" });
    const r = await prepareDocFiles([heic]);
    expect(r.tooLarge).toEqual(["foto.heic"]);
    expect(r.files).toEqual([]);
  });
  it("tipo vazio → application/octet-stream; nome cortado aos 200", async () => {
    const r = await prepareDocFiles([new File(["x"], "n".repeat(250), { type: "" })]);
    expect(r.files[0].mimeType).toBe("application/octet-stream");
    expect(r.files[0].fileName).toHaveLength(200);
  });
  it("erro de leitura → mensagem em português com o nome", async () => {
    failNames = new Set(["nuvem.pdf"]);
    await expect(prepareDocFiles([new File(["x"], "nuvem.pdf", { type: "application/pdf" })])).rejects.toThrow(/Não foi possível ler o ficheiro "nuvem\.pdf"/);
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

describe("sendDocGroups", () => {
  const files = [f(2_000_000, "a"), f(2_000_000, "b"), f(2_000_000, "c")]; // → [a,b] e [c]
  it("a IA só lê no 1.º pedido (skipAutofill a partir do 2.º)", async () => {
    const calls: Array<[string[], boolean]> = [];
    const r = await sendDocGroups(files, async (g, skip) => { calls.push([g.map((x) => x.fileName), skip]); return "ok"; });
    expect(calls).toEqual([[["a", "b"], false], [["c"], true]]);
    expect(r).toEqual({ results: ["ok", "ok"], sentNames: ["a", "b", "c"], error: null });
  });
  it("falha a meio: pára, devolve o erro e os nomes que já entraram", async () => {
    const boom = new Error("O envio é demasiado grande");
    const send = vi.fn(async (g: DocUploadFile[]) => { if (g[0].fileName === "c") throw boom; return 1; });
    const r = await sendDocGroups(files, send);
    expect(r.error).toBe(boom);
    expect(r.sentNames).toEqual(["a", "b"]);
    expect(docPartialFailureMessage(r.error, r.sentNames, "x")).toBe("O envio é demasiado grande Já ficaram carregados: a, b — envia só os restantes.");
  });
  it("falha no 1.º: nada entrou, só o erro", async () => {
    const r = await sendDocGroups([f(10, "a")], async () => { throw new Error("Sem permissão"); });
    expect(r.sentNames).toEqual([]);
    expect(docPartialFailureMessage(r.error, r.sentNames, "x")).toBe("Sem permissão");
  });
});

describe("mensagens", () => {
  it("ficheiro grande: diz o nome, o que fazer e que nada foi enviado", () => {
    const m = docTooLargeMessage(["cc.jpg"]);
    expect(m).toContain("Ficheiro demasiado grande");
    expect(m).toContain("cc.jpg");
    expect(m).toContain("Nada foi enviado");
    expect(docTooLargeMessage(["a.pdf", "b.pdf"])).toContain("Ficheiros demasiado grandes");
    expect(DOC_TOO_MANY_MESSAGE).toContain("até 10 ficheiros");
  });
  it("a ajuda diz o mesmo que o código (3 MB, fotos reduzidas), não os 10 MB antigos", () => {
    const h = src("docs/ajuda/rh-ponto.md");
    expect(h).toContain("Até 10 ficheiros de cada vez, cada um até 3 MB");
    expect(h).not.toContain("10 ficheiros de 10 MB");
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

describe("ligações (servidor e ecrãs)", () => {
  it("uploadBatch: skipAutofill opcional desliga só a leitura por IA", () => {
    const r = src("server/rhRouter.ts");
    expect(r).toContain("skipAutofill: z.boolean().optional(),");
    expect(r).toMatch(/if \(!input\.skipAutofill\) try \{\s*const \{ autofillFromDocument \}/);
  });
  it("ficha (HRPage) e ecrã de bloqueio: limite de 10, preparam, recusam os grandes, enviam por grupos", () => {
    for (const p of ["client/src/pages/HRPage.tsx", "client/src/components/BlockedOwnDocuments.tsx"]) {
      const s = src(p);
      expect(s).toMatch(/picked\.length > DOC_PICK_MAX_FILES\)\s*\{\s*toast\.error\(DOC_TOO_MANY_MESSAGE\)/);
      expect(s).toMatch(/await prepareDocFiles\(picked\)/);
      expect(s).toMatch(/tooLarge\.length\)\s*\{\s*toast\.error\(docTooLargeMessage\(tooLarge\)\);\s*return;/);
      expect(s).toMatch(/await sendDocGroups\(files, \(group, skipAutofill\) =>/);
      expect(s).toMatch(/docPartialFailureMessage\(error, sentNames/);
      expect(s).not.toMatch(/readAsDataURL/);
    }
  });
  it("o cliente tRPC passa as respostas por assertTrpcResponse", () => {
    expect(src("client/src/main.tsx")).toMatch(/assertTrpcResponse\(res\);\s*return res;/);
  });
});
