/**
 * Páginas dos destinos nomeados de um PDF gerado pelo Chromium (Gotenberg): cada elemento HTML com
 * `id` ligado por `<a href="#id">` vira um destino `/Dests` do catálogo, apontando para o objeto da
 * página. Puro e sem dependência: lê só o catálogo, a árvore de páginas e o dicionário de destinos
 * (objetos de dicionário, sem streams). Formato inesperado → `{}` (quem usa cai no sumário sem
 * número de página, nunca num número errado).
 */
export function pdfNamedDestinationPages(bytes: Uint8Array): Record<string, number> {
  const pdf = Buffer.from(bytes).toString("latin1");
  const objectBody = (num: string): string | null => {
    const match = new RegExp(`(?:^|[\\r\\n])${num} 0 obj\\b([\\s\\S]*?)endobj`).exec(pdf);
    return match ? match[1] : null;
  };
  const catalogAt = pdf.search(/\/Type\s*\/Catalog\b/);
  if (catalogAt < 0) return {};
  const catalogEnd = pdf.indexOf("endobj", catalogAt);
  const catalog = pdf.slice(catalogAt, catalogEnd < 0 ? undefined : catalogEnd);
  const pagesRoot = /\/Pages\s+(\d+)\s+0\s+R/.exec(catalog)?.[1];
  const destsRef = /\/Dests\s+(\d+)\s+0\s+R/.exec(catalog)?.[1];
  if (!pagesRoot || !destsRef) return {};

  const order: string[] = [];
  const visited = new Set<string>();
  const walk = (num: string, depth: number) => {
    if (visited.has(num) || depth > 32) return;
    visited.add(num);
    const body = objectBody(num);
    if (!body) return;
    if (/\/Type\s*\/Pages\b/.test(body)) {
      const kids = /\/Kids\s*\[([^\]]*)\]/.exec(body)?.[1] ?? "";
      for (const kid of kids.matchAll(/(\d+)\s+0\s+R/g)) walk(kid[1], depth + 1);
    } else if (/\/Type\s*\/Page\b/.test(body)) order.push(num);
  };
  walk(pagesRoot, 0);
  const pageOf = new Map(order.map((num, index) => [num, index + 1]));

  const dests = objectBody(destsRef);
  if (!dests) return {};
  const result: Record<string, number> = {};
  for (const match of dests.matchAll(/\/([^\s/[\]<>()]+)\s*\[\s*(\d+)\s+0\s+R/g)) {
    const name = match[1].replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );
    const page = pageOf.get(match[2]);
    if (page) result[name] = page;
  }
  return result;
}
