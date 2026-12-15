// @vitest-environment jsdom
/** Ecrã da "Integração CRM" do portal One Net: o que se vê em cada estado. Sem rede. */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ q: {} as any, opts: null as any, mutate: vi.fn(), mut: null as any, invalidate: vi.fn(), toastError: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({ central: { onenetStatus: { invalidate: h.invalidate } } }),
  central: {
    onenetStatus: { useQuery: (_i: unknown, o: any) => { h.opts = o; return h.q; } },
    onenetGenerate: { useMutation: (o: any) => { h.mut = o; return { mutate: h.mutate, isPending: false }; } },
  },
} }));
vi.mock("sonner", () => ({ toast: { error: h.toastError, success: vi.fn() } }));
import { CentralOneNetSection } from "../client/src/components/central/CentralOneNetSection";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const data = (over: object = {}) => ({ enabled: true, hasCredential: true, username: "multipark-onenet", credentialAt: "2026-12-14T10:00:00Z", basePath: "/api/central/onenet", cacheSeconds: 15, staleMinutes: 5,
  lostHere: 0, unsureHere: 0, events24h: 0, lastEventAt: null, lastTestAt: null, rows: [], ...over });
const ok = (over: object = {}) => ({ data: data(over), isLoading: false, isError: false, error: null, isFetching: false, dataUpdatedAt: NOW, refetch: vi.fn() });
let root: Root;
let host: HTMLDivElement;
const render = async (q: any) => { h.q = q; await act(async () => root.render(createElement(CentralOneNetSection))); return host.textContent!; };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("secção dos eventos do portal One Net", () => {
  it("enquanto lê diz \"A carregar…\", sem botões nem lista", async () => {
    const t = await render({ data: undefined, isLoading: true, isError: false, isFetching: true, dataUpdatedAt: 0 });
    expect(t).toContain("A carregar…");
    expect(t).not.toMatch(/Gerar palavra-passe nova|Ainda não chegou nada/);
    expect(await render(ok())).not.toContain("A carregar…");
  });

  it("cada estado tem a sua etiqueta; ao fim de 24 h deixa de dizer que está a receber", async () => {
    expect(await render(ok({ enabled: false }))).toContain("Interruptor desligado");
    expect(await render(ok({ hasCredential: false }))).toContain("Falta gerar o acesso");
    expect(await render(ok())).toContain("À espera do 1.º evento");
    expect(await render(ok({ lastEventAt: "2026-12-15T11:55:00Z" }))).toContain("A receber — último há 5 min");
    const t = await render(ok({ lastEventAt: "2026-12-14T11:00:00Z" }));
    expect(t).toMatch(/Sem avisos desde 14\/12\/2026/);
    expect(t).not.toContain("A receber");
  });

  it("mostra o que chegou como texto, os cabeçalhos, a nota e os avisos perdidos", async () => {
    const t = await render(ok({ lostHere: 3, unsureHere: 1, rows: [{ id: 1, at: "2026-12-15T11:59:00Z", kind: "evento", method: "GET", path: "/", status: 200, client: "X/1", note: "antes deste, 2 avisos foram respondidos com erro neste servidor",
      query: [["userId", "<img src=x>"]], body: [["call.from", "912"]], headers: [["x-call-id", "7"]], names: [], cut: true }] }));
    for (const x of ["userId = <img src=x>", "call.from = 912", "cabeçalho x-call-id = 7", "antes deste, 2 avisos", "respondeu com erro a 3 avisos", "respondeu com 503 a 1 pedido com palavra-passe, sem se saber", "Dos parâmetros dos pedidos recusados só se guardam os nomes", "foi cortado"]) expect(t).toContain(x);
    expect(host.querySelector("img")).toBeNull();
    expect(await render(ok())).not.toMatch(/respondeu com/);
  });

  it("gerar: a 1.ª é direta; substituir pede confirmação; a palavra-passe só aparece até se fechar", async () => {
    const button = (t: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === t)!;
    await render(ok({ hasCredential: false }));
    await act(async () => button("Gerar palavra-passe").click());
    expect(h.mutate).toHaveBeenCalledWith({ replace: false });
    await render(ok());
    await act(async () => button("Gerar palavra-passe nova").click());
    expect(h.mutate).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("Substituir a palavra-passe do portal One Net?");
    await act(async () => button("Substituir").click());
    expect(h.mutate).toHaveBeenLastCalledWith({ replace: true });
    await act(async () => h.mut.onSuccess({ username: "multipark-onenet", password: "SoUmaVez123" }));
    expect(host.textContent).toContain("SoUmaVez123");
    await act(async () => button("Já está no portal").click());
    expect(host.textContent).not.toContain("SoUmaVez123");
    await act(async () => h.mut.onError({ message: "Outra pessoa gerou" }));
    expect(h.toastError).toHaveBeenCalledWith("Outra pessoa gerou");
  });

  it("só se atualiza sozinha quando está à vista", async () => {
    let seen: (e: any[]) => void = () => undefined;
    vi.stubGlobal("IntersectionObserver", class { constructor(cb: any) { seen = cb; } observe() {} disconnect() {} });
    await render(ok());
    expect(h.opts.refetchInterval).toBe(false);
    await act(async () => seen([{ isIntersecting: true }]));
    expect(h.opts.refetchInterval).toBe(10_000);
    await act(async () => seen([{ isIntersecting: false }]));
    expect(h.opts.refetchInterval).toBe(false);
  });
});
