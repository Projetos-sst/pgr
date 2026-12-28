# 01 · Inventário de fontes (10/12/2026)

## 1. Material do Dr. Alcides

- **Local:** `C:\Users\carlo\OneDrive\Documentos\dr alcides\`.
- **Integridade:** todos abrem no PyMuPDF e no pypdf, nenhum é criptografado e todos têm texto extraível. Detalhes de páginas, tamanho e hash em `00-PREFLIGHT-AMBIENTE.md` §3.
- **Não vão para o Git:** os textos da ANAMT trazem "REPRODUÇÃO PROIBIDA", e o questionário tem respostas pessoais.

| #    | Arquivo                                                    | Uso nesta execução                                                         |
| ---- | ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1    | `02-QUESTIONARIO-FINAL-MEDICINA-DR-ALCIDES-RESPONDIDO.pdf` | Extraído pelos campos AcroForm → `02-RESPOSTAS-CONSOLIDADAS-DR-ALCIDES.md` |
| 2–14 | 13 documentos técnicos da ANAMT                            | Lidos e classificados → `03-ANALISE-DIRETRIZES-ANAMT.md`                   |

- **Fadiga:** o modelo específico do programa não foi recebido. A estrutura será configurável, sem critério clínico inventado.
- **Modelos prontos de ASO e PCMSO:** prometidos e ainda não recebidos. O sistema terá modelos próprios, comparáveis depois.

## 2. Documentos internos consultados

| Documento                                                                          | Papel                                                                                            |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `../geral/10-EXECUCAO-RESPOSTAS-DR-ALCIDES.md`                                     | MED-01 a MED-23 e decisões MED-EXE (continuam valendo)                                           |
| `../geral/08-HANDOFF.md`                                                           | Handoff de 21/10 (desatualizado; a referência mais recente é `../STATUS-MEDICINA-2026-11-14.md`) |
| `../STATUS-MEDICINA-2026-11-14.md`, `../AUDITORIA-RETOMADA-MEDICINA-2026-11-14.md` | Estado de 14/11                                                                                  |
| `../preparacao-teste-alcides/`, `../entrega-alcides-2026-11-22/`                   | Preparação do teste, guia V3, questionário de 5 perguntas, D1 e D2                               |
| `../GAP-MATRIX.md`, `../geral/12-MATRIZ-DE-ADERENCIA.md`                           | Matrizes anteriores (substituídas para esta execução pela matriz 05)                             |
| `docs/deploy/identity-verifier.md`                                                 | Provisionamento do operador de identidade (pendência operacional)                                |

## 3. Fontes oficiais

Ver `04-MATRIZ-NORMATIVA.md` (NR-7, NR-1, CFM, eSocial e PPP) e `04b-CALENDARIO-CAMPANHAS-MS.md` (campanhas do Ministério da Saúde). Os dois documentos registram URL, versão e data de consulta.

## 4. Linear (consulta de 10/12/2026)

- Nenhuma issue foi atualizada depois de 23/11/2026.
- **In Progress:** NOB-108, 109, 110, 112, 121 e 162.
- **In Review:** NOB-93, 158 e 159.
- **Backlog:** NOB-120, 122 e 123 (Carlos); NOB-125 e 140 a 143 (Douglas, sem código).
- **Done relevantes** (verificados no código pela matriz 05): 97–99, 101, 111, 113, 139, 144–157, 160, 161 e 163–168.

## 5. GitHub (10/12/2026)

- `origin/develop` = `150da95f` (merge da #182, D1 e D2).
- Não houve merge depois de 22/11.
- As PRs abertas são só as #122 a #137, comerciais, do Rikelvin.
- Último CD com sucesso: 22/11.
