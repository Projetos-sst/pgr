"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { createDeliveryAction } from "@/shared/server/actions/pgr/epi-deliveries";
import { listEpiStockAction } from "@/shared/server/actions/pgr/epi-stock";
import type { EpiStockListItem } from "@/shared/domains/pgr/epi-stock";
import { PAGE_SIZE_DEFAULT } from "@/shared/pagination";

const inputClass = "glass-input text-text rounded-card px-3 py-2 text-sm outline-none";

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * "Entregar EPI" (US2): seleção de itens do estoque COM saldo disponível
 * (`listEpiStock withBalanceOnly`, fatia 010 — nenhum backend novo) + data →
 * confirmação chama `createDeliveryAction` (baixa transacional; saldo
 * insuficiente → erro e nada é gravado).
 *
 * Resíduo F7: lia os 100 primeiros itens e o resto sumia da entrega sem aviso. Agora a lista é
 * paginada no servidor com o total real ("Mostrando X de N") e "Carregar mais"; os itens já
 * marcados continuam selecionados ao carregar mais ou ao trocar a busca (e o resumo diz quantos).
 */
export function DeliverEpi({ employeeId }: { employeeId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [stock, setStock] = useState<EpiStockListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loadState, setLoadState] = useState<"loading" | "ok" | "error">("loading");
  // Cada nova busca invalida um "Carregar mais" ainda em voo (não mistura listas).
  const generation = useRef(0);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [deliveryDate, setDeliveryDate] = useState(todayIso());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Primeira página a cada abertura/busca; "Carregar mais" acrescenta as seguintes.
  useEffect(() => {
    if (!open) return;
    let active = true;
    generation.current += 1;
    (async () => {
      setLoadState("loading");
      const result = await listEpiStockAction({
        withBalanceOnly: true,
        search: search || undefined,
        page: 1,
        pageSize: PAGE_SIZE_DEFAULT,
      });
      if (!active) return;
      setPage(1);
      setStock(result.ok ? result.data.rows : []);
      setTotal(result.ok ? result.data.total : 0);
      setLoadState(result.ok ? "ok" : "error");
    })();
    return () => {
      active = false;
    };
  }, [open, search]);

  function loadMore() {
    const nextPage = page + 1;
    const searchAtRequest = search;
    const requestGeneration = generation.current;
    setLoadState("loading");
    (async () => {
      const result = await listEpiStockAction({
        withBalanceOnly: true,
        search: searchAtRequest || undefined,
        page: nextPage,
        pageSize: PAGE_SIZE_DEFAULT,
      });
      if (requestGeneration !== generation.current) return;
      if (!result.ok) {
        setLoadState("error");
        return;
      }
      setPage(nextPage);
      setTotal(result.data.total);
      setStock((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...result.data.rows.filter((item) => !seen.has(item.id))];
      });
      setLoadState("ok");
    })();
  }

  const selectedCount = Object.keys(quantities).length;

  function toggleItem(stockId: string, checked: boolean) {
    setQuantities((prev) => {
      const next = { ...prev };
      if (checked) next[stockId] = next[stockId] ?? "1";
      else delete next[stockId];
      return next;
    });
  }

  function openDialog() {
    setError(null);
    setQuantities({});
    setSearch("");
    setDeliveryDate(todayIso());
    setOpen(true);
  }

  function confirmDelivery() {
    const items = Object.entries(quantities).map(([stockId, quantity]) => ({
      stockId,
      quantity,
    }));
    if (items.length === 0) {
      setError("Selecione ao menos um item.");
      return;
    }
    startTransition(async () => {
      const result = await createDeliveryAction({ employeeId, deliveryDate, items });
      if (result.ok) {
        setOpen(false);
        router.refresh();
        return;
      }
      setError(result.error.message);
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className="btn-primary rounded-pill px-5 py-2 text-sm font-semibold"
      >
        Entregar EPI
      </button>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="glass-card flex max-h-[90vh] w-full max-w-3xl flex-col gap-4 overflow-y-auto bg-white/90 p-6">
            <h2 className="text-text text-lg font-semibold">Preparar entrega</h2>

            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Data da entrega</span>
                <input
                  type="date"
                  value={deliveryDate}
                  onChange={(e) => setDeliveryDate(e.target.value)}
                  className={inputClass}
                />
              </label>
              <label className="flex grow flex-col gap-1 text-sm">
                <span className="font-medium">Buscar por CA ou nome</span>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Ex.: 31469 ou Capacete"
                  className={inputClass}
                />
              </label>
            </div>

            {loadState === "error" && stock.length === 0 ? (
              <p role="alert" className="text-sm text-red-600">
                Não foi possível carregar o estoque. Feche e abra de novo para tentar
                outra vez.
              </p>
            ) : loadState === "loading" && stock.length === 0 ? (
              <p className="text-text-subtle text-sm">Carregando o estoque…</p>
            ) : stock.length === 0 ? (
              <p className="text-text-subtle rounded-card border border-dashed border-white/60 px-4 py-6 text-center text-sm">
                Nenhum item de estoque com saldo disponível.
              </p>
            ) : (
              <div className="glass-card overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead className="text-text-muted border-b border-white/50 text-left">
                    <tr>
                      {["", "CA", "EPI", "Tam.", "Und.", "Disponível", "Quantidade"].map(
                        (header) => (
                          <th key={header} className="px-3 py-2 font-medium">
                            {header}
                          </th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {stock.map((item) => {
                      const selected = item.id in quantities;
                      return (
                        <tr key={item.id} className="border-t border-white/50">
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={(e) => toggleItem(item.id, e.target.checked)}
                              aria-label={`Selecionar ${item.name}`}
                            />
                          </td>
                          <td className="px-3 py-2">{item.ca ?? "—"}</td>
                          <td className="px-3 py-2">{item.name}</td>
                          <td className="px-3 py-2">{item.size ?? "—"}</td>
                          <td className="px-3 py-2">{item.unitOfMeasure ?? "—"}</td>
                          <td className="px-3 py-2">{item.currentBalance}</td>
                          <td className="px-3 py-2">
                            <input
                              type="number"
                              min={1}
                              max={item.currentBalance}
                              value={selected ? quantities[item.id] : ""}
                              disabled={!selected}
                              onChange={(e) =>
                                setQuantities((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              className={`${inputClass} w-24 disabled:opacity-40`}
                              aria-label={`Quantidade de ${item.name}`}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {stock.length > 0 ? (
              <div className="text-text-subtle flex flex-wrap items-center justify-between gap-3 text-sm">
                <span>
                  Mostrando {stock.length} de {total} item(ns) com saldo
                  {selectedCount > 0 ? ` · ${selectedCount} selecionado(s)` : ""}
                </span>
                {stock.length < total ? (
                  <button
                    type="button"
                    onClick={loadMore}
                    disabled={loadState === "loading"}
                    className="glass-panel text-text-muted rounded-card hover:text-text px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50"
                  >
                    {loadState === "loading" ? "Carregando…" : "Carregar mais"}
                  </button>
                ) : null}
              </div>
            ) : null}
            {loadState === "error" && stock.length > 0 ? (
              <p role="alert" className="text-sm text-red-600">
                Não foi possível carregar mais itens. Tente de novo.
              </p>
            ) : null}

            {error ? <p className="text-sm text-red-600">{error}</p> : null}

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setOpen(false)}
                disabled={pending}
                className="glass-panel text-text-muted rounded-card hover:text-text px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmDelivery}
                disabled={pending}
                className="btn-primary rounded-pill px-5 py-2 text-sm font-semibold disabled:opacity-50"
              >
                {pending ? "Registrando…" : "Confirmar entrega"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
