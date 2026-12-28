"""Extrai as celulas dos Quadros 1 e 2 do Anexo I da NR-7 do PDF oficial, por dois metodos
independentes, e compara os dois (NOB-110, F6c2, lacuna 7; curadoria do doc 11).

Uso (o PDF e dado nao confiavel: rode com -I, fora do diretorio do PDF, caminho como argumento):

    python -I scripts/medicine/nr7-annex-i-extract.py <nr-07.pdf>  > celulas.json

Metodo A: grade pelas linhas de borda desenhadas no PDF (get_drawings) + palavras posicionais
(get_text("words")) atribuidas a celula pelo centro; linhas da celula agrupadas pela coordenada y.
Uma linha logica por celula da coluna "Indicador"; as celulas das outras colunas que se sobrepoem a
ela sao lidas inteiras (celulas mescladas).

Metodo B: deteccao de tabela do proprio PyMuPDF (find_tables) para a geometria das celulas e texto
por get_textbox (ordem de linhas do PyMuPDF, nao o agrupamento por palavras do metodo A).

Nada e corrigido aqui: o texto sai como impresso (espacos normalizados; linha que termina em hifen
cola na seguinte). A saida traz as linhas do metodo A, as do B e as divergencias campo a campo; quem
decide o que gravar e o importador TypeScript, que falha fechado.

Requer PyMuPDF (pymupdf). Com -I o site-packages do usuario nao entra no sys.path; ele e incluido
explicitamente abaixo (nunca o diretorio do PDF).
"""

import hashlib
import json
import re
import site
import sys

sys.path.append(site.getusersitepackages())
import pymupdf  # noqa: E402

COLS = ["agent", "cas", "indicator", "moment", "value", "notes"]
MARKERS = {
    1: ("QUADRO 1 - Indicadores Biológicos de Exposição Excessiva", "*São indicadores de exposição excessiva"),
    2: ("QUADRO 2 - Indicadores Biológicos de Exposição com Significado Clínico", "(*) Indicadores biológicos com significado clínico"),
}


def find_marker(doc, text, after=(0, 0.0)):
    for pn in range(after[0], doc.page_count):
        for r in doc[pn].search_for(text):
            if pn > after[0] or r.y0 > after[1]:
                return pn, r.y0
    raise SystemExit(f"Marcador não localizado: {text!r}")


def bands(doc, quadro):
    start_text, end_text = MARKERS[quadro]
    sp, sy = find_marker(doc, start_text)
    ep, ey = find_marker(doc, end_text, (sp, sy))
    out = []
    for pn in range(sp, ep + 1):
        out.append((pn, sy if pn == sp else 0.0, ey if pn == ep else doc[pn].rect.height))
    return out


def join_lines(lines):
    s = ""
    for line in lines:
        line = line.strip()
        if not line:
            continue
        if s.endswith("-"):
            s += line
        elif s:
            s += " " + line
        else:
            s = line
    return re.sub(r"\s+", " ", s).strip()


# ---------------------------------------------------------------- metodo A


def merge_close(values, tol=1.6):
    groups = []
    for v in sorted(values):
        if groups and v - groups[-1][-1] <= tol:
            groups[-1].append(v)
        else:
            groups.append([v])
    return [sum(g) / len(g) for g in groups]


def ruling(page):
    hs, vs = [], []
    for d in page.get_drawings():
        for it in d["items"]:
            if it[0] == "l":
                a, b = it[1], it[2]
                if abs(a.y - b.y) < 1:
                    hs.append((a.y, min(a.x, b.x), max(a.x, b.x)))
                elif abs(a.x - b.x) < 1:
                    vs.append((a.x, min(a.y, b.y), max(a.y, b.y)))
            elif it[0] == "re":
                r = it[1]
                if r.height < 2 and r.width > 2:
                    hs.append(((r.y0 + r.y1) / 2, r.x0, r.x1))
                elif r.width < 2 and r.height > 2:
                    vs.append(((r.x0 + r.x1) / 2, r.y0, r.y1))
    return hs, vs


def cell_lines(words):
    ws = sorted(words, key=lambda w: ((w[1] + w[3]) / 2, w[0]))
    lines = []
    for w in ws:
        yc = (w[1] + w[3]) / 2
        # sobrescritos ("(H)", "(SH)") ficam ~4 pt acima da linha: mesma linha
        if lines and abs(yc - lines[-1]["y"]) <= 4.5:
            lines[-1]["w"].append(w)
        else:
            lines.append({"y": yc, "w": [w]})
    return [" ".join(w[4] for w in sorted(l["w"], key=lambda w: w[0])) for l in lines]


def page_cells_a(page, y0, y1, problems, pn):
    hs, vs = ruling(page)
    hs = [h for h in hs if y0 - 2 <= h[0] <= y1 + 2]
    vs = [v for v in vs if v[2] >= y0 and v[1] <= y1]
    xs = merge_close([v[0] for v in vs])
    if len(xs) != 7:
        problems.append(f"A: página {pn + 1}: {len(xs) - 1} colunas na grade (esperado 6).")
        return None, None
    grid_top = min(h[0] for h in hs)
    grid_bottom = max(h[0] for h in hs)
    # palavras dentro do retangulo da grade (titulo e notas de rodape ficam fora)
    inside = [
        w
        for w in page.get_text("words")
        if xs[0] <= (w[0] + w[2]) / 2 <= xs[-1] and grid_top <= (w[1] + w[3]) / 2 <= grid_bottom
    ]
    cols = []
    used = 0
    for a, b in zip(xs[:-1], xs[1:]):
        cx = (a + b) / 2
        ys = merge_close([h[0] for h in hs if h[1] - 1 <= cx <= h[2] + 1])
        cells = []
        for top, bottom in zip(ys[:-1], ys[1:]):
            ins = [w for w in inside if a <= (w[0] + w[2]) / 2 < b and top <= (w[1] + w[3]) / 2 < bottom]
            used += len(ins)
            cells.append({"top": top, "bottom": bottom, "lines": cell_lines(ins)})
        cols.append(cells)
    if used != len(inside):
        problems.append(f"A: página {pn + 1}: {len(inside) - used} palavra(s) da tabela fora de qualquer célula.")
    table_top = min(c["top"] for col in cols for c in col)
    return cols, table_top


def same_cells(x, y):
    return len(x) == len(y) and all(abs(a["top"] - b["top"]) < 1 and abs(a["bottom"] - b["bottom"]) < 1 for a, b in zip(x, y))


def method_a(doc, quadro, problems):
    raw = []
    for pn, y0, y1 in bands(doc, quadro):
        cols, table_top = page_cells_a(doc[pn], y0, y1, problems, pn)
        if cols is None:
            continue
        for ind in cols[2]:
            parts = {}
            for ci, name in enumerate(COLS):
                parts[name] = [c for c in cols[ci] if min(c["bottom"], ind["bottom"]) - max(c["top"], ind["top"]) > 1.0]
            raw.append({"page": pn + 1, "top": ind["top"], "parts": parts, "table_top": table_top})
    rows = []
    for r in raw:
        text = {k: join_lines([l for c in r["parts"][k] for l in c["lines"]]) for k in COLS}
        if not rows and text["indicator"].startswith("Indicador"):
            continue  # cabecalho
        prev = rows[-1] if rows else None
        if prev and prev["pages"][-1] != r["page"] and not text["moment"]:
            # continuacao da linha anterior depois da quebra de pagina (sem momento da coleta)
            for k in COLS:
                prev["_lines"][k] += [l for c in r["parts"][k] for l in c["lines"]]
            prev["pages"].append(r["page"])
            prev["flags"].append("continuation_across_page")
            continue
        if (
            prev
            and prev["pages"][-1] == r["page"]
            and all(same_cells(r["parts"][k], prev["_parts"][k]) for k in ("moment", "value", "notes"))
        ):
            # indicador partido em duas celulas da grade com momento, valor e observacao comuns
            prev["_lines"]["indicator"] += [l for c in r["parts"]["indicator"] for l in c["lines"]]
            prev["flags"].append("indicator_split_in_grid")
            continue
        flags = []
        agent_cells = r["parts"]["agent"]
        if not text["agent"] and agent_cells and abs(agent_cells[0]["top"] - r["table_top"]) < 1:
            flags.append("agent_cell_continues_from_previous_page")
        rows.append({
            "pages": [r["page"]],
            "y": round(r["top"], 1),
            "flags": flags,
            "_parts": r["parts"],
            "_lines": {k: [l for c in r["parts"][k] for l in c["lines"]] for k in COLS},
        })
    out = []
    for r in rows:
        out.append({
            "pages": r["pages"],
            "y": r["y"],
            "flags": r["flags"],
            **{k: join_lines(r["_lines"][k]) for k in COLS},
            "agentCells": len(r["_parts"]["agent"]),
            "casCells": len(r["_parts"]["cas"]),
        })
    return out


# ---------------------------------------------------------------- metodo B


def norm_box(s):
    s = re.sub(r"-[ \t]*\n[ \t]*", "-", s.replace("\r", ""))
    return re.sub(r"\s+", " ", s).strip()


def method_b(doc, quadro, problems):
    rows = []
    for pn, y0, y1 in bands(doc, quadro):
        page = doc[pn]
        tabs = [t for t in page.find_tables().tables if y0 <= (t.bbox[1] + t.bbox[3]) / 2 <= y1]
        if len(tabs) != 1 or tabs[0].col_count != 6:
            problems.append(f"B: página {pn + 1}: tabela não localizada com 6 colunas.")
            continue
        last = [None] * 6
        for row in tabs[0].rows:
            cells = list(row.cells)
            for i, c in enumerate(cells):
                if c is not None:
                    last[i] = c
            if cells[2] is None:
                continue
            item = {"page": pn + 1, "y": round(cells[2][1], 1)}
            for i, name in enumerate(COLS):
                c = cells[i] if cells[i] is not None else last[i]
                item[name] = norm_box(page.get_textbox(pymupdf.Rect(c))) if c else ""
                item[name + "_merged"] = cells[i] is None
            rows.append(item)
    if rows and rows[0]["indicator"].startswith("Indicador"):
        rows = rows[1:]
    out = []
    for r in rows:
        prev = out[-1] if out else None
        if prev and prev["pages"][-1] != r["page"] and not r["moment"]:
            for k in COLS:
                if r[k] and not r[k + "_merged"]:
                    prev[k] = prev[k] + r[k] if prev[k].endswith("-") else (prev[k] + " " + r[k]).strip()
            prev["pages"].append(r["page"])
            continue
        if prev and prev["pages"][-1] == r["page"] and all(r[k + "_merged"] for k in ("moment", "value", "notes")):
            prev["indicator"] = prev["indicator"] + r["indicator"] if prev["indicator"].endswith("-") else prev["indicator"] + " " + r["indicator"]
            continue
        out.append({"pages": [r["page"]], "y": r["y"], **{k: r[k] for k in COLS}})
    return out


# ---------------------------------------------------------------- conferencia


def compare(a_rows, b_rows):
    divergences = []
    if len(a_rows) != len(b_rows):
        divergences.append({"row": None, "field": "count", "a": len(a_rows), "b": len(b_rows)})
    for i, (a, b) in enumerate(zip(a_rows, b_rows)):
        if a["pages"][0] != b["pages"][0]:
            divergences.append({"row": i, "field": "page", "a": a["pages"][0], "b": b["pages"][0]})
        for k in COLS:
            if a[k] != b[k]:
                divergences.append({"row": i, "page": a["pages"][0], "field": k, "a": a[k], "b": b[k]})
    return divergences


def legend_codes(doc):
    """Codigos da secao "Abreviaturas" do proprio Anexo I (linha que comeca com "CODIGO - ")."""
    pn, _ = find_marker(doc, "Abreviaturas")
    lines = []
    for page_no in range(pn, doc.page_count):
        lines += doc[page_no].get_text("text").splitlines()
    start = next(i for i, l in enumerate(lines) if l.strip() == "Abreviaturas")
    codes = []
    for line in lines[start + 1:]:
        if line.strip().startswith("ANEXO II"):
            break
        m = re.match(r"^\s*([A-Za-z0-9/-]+)\s+-\s+\S", line)
        if m:
            codes.append(m.group(1))
    return codes


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Uso: python -I scripts/medicine/nr7-annex-i-extract.py <nr-07.pdf>")
    path = sys.argv[1]
    with open(path, "rb") as f:
        data = f.read()
    if data[:5] != b"%PDF-":
        raise SystemExit("O arquivo informado não é um PDF.")
    doc = pymupdf.open(stream=data, filetype="pdf")
    problems = []
    result = {
        "sha256": hashlib.sha256(data).hexdigest(),
        "pymupdf": pymupdf.VersionBind,
        "legend": legend_codes(doc),
        "quadros": {},
        "problems": problems,
    }
    for q in (1, 2):
        a = method_a(doc, q, problems)
        b = method_b(doc, q, problems)
        result["quadros"][str(q)] = {"rows": a, "methodB": b, "divergences": compare(a, b)}
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False, indent=1).encode("utf-8"))


if __name__ == "__main__":
    main()
