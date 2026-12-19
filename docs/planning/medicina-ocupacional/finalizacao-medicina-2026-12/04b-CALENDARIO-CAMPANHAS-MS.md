# 04b · Calendário de campanhas de saúde (Ministério da Saúde e leis federais) (10/12/2026)

Base para um **catálogo de campanhas sugeridas** no módulo de Medicina Ocupacional. **Nenhuma campanha desta lista é obrigação da NR-07.** O vínculo normativo mais próximo é a diretriz NR-07 **7.3.2 "l"** (controle da imunização ativa ligada a riscos ocupacionais, quando houver recomendação do Ministério da Saúde). Ver `04-MATRIZ-NORMATIVA.md`.

Consulta feita em **10/12/2026**.

## Fontes oficiais usadas

| Fonte                                                                 | URL                                                                                                                                          | Data na página                                                                                                            |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| MS: Calendário da Saúde (página-índice)                               | `https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude`                                                                  | "Atualizado em 02/04/2025"                                                                                                |
| MS: páginas mensais do calendário                                     | `https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/{janeiro…dezembro}` (março = `/marco`)                            | Jan–ago e out–dez: "Atualizado em 13/05/2026". Setembro: "Atualizado em 17/09/2026". O conteúdo bate com a página-índice. |
| MS: notícia da Campanha Nacional de Vacinação contra a Influenza 2026 | `https://www.gov.br/saude/pt-br/assuntos/noticias/2026/marco/dia-d-campanha-nacional-de-vacinacao-contra-a-influenza-comeca-neste-sabado-28` | Publicada em 25/03/2026                                                                                                   |
| Lei nº 14.556/2023 (Janeiro Branco)                                   | `https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2023/lei/L14556.htm`                                                                    | 25/04/2023                                                                                                                |
| Lei nº 11.121/2005 (28 de abril)                                      | `https://www.planalto.gov.br/ccivil_03/_ato2004-2006/2005/lei/l11121.htm`                                                                    | 25/05/2005                                                                                                                |
| Lei nº 13.802/2019 (Julho Amarelo)                                    | `https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2019/lei/l13802.htm`                                                                    | 2019                                                                                                                      |
| Lei nº 15.199/2025 (Setembro Amarelo)                                 | `https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/L15199.htm`                                                                    | 08/09/2025 (DOU 09/09/2025)                                                                                               |
| Lei nº 13.733/2018 (Outubro Rosa)                                     | `https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13733.htm`                                                                    | 2018                                                                                                                      |
| Lei nº 13.504/2017 (Dezembro Vermelho)                                | `https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2017/lei/l13504.htm`                                                                    | 2017                                                                                                                      |

Critério de categoria:

- **`lei_federal`**: campanha ou data instituída por lei federal **cujo texto foi conferido no Planalto** nesta pesquisa.
- **`nacional_oficial`**: está no Calendário da Saúde do MS (ou em comunicado oficial do MS). Quando o MS cita uma lei que **não** foi aberta no Planalto, a lei aparece como "citada pelo MS".
- **`programa_interno_sugerido`**: ação da empresa, sem base oficial verificada. Não entra no JSON.

---

## (a) Campanhas e datas verificadas

Recorte: das ~150 datas do calendário do MS, entram aqui as campanhas mensais por cor e as datas com uso claro em saúde do trabalhador. O restante pode ser importado depois das mesmas páginas.

| Código                       | Tema                                                                                                     | Mês / período                                                                                              | Fonte oficial                                                                                                                           | Público sugerido                                                                                                                            | Categoria        |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| MS-JANEIRO-ROXO              | Hanseníase                                                                                               | Janeiro (último domingo: Dia Mundial e Nacional, Lei 12.135/2009 citada pelo MS)                           | Calendário MS, janeiro                                                                                                                  | Todos os trabalhadores                                                                                                                      | nacional_oficial |
| MS-JANEIRO-BRANCO            | Saúde mental (promoção de hábitos e ambientes saudáveis; prevenção da dependência química e do suicídio) | Janeiro                                                                                                    | Lei 14.556/2023, arts. 1º e 2º; também no Calendário MS                                                                                 | Todos (prioridade para áreas com fatores psicossociais no PGR)                                                                              | lei_federal      |
| MS-DIA-MUNDIAL-AUDICAO       | Prevenção da surdez e da perda auditiva                                                                  | 03/03                                                                                                      | Calendário MS, março                                                                                                                    | Expostos a ruído (NR-07 Anexo II)                                                                                                           | nacional_oficial |
| MS-INFLUENZA-2026            | Campanha Nacional de Vacinação contra a Influenza                                                        | 28/03 a 30/05/2026 (NE, CO, S, SE). Região Norte no 2º semestre.                                           | Notícia MS de 25/03/2026                                                                                                                | Grupos da campanha, entre eles trabalhadores da saúde, de segurança e salvamento, caminhoneiros, transporte coletivo, portuários e correios | nacional_oficial |
| MS-SEMANA-MUNDIAL-IMUNIZACAO | Imunização                                                                                               | 24 a 30/04                                                                                                 | Calendário MS, abril                                                                                                                    | Todos (gancho para atualizar a carteira vacinal ocupacional)                                                                                | nacional_oficial |
| MS-ABRIL-SEGURANCA-PACIENTE  | Segurança do paciente                                                                                    | Abril                                                                                                      | Calendário MS, abril                                                                                                                    | Equipes de saúde (clínicas e ambulatórios)                                                                                                  | nacional_oficial |
| MS-28-ABRIL-VITIMAS-TRABALHO | Dia Nacional em Memória das Vítimas de Acidentes e Doenças do Trabalho                                   | 28/04                                                                                                      | Lei 11.121/2005, art. 1º (**não aparece** no Calendário MS)                                                                             | Todos; CIPA e SESMT                                                                                                                         | lei_federal      |
| MS-HIPERTENSAO               | Prevenção e combate à hipertensão arterial                                                               | 26/04 (Dia Nacional, Lei 10.439/2002 citada pelo MS) e 17/05 (Dia Mundial)                                 | Calendário MS, abril e maio                                                                                                             | Todos; portadores de doença crônica (NR-07 7.5.8 II a)                                                                                      | nacional_oficial |
| MS-DIA-MUNDIAL-SEM-TABACO    | Tabagismo                                                                                                | 31/05                                                                                                      | Calendário MS, maio                                                                                                                     | Todos                                                                                                                                       | nacional_oficial |
| MS-JUNHO-VERMELHO            | Doação de sangue                                                                                         | Junho (14/06: Dia Mundial do Doador de Sangue)                                                             | Calendário MS, junho                                                                                                                    | Todos                                                                                                                                       | nacional_oficial |
| MS-DIA-NACIONAL-DIABETES     | Diabetes                                                                                                 | 26/06                                                                                                      | Calendário MS, junho                                                                                                                    | Todos; portadores de doença crônica                                                                                                         | nacional_oficial |
| MS-JULHO-AMARELO             | Hepatites virais                                                                                         | Julho (28/07: Dia Mundial)                                                                                 | Lei 13.802/2019, art. 1º; também no Calendário MS                                                                                       | Todos; expostos a agente biológico                                                                                                          | lei_federal      |
| MS-AGOSTO-DOURADO            | Aleitamento materno                                                                                      | Agosto (Lei 13.435/2017 citada pelo MS)                                                                    | Calendário MS, agosto                                                                                                                   | Trabalhadoras gestantes e lactantes, gestores                                                                                               | nacional_oficial |
| MS-COMBATE-AO-FUMO           | Dia Nacional de Combate ao Fumo                                                                          | 29/08 (Lei 7.488/1986 citada pelo MS)                                                                      | Calendário MS, agosto                                                                                                                   | Todos                                                                                                                                       | nacional_oficial |
| MS-SETEMBRO-AMARELO          | Prevenção da automutilação e do suicídio; saúde mental                                                   | Setembro (10/09: Dia Nacional de Prevenção do Suicídio; 17/09: Dia Nacional de Prevenção da Automutilação) | Lei 15.199/2025, arts. 1º a 3º. **O Calendário MS não lista "Setembro Amarelo"**, só o 10/09 como Dia Mundial de Prevenção ao Suicídio. | Todos; lideranças                                                                                                                           | lei_federal      |
| MS-SETEMBRO-VERDE            | Doação de órgãos                                                                                         | Setembro (27/09: Dia Nacional, Lei 11.584/2007 citada pelo MS)                                             | Calendário MS, setembro                                                                                                                 | Todos                                                                                                                                       | nacional_oficial |
| MS-OUTUBRO-ROSA              | Câncer de mama                                                                                           | Outubro                                                                                                    | Lei 13.733/2018, art. 1º; também no Calendário MS                                                                                       | Trabalhadoras (e todos, para conscientização)                                                                                               | lei_federal      |
| MS-DIA-MUNDIAL-SAUDE-MENTAL  | Saúde mental                                                                                             | 10/10                                                                                                      | Calendário MS, outubro                                                                                                                  | Todos                                                                                                                                       | nacional_oficial |
| MS-DIA-NACIONAL-VACINACAO    | Vacinação                                                                                                | 17/10                                                                                                      | Calendário MS, outubro                                                                                                                  | Todos                                                                                                                                       | nacional_oficial |
| MS-NOVEMBRO-AZUL             | Câncer de próstata e saúde do homem                                                                      | Novembro (17/11: Dia Nacional de Combate ao Câncer de Próstata)                                            | Calendário MS, novembro. **Não foi achada lei federal que institua o "Novembro Azul".**                                                 | Trabalhadores homens                                                                                                                        | nacional_oficial |
| MS-DEZEMBRO-VERMELHO         | Prevenção ao HIV/AIDS e outras ISTs                                                                      | Dezembro (01/12: Dia Mundial de Luta contra a Aids)                                                        | Lei 13.504/2017, arts. 1º e 2º; também no Calendário MS                                                                                 | Todos                                                                                                                                       | lei_federal      |
| MS-DEZEMBRO-LARANJA          | Câncer de pele                                                                                           | Dezembro                                                                                                   | Calendário MS, dezembro                                                                                                                 | Trabalhadores a céu aberto (radiação solar)                                                                                                 | nacional_oficial |

## (b) Itens não verificados ou sem base oficial federal

| Item                                                                                                                              | Situação                                 | Por quê                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Abril Verde** (prevenção de acidentes e doenças do trabalho)                                                                    | **Não verificado como campanha federal** | Só foi achado o PL 1.063/2022 (Senado), enviado à Câmara em 2024, sem confirmação de sanção. Há leis estaduais e distritais (ex.: DF, Lei 6.326/2019; CE, Lei 17.521/2021), que não foram conferidas na fonte. O 28/04 (Lei 11.121/2005) **está verificado** e entrou na seção (a). |
| **Lei federal do Novembro Azul**                                                                                                  | Não encontrada                           | A campanha está no Calendário MS (seção a). Só existe a Lei 14.694/2023 ("Novembrinho Azul", infantil), vista apenas pelo título num resultado de busca: **não verificada**.                                                                                                        |
| **Maio Amarelo** (trânsito)                                                                                                       | Não verificado                           | Não aparece no Calendário MS e não foi pesquisado em fonte oficial.                                                                                                                                                                                                                 |
| **CANPAT** (Campanha Nacional de Prevenção de Acidentes do Trabalho, MTE)                                                         | Não verificado                           | Não é do MS e não foi pesquisado nesta rodada.                                                                                                                                                                                                                                      |
| **SIPAT**                                                                                                                         | Fora do escopo                           | Obrigação da NR-05 (CIPA), não do MS. Não foi conferida nesta pesquisa. Se entrar no produto, vai para outro catálogo (obrigatório, NR-05).                                                                                                                                         |
| Leis citadas pelo MS e **não abertas no Planalto** (12.135/2009, 10.439/2002, 13.435/2017, 7.488/1986, 11.584/2007, entre outras) | Citadas pelo MS                          | Constam no calendário oficial. O número da lei vem da página do MS, sem conferência própria.                                                                                                                                                                                        |
| Outros meses por cor que circulam na internet (Fevereiro Roxo/Laranja, Março Lilás, Março Azul-Marinho etc.)                      | Não verificado                           | **Não constam** no Calendário MS consultado.                                                                                                                                                                                                                                        |
| Campanhas de vacinação **posteriores a 30/05/2026** (Região Norte, multivacinação etc.)                                           | Não verificado                           | Só a campanha de influenza 2026 foi conferida. O calendário de vacinação de 2027 ainda não foi publicado ou não foi pesquisado.                                                                                                                                                     |

## Observações para o produto

1. O catálogo é de **sugestão**. O médico ou o SESMT escolhe as campanhas, define a data local e o público, e o sistema **não cobra cumprimento**.
2. `month = null` marca campanha com período que cruza meses ou que muda a cada ano (ex.: influenza). O período concreto fica em `periodLabel` e precisa ser revisto todo ano.
3. O prefixo `MS-` é só o namespace do catálogo. A natureza real de cada item está no campo `category`.
4. O público sugerido é uma proposta técnica deste documento, **não** vem das fontes, exceto a lista de grupos da campanha de influenza, que vem da notícia do MS.

## JSON (só os itens verificados da seção a)

```json
[
  {
    "code": "MS-JANEIRO-ROXO",
    "theme": "Hanseníase",
    "month": 1,
    "periodLabel": "Janeiro (último domingo: Dia Mundial e Nacional de Combate à Hanseníase)",
    "source": "Ministério da Saúde – Calendário da Saúde (janeiro)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/janeiro",
    "category": "nacional_oficial",
    "suggestedAudience": "Todos os trabalhadores"
  },
  {
    "code": "MS-JANEIRO-BRANCO",
    "theme": "Saúde mental",
    "month": 1,
    "periodLabel": "Janeiro",
    "source": "Lei nº 14.556/2023 (arts. 1º e 2º); Calendário da Saúde MS",
    "sourceUrl": "https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2023/lei/L14556.htm",
    "category": "lei_federal",
    "suggestedAudience": "Todos; prioridade para setores com fatores psicossociais no PGR"
  },
  {
    "code": "MS-DIA-MUNDIAL-AUDICAO",
    "theme": "Prevenção da surdez e da perda auditiva",
    "month": 3,
    "periodLabel": "03/03",
    "source": "Ministério da Saúde – Calendário da Saúde (março)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/marco",
    "category": "nacional_oficial",
    "suggestedAudience": "Trabalhadores expostos a ruído (NR-07 Anexo II)"
  },
  {
    "code": "MS-INFLUENZA-2026",
    "theme": "Campanha Nacional de Vacinação contra a Influenza",
    "month": null,
    "periodLabel": "28/03 a 30/05/2026 (NE, CO, S, SE); Região Norte no 2º semestre",
    "source": "Ministério da Saúde – notícia de 25/03/2026",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/noticias/2026/marco/dia-d-campanha-nacional-de-vacinacao-contra-a-influenza-comeca-neste-sabado-28",
    "category": "nacional_oficial",
    "suggestedAudience": "Grupos da campanha (inclui trabalhadores da saúde, segurança e salvamento, caminhoneiros, transporte coletivo, portuários, correios)"
  },
  {
    "code": "MS-SEMANA-MUNDIAL-IMUNIZACAO",
    "theme": "Imunização",
    "month": 4,
    "periodLabel": "24 a 30/04",
    "source": "Ministério da Saúde – Calendário da Saúde (abril)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/abril",
    "category": "nacional_oficial",
    "suggestedAudience": "Todos (atualização da carteira vacinal ocupacional)"
  },
  {
    "code": "MS-ABRIL-SEGURANCA-PACIENTE",
    "theme": "Segurança do paciente",
    "month": 4,
    "periodLabel": "Abril",
    "source": "Ministério da Saúde – Calendário da Saúde (abril)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/abril",
    "category": "nacional_oficial",
    "suggestedAudience": "Equipes de saúde (clínicas e ambulatórios)"
  },
  {
    "code": "MS-28-ABRIL-VITIMAS-TRABALHO",
    "theme": "Dia Nacional em Memória das Vítimas de Acidentes e Doenças do Trabalho",
    "month": 4,
    "periodLabel": "28/04",
    "source": "Lei nº 11.121/2005 (art. 1º)",
    "sourceUrl": "https://www.planalto.gov.br/ccivil_03/_ato2004-2006/2005/lei/l11121.htm",
    "category": "lei_federal",
    "suggestedAudience": "Todos; CIPA e SESMT"
  },
  {
    "code": "MS-HIPERTENSAO",
    "theme": "Prevenção e combate à hipertensão arterial",
    "month": null,
    "periodLabel": "26/04 (Dia Nacional) e 17/05 (Dia Mundial)",
    "source": "Ministério da Saúde – Calendário da Saúde (abril e maio)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude",
    "category": "nacional_oficial",
    "suggestedAudience": "Todos; portadores de doenças crônicas"
  },
  {
    "code": "MS-DIA-MUNDIAL-SEM-TABACO",
    "theme": "Tabagismo",
    "month": 5,
    "periodLabel": "31/05",
    "source": "Ministério da Saúde – Calendário da Saúde (maio)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/maio",
    "category": "nacional_oficial",
    "suggestedAudience": "Todos"
  },
  {
    "code": "MS-JUNHO-VERMELHO",
    "theme": "Doação de sangue",
    "month": 6,
    "periodLabel": "Junho (14/06: Dia Mundial do Doador de Sangue)",
    "source": "Ministério da Saúde – Calendário da Saúde (junho)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/junho",
    "category": "nacional_oficial",
    "suggestedAudience": "Todos"
  },
  {
    "code": "MS-DIA-NACIONAL-DIABETES",
    "theme": "Diabetes",
    "month": 6,
    "periodLabel": "26/06",
    "source": "Ministério da Saúde – Calendário da Saúde (junho)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/junho",
    "category": "nacional_oficial",
    "suggestedAudience": "Todos; portadores de doenças crônicas"
  },
  {
    "code": "MS-JULHO-AMARELO",
    "theme": "Hepatites virais",
    "month": 7,
    "periodLabel": "Julho (28/07: Dia Mundial de Luta contra as Hepatites Virais)",
    "source": "Lei nº 13.802/2019 (art. 1º); Calendário da Saúde MS",
    "sourceUrl": "https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2019/lei/l13802.htm",
    "category": "lei_federal",
    "suggestedAudience": "Todos; expostos a agentes biológicos"
  },
  {
    "code": "MS-AGOSTO-DOURADO",
    "theme": "Aleitamento materno",
    "month": 8,
    "periodLabel": "Agosto",
    "source": "Ministério da Saúde – Calendário da Saúde (agosto)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/agosto",
    "category": "nacional_oficial",
    "suggestedAudience": "Trabalhadoras gestantes e lactantes; gestores"
  },
  {
    "code": "MS-COMBATE-AO-FUMO",
    "theme": "Dia Nacional de Combate ao Fumo",
    "month": 8,
    "periodLabel": "29/08",
    "source": "Ministério da Saúde – Calendário da Saúde (agosto)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/agosto",
    "category": "nacional_oficial",
    "suggestedAudience": "Todos"
  },
  {
    "code": "MS-SETEMBRO-AMARELO",
    "theme": "Prevenção da automutilação e do suicídio; saúde mental",
    "month": 9,
    "periodLabel": "Setembro (10/09 e 17/09)",
    "source": "Lei nº 15.199/2025 (arts. 1º a 3º)",
    "sourceUrl": "https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/L15199.htm",
    "category": "lei_federal",
    "suggestedAudience": "Todos; lideranças"
  },
  {
    "code": "MS-SETEMBRO-VERDE",
    "theme": "Doação de órgãos",
    "month": 9,
    "periodLabel": "Setembro (27/09: Dia Nacional de Doação de Órgãos)",
    "source": "Ministério da Saúde – Calendário da Saúde (setembro)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/setembro",
    "category": "nacional_oficial",
    "suggestedAudience": "Todos"
  },
  {
    "code": "MS-OUTUBRO-ROSA",
    "theme": "Câncer de mama",
    "month": 10,
    "periodLabel": "Outubro",
    "source": "Lei nº 13.733/2018 (art. 1º); Calendário da Saúde MS",
    "sourceUrl": "https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13733.htm",
    "category": "lei_federal",
    "suggestedAudience": "Trabalhadoras; todos para conscientização"
  },
  {
    "code": "MS-DIA-MUNDIAL-SAUDE-MENTAL",
    "theme": "Saúde mental",
    "month": 10,
    "periodLabel": "10/10",
    "source": "Ministério da Saúde – Calendário da Saúde (outubro)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/outubro",
    "category": "nacional_oficial",
    "suggestedAudience": "Todos"
  },
  {
    "code": "MS-DIA-NACIONAL-VACINACAO",
    "theme": "Vacinação",
    "month": 10,
    "periodLabel": "17/10",
    "source": "Ministério da Saúde – Calendário da Saúde (outubro)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/outubro",
    "category": "nacional_oficial",
    "suggestedAudience": "Todos"
  },
  {
    "code": "MS-NOVEMBRO-AZUL",
    "theme": "Câncer de próstata e saúde do homem",
    "month": 11,
    "periodLabel": "Novembro (17/11: Dia Nacional de Combate ao Câncer de Próstata)",
    "source": "Ministério da Saúde – Calendário da Saúde (novembro)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/novembro",
    "category": "nacional_oficial",
    "suggestedAudience": "Trabalhadores homens"
  },
  {
    "code": "MS-DEZEMBRO-VERMELHO",
    "theme": "Prevenção ao HIV/AIDS e outras ISTs",
    "month": 12,
    "periodLabel": "Dezembro (01/12: Dia Mundial de Luta contra a Aids)",
    "source": "Lei nº 13.504/2017 (arts. 1º e 2º); Calendário da Saúde MS",
    "sourceUrl": "https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2017/lei/l13504.htm",
    "category": "lei_federal",
    "suggestedAudience": "Todos"
  },
  {
    "code": "MS-DEZEMBRO-LARANJA",
    "theme": "Câncer de pele",
    "month": 12,
    "periodLabel": "Dezembro",
    "source": "Ministério da Saúde – Calendário da Saúde (dezembro)",
    "sourceUrl": "https://www.gov.br/saude/pt-br/assuntos/saude-de-a-a-z/c/calendario/saude/dezembro",
    "category": "nacional_oficial",
    "suggestedAudience": "Trabalhadores a céu aberto (radiação solar)"
  }
]
```
