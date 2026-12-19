# 03 — Análise das diretrizes ANAMT para o módulo de Medicina Ocupacional

Data: 10/12/2026 · Escopo: os 13 documentos técnicos da pasta `C:\Users\carlo\OneDrive\Documentos\dr alcides\` (o questionário respondido, `02-QUESTIONARIO-…-RESPONDIDO.pdf`, ficou fora desta análise).

## 0. Como ler este documento

- **Direitos autorais.** Várias Sugestões ANAMT trazem "REPRODUÇÃO PROIBIDA" em todas as páginas. Por isso o texto abaixo **parafraseia** e cita página. Nenhum PDF foi copiado para o repositório nem enviado a serviço externo. A extração de texto foi feita localmente, com PyMuPDF, em pasta temporária.
- **Numeração dos documentos.** Usa a mesma numeração da tabela do `00-PREFLIGHT-AMBIENTE.md` (§3): **D02 a D14**.
- **Páginas.** "p. N" é a página física do PDF, contada pelo leitor. Em alguns documentos o número impresso é diferente: na diretriz de epilepsia, o impresso é a página física menos 1; nas Sugestões, o rodapé impresso segue o padrão "4-N".
- **Extração.** Todas as páginas dos 13 PDFs tiveram texto extraído. Os casos especiais são estes:
  - capa ou páginas de apoio com logotipos e pouco texto: D09 p. 52, D10 p. 1, D12 p. 21 e D13 p. 22;
  - resumos em caixa estilizada, extraídos com letras espaçadas, mas legíveis: D09, D12 e D13, todos na p. 2;
  - tabelas e modelos de formulário que saíram fora de ordem: modelos de ASO do D04 (p. 20–25), anexos do D03 (p. 21 e 24) e formulários do D14. Foram lidos pela estrutura, não palavra por palavra.
  - Nenhuma página falhou.
- **Classificação usada:**
  - **Normativo vigente**: obrigação legal, NR ou norma do CFM, conforme citada no documento;
  - **Diretriz científica**: recomendação baseada em revisão de evidência, com grau de recomendação;
  - **Sugestão médico-administrativa**: orientação de boa prática da ANAMT, sem força normativa (a SCMA 02/2004 diz isso de si mesma, na p. 1);
  - **Referência histórica**: texto superado por norma posterior ou revogado.
- **Base normativa atual do projeto.** É a NR-7 na redação da Portaria SEPRT 6.734/2020, com a última alteração da Portaria MTP 567/2022, e a NR-1 (GRO/PGR). Os itens da NR-7 citados aqui são **apenas** os que aparecem nos próprios documentos (sobretudo no D02, de 2026) ou que o projeto já usa (`docs/api/api-design.md`: 7.5.19, 7.5.19.1 a–g, 7.5.11). Nenhum outro número de item foi inventado. Quando um ponto precisa ser conferido no texto vigente, isso está marcado como **[conferir]**.
- **PPRA, NR-9 antiga e "Quadros I/II/III" da NR-7.** São citados pelas Sugestões de 2000 a 2004 (D03, D04 e D08). Pertencem à estrutura anterior a 2020/2022. Hoje o PCMSO se vincula aos riscos do **PGR**, como a própria nota ANAMT de 2026 registra (D02 p. 1). Onde esses documentos dizem "PPRA", leia-se "inventário de riscos do PGR". O conteúdo que dependia dos antigos quadros e do item 9.3.3 da NR-9 **não** deve ser copiado para o produto.

---

## 1. Documento normativo vigente

### D02 — Nota Técnica Jurídica ANAMT: exames ocupacionais, telemedicina e emissão do ASO

- **Autoria e data:** Departamento Jurídico da ANAMT, Brasília-DF, 25/09/2026 (p. 4). São 4 páginas.
- **Classificação:** orientação jurídica de entidade médica. Ela **sistematiza obrigações normativas vigentes**: NR-7, Resolução CFM 2.323/2022, Resolução CFM 2.314/2022 e Lei 14.510/2022. Também relata uma decisão judicial que **ainda pode ser objeto de recurso** (p. 4). É o documento mais atual do conjunto e o único já escrito sobre GRO/PGR.

**Base legal citada (sem acrescentar nada que o documento não diga):**

| Fonte citada                                                      | O que a nota diz que ela estabelece                                                                                                                                         | Página   |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| CF, art. 7º, XXII; CLT, art. 168                                  | Redução dos riscos do trabalho; exame médico obrigatório                                                                                                                    | p. 1     |
| NR-7, itens 7.3.2 e 7.5.1                                         | O PCMSO se vincula aos riscos do PGR; diretrizes incluem detectar agravos cedo e definir a aptidão para funções específicas                                                 | p. 1     |
| NR-7, item 7.5.6                                                  | Tipos de exame: admissional, periódico, retorno ao trabalho, mudança de riscos ocupacionais e demissional                                                                   | p. 1     |
| NR-7, item 7.5.7                                                  | O exame compreende exame clínico e, quando cabíveis, exames complementares                                                                                                  | p. 1     |
| NR-7, item 7.5.11                                                 | Dispensa do exame clínico demissional, nos prazos e condições do item. **Não equivale** a autorizar demissional remoto                                                      | p. 1     |
| NR-7, itens 7.5.19 e 7.5.19.1                                     | O ASO é emitido pelo médico a cada exame clínico. O conteúdo inclui riscos, data dos exames, conclusão apto ou inapto e identificação e assinatura do examinador            | p. 2     |
| NR-7, itens 7.5.19 e 7.6.1.3                                      | Prontuário ou ASO eletrônico não transformam o exame presencial em exame a distância                                                                                        | p. 2     |
| Lei 14.510/2022 (arts. 26-A, 26-C, 26-D e 26-F da Lei 8.080/1990) | Autoriza a telessaúde em geral, preserva a autonomia e a segurança e dá aos conselhos a normatização ética. O art. 26-F exige demonstrar que uma restrição é imprescindível | p. 2     |
| Resolução CFM 2.314/2022, art. 6º, § 4º                           | Disciplina a telemedicina. Na teleconsulta, reconhece o limite de não haver exame físico completo                                                                           | p. 2     |
| **Resolução CFM 2.323/2022, art. 6º, I**                          | **Proíbe o médico de fazer exame ocupacional por telemedicina sem exame presencial do trabalhador**                                                                         | p. 1–2   |
| Resolução CFM 2.323/2022, art. 6º, III e IV                       | Proíbe emitir ASO sem conhecer o ambiente, as condições e os riscos do trabalho, e exige registro dos atos no prontuário                                                    | p. 2     |
| Resolução CFM 2.323/2022, art. 7º                                 | Exceção do trabalhador expatriado (ver abaixo)                                                                                                                              | p. 2 e 4 |
| Pareceres CFM 8/2020 e 10/2025                                    | O exame clínico direto é necessário. O parecer de 2025, já posterior à Lei 14.510, reitera a proibição                                                                      | p. 2     |
| CLT, art. 611-B, XVII                                             | Limite à negociação coletiva, usado como fundamento pelo tribunal                                                                                                           | p. 4     |

**Decisão judicial. Isto é exatamente o que a nota afirma (p. 3–4):**

- ação civil pública nº 0010786-58.2025.5.15.0043, proposta pela ANAMT, contra a cláusula 57 da CCT 2024/2025 entre sindicatos de saúde de Campinas e de SP, que admitia exame ocupacional e ASO por telemedicina sem avaliação presencial;
- parecer do MPT favorável à ANAMT, que incorporou argumentos da CODEMAT;
- **na sessão de 15/09/2026, a 10ª Câmara do TRT-15**, por unanimidade, deu parcial provimento ao recurso ordinário da ANAMT. O tribunal reconheceu a legitimidade da associação e julgou o mérito com base no art. 1.013, § 3º, I, do CPC. Determinou que os sindicatos réus **não celebrem novas convenções** autorizando exame ocupacional e ASO por telemedicina sem exame clínico presencial;
- a própria nota ressalva que reflete o quadro examinado em 25/09/2026 e que **a decisão ainda pode ser objeto de recurso**.
- **O produto não deve tratar o acórdão como definitivo.** O fundamento que vale por si é a norma do CFM, art. 6º, I, da Resolução 2.323/2022.

**Exceção do expatriado (Resolução CFM 2.323/2022, art. 7º, como descrita na p. 2 e reafirmada na p. 4). Condições cumulativas:**

1. o trabalhador está expatriado **e impossibilitado de retornar ao Brasil**;
2. o exame clínico, físico e mental, é feito **presencialmente por médico do outro país**;
3. o **médico do trabalho responsável pelo PCMSO** acompanha o exame **virtualmente, em tempo real, na modalidade interconsulta**;
4. cumpridos os itens anteriores, esse médico **pode emitir o ASO**.

- A nota enfatiza que **sempre há médico fisicamente junto ao trabalhador**. A exceção **não** autoriza exame feito só por chamada de vídeo.

**Orientação final (p. 4).** Quando o exame clínico ocupacional é exigido, o atendimento é presencial, a avaliação é compatível com os riscos, há registro em prontuário e o ASO só sai depois de conclusão médica fundamentada. Recursos remotos servem para teleorientação, teletriagem, teleinterconsulta, seguimento assistencial e transmissão segura de dados ou exames, **sem servir de atalho para ASO**.

**Requisitos de produto:**

- **Implementar:**
  - campo obrigatório de **modalidade do exame clínico** com dois valores: `presencial` e `presencial_no_exterior_com_interconsulta` (art. 7º). Não existe valor "teleconsulta" que libere ASO;
  - fluxo do expatriado com campos próprios: país; nome e registro do médico estrangeiro que examinou presencialmente; data e hora da interconsulta em tempo real; médico responsável pelo PCMSO que acompanhou; justificativa da impossibilidade de retorno. O ASO é emitido pelo responsável pelo PCMSO;
  - **o ASO depende de dados do ambiente e dos riscos do trabalho** (art. 6º, III): exige vínculo com o PCMSO/PGR da função, com riscos ou com "inexistência de risco" declarada;
  - **o ASO depende de registro de prontuário** do mesmo atendimento (art. 6º, IV).
- **Proteger:**
  - não aceitar emissão ou anexação de ASO cujo exame clínico esteja marcado como remoto;
  - recursos de teleconsulta do produto (NOB-120, em `geral/10-EXECUCAO-RESPOSTAS-DR-ALCIDES.md`) ficam **separados** do fluxo de ASO;
  - a dispensa do demissional (7.5.11) aparece como "dispensa", **nunca** como "demissional remoto";
  - a assinatura eletrônica do ASO não muda a exigência de exame presencial.
- **Só documentar:** o acórdão do TRT-15, com a ressalva de que cabe recurso. Rever esta seção se houver notícia de trânsito em julgado ou de reforma.

---

## 2. Diretrizes científicas (Projeto Diretrizes AMB/ANAMT e correlatas)

### D10 — "Epilepsia e Trabalho: Rastreamento" (Diretriz Técnica ANAMT 01/2015)

- **Autoria e data:** Conselho Técnico (Mariya, Domingos Neto, Nozaki, Myung), com coordenação da Diretoria Científica (Bonciani, Almeida). Elaboração final em 28/09/2015 (p. 2). São 24 páginas. A capa (p. 1) tem resíduo de modelo de editor sem relação com o conteúdo.
- **Classificação:** diretriz científica, com revisão de literatura, estratégia PICO e graus A a D (p. 4–7). Continua válida como evidência. É a base da revogação da SCMA 01/2004 (D11).

**Pontos-chave:**

- A associação entre epilepsia e acidente de trabalho é fraca e vem de estudos de baixa qualidade (p. 8).
- O diagnóstico de epilepsia é clínico, e o EEG é exame complementar de **diagnóstico**. A diretriz distingue o EEG de rastreamento do EEG diagnóstico. O diagnóstico cabe para quem tem fatores de risco, como convulsão na infância, trauma craniano ou episódio recente de alteração de consciência (p. 9).
- A ANAMT combate o EEG de rastreamento como prática de seleção sem validação, pelo risco de discriminação. A diretriz registra que no Brasil ele é usado de forma periódica e sistemática, até em atividades sem risco de acidente (p. 10).
- **Baixa sensibilidade:**
  - um único EEG tem sensibilidade de 20 a 55%, e exames seriados chegam a 80 a 90% (p. 11);
  - EEG anormal não define epilepsia, e há muita interpretação errada (p. 12);
  - em coortes de aviação, só 0 a 3% dos EEGs alterados evoluíram para epilepsia, com muitos falsos positivos e custo-efetividade ruim (p. 12–14).
- **Recomendação 1:** não usar EEG, com ou sem fotoestimulação, como rastreamento na seleção nem na prática da Medicina do Trabalho (p. 14 e 19).
- **Recomendação 2:** não aplicar **de forma sistemática** o questionário da OMS para epilepsia, apesar das qualidades dele. Faltam estudos padronizados (p. 15–18). O questionário está transcrito nas p. 17–18 e **não deve ser reproduzido** no produto.

**Requisitos de produto:**

- **Proteger:**
  - nenhum protocolo, modelo de PCMSO, sugestão por risco, sugestão de IA ou "pacote" de exames inclui **EEG como exame de rotina**, nem para trabalho em altura, eletricidade, condução ou espaço confinado;
  - se o médico incluir EEG, o sistema registra como indicação clínica individual, com justificativa livre, **sem** propagar para o GHE;
  - não oferecer o questionário OMS de epilepsia como triagem em massa.
- **Só documentar:** no catálogo de exames, uma nota informativa: "EEG: exame diagnóstico, não de rastreamento (ANAMT 2015)".

### D11 — Resolução de Revogação da SCMA 01/2004

- **Autoria e data:** Diretoria da ANAMT, assinada por Zuher Handar (presidente), Curitiba, 14/12/2015. Uma página.
- **Classificação:** ato institucional que **revoga** a "Sugestão de Conduta Médico Administrativa SCMA nº 01/2004 – Exames complementares para trabalhadores em trabalho em altura". A justificativa é a divergência com a Diretriz 01/2015 (D10) quanto ao EEG, considerando as repercussões técnicas, éticas, administrativas e legais.

**Requisitos de produto:**

- **Proteger:** nenhuma lista de exames derivada da SCMA 01/2004 entra no produto: EEG, ECG ou qualquer "bateria para altura". O D12 (p. 3) confirma a revogação e diz que a **NR-35 não define exames complementares nem critérios de aptidão**, que são do médico.
- **Só documentar:** registrar em "fontes superadas", na seção 4 abaixo.

### D12 — "Rastreamento por Eletrocardiograma: acidentes, morte súbita, síncope e trabalho"

- **Autoria e data:** ANAMT (Myung E, Covre E, Domingos Neto J, Murta GA e outros), elaborado em 02/02/2018 (p. 1). São 21 páginas. Tem apoio da AMB e de sociedades de especialidade (p. 21).
- **Classificação:** diretriz científica, com revisão sistemática (5.894 trabalhos recuperados e 5 selecionados, p. 2) e graus de evidência. Válida.

**Pontos-chave:**

- O objetivo é avaliar o ECG de repouso como rastreamento em adultos assintomáticos para prevenir acidente, morte súbita e síncope (p. 2).
- A SCMA 01 foi revogada em 2015 por falta de evidência. A NR-35 não determina exames. A NR-15 (anexo do mergulho) exige ECG no mergulho profissional, e a aviação civil segue o regulamento próprio da ANAC (p. 3).
- Não há estudos primários que mostrem benefício. A morte súbita no trabalho é rara, entre 1,3 e 23,8 por milhão de pessoas-ano (p. 4). Quedas de altura são multifatoriais: fatores individuais, organizacionais, de equipamento e de ambiente (p. 5–6).
- A inaptidão como intervenção de controle de risco é controversa. Uma revisão de 2016 não achou evidência de que exames admissionais com inaptidão previnam eventos ou acidentes (p. 7).
- A alternativa sugerida para doença coronariana é rastrear e tratar fatores de risco modificáveis no ambiente ocupacional: peso, dislipidemia, tabagismo e hipertensão (p. 8).
- **Recomendação:** não usar ECG de repouso como rastreamento para prevenir acidentes, morte súbita ou síncope na Medicina do Trabalho (p. 10).

**Requisitos de produto:**

- **Proteger:**
  - nenhum modelo ou sugestão de exames inclui **ECG universal** para altura ou outra atividade;
  - exceções normativas específicas, como o mergulho, só entram se o médico as configurar, com referência à norma.
  - o sistema **não converte** achado de exame complementar em inaptidão automática.
- **Implementar (opcional):** indicadores coletivos de fatores de risco cardiovascular modificáveis no módulo de promoção (ver D05), sempre agregados.

### D13 — "Uso de cinta lombar, suporte ou órtese lombar: prevenção da lombalgia ocupacional"

- **Autoria e data:** ANAMT (Myung E, Domingos Neto J, Murta GA, Vieira A, Lima PR, Lessa LA, Benardo WM), elaborado em 15/10/2018 (p. 1). São 22 páginas. **O nome do arquivo diz "versão consulta pública"**. O texto extraído não confirma se esta é a versão final.
- **Classificação:** diretriz científica, com revisão sistemática (MEDLINE com 809 trabalhos; EMBASE e CENTRAL com 571, p. 2). Deve ser tratada como **versão de consulta pública** até confirmação da versão final.

**Pontos-chave:**

- Há fatores de risco individuais (obesidade, tabagismo, depressão) e biomecânicos com relação dose-resposta: para cada 10 kg levantados e para cada 10 levantamentos por dia (p. 3–4).
- Todos os ensaios misturaram prevenção primária e secundária, com qualidade metodológica limitada, sem possibilidade de cegamento e com adesão variável (p. 5–7).
- **Nenhum ensaio mostrou redução relevante de absenteísmo.** O benefício sobre incidência foi isolado e pequeno. Os danos relatados foram só desconforto (p. 6–7).
- **Recomendação:** não há evidência consistente para usar cinta, suporte ou órtese lombar na **prevenção primária** da lombalgia ou de lesões lombares ocupacionais (p. 9). A conclusão converge com NIOSH e CCOHS (p. 8).

**Requisitos de produto:**

- **Proteger:**
  - a cinta lombar **não** é sugerida como EPI nem como medida de controle para "levantamento ou transporte manual de cargas", no catálogo de EPI, no plano de ação ou na sugestão de IA de riscos (fatia 016);
  - se uma empresa cadastrar cinta lombar como EPI, exibir aviso informativo citando a diretriz, sem bloquear: o cadastro é da empresa, e o uso terapêutico individual é do médico assistente.
- **Implementar:** priorizar medidas de engenharia e organização (peso, frequência, auxílio mecânico) nas sugestões ligadas a esse risco.

### D09 — "Depressão em meio ocupacional: rastreamento e tratamento"

- **Autoria e data:** ANAMT (Domingos Neto J, Myung E, Murta GA, Vieira A, Lima PR, Lessa LA, Benardo WM), com apoio da AMB (p. 1 e 52). **O texto extraído não traz data.** O nome do arquivo indica 20/02/2019. São 52 páginas, das quais a p. 23 em diante são referências e o Anexo I (método e tabelas, p. 29–51).
- **Classificação:** diretriz científica do Projeto Diretrizes AMB, com revisão sistemática (21.232 recuperados e 54 selecionados, p. 2) e graus Oxford e GRADE (p. 51). A declaração final (p. 51) diz que o conteúdo deve passar pela crítica do médico responsável.

**Pontos-chave:**

- Epidemiologia: os números do IBGE 2013–2014 e do INSS 2016 estão na p. 4. Há evidência moderada de fatores ocupacionais associados: alta demanda, baixo controle, desequilíbrio entre esforço e recompensa, injustiça organizacional, baixo apoio social e violência (p. 5).
- O mapeamento em ambiente ocupacional é viável e tem acurácia aceitável. Os estudos seguem um roteiro: questionário ou entrevista estruturada, estratificação por gravidade, cruzamento com fatores ocupacionais e medidas preventivas ou curativas (p. 6). Os instrumentos citados incluem PHQ-9 e CES-D (p. 10 e tabelas p. 34–39).
- A depressão afeta presenteísmo, absenteísmo, afastamento, acidentes de trabalho e de trajeto e eventos adversos a pacientes (p. 11–16).
- Antidepressivos, terapia cognitivo-comportamental (presencial, por telefone ou web), intervenções multifacetadas e atenção primária centrada no trabalhador têm benefício (p. 16–19).
- Não há ensaio comparando rastrear com não rastrear trabalhadores. A evidência é indireta e de força moderada (p. 20–21).
- A diretriz chama de "infundada" a preocupação de que o rastreio seja usado na **seleção admissional** (p. 20). **Esta é a opinião dos autores, não uma garantia técnica.** O produto deve impedir esse uso de qualquer forma.
- **Recomendação (p. 22):** o rastreamento é recomendável, **desde que seguido de confirmação diagnóstica e tratamento**, com ações também sobre os fatores de risco do trabalho.

**Requisitos de produto:**

- **Implementar (opcional, em programa de saúde):**
  - rastreamento **voluntário** com instrumento validado, citando a fonte e verificando a licença de uso. O escore é "triagem positiva", **nunca** diagnóstico;
  - toda triagem positiva gera encaminhamento clínico e não um evento administrativo.
- **Proteger:**
  - o rastreamento de depressão **não** pode ser etapa do admissional nem critério de aptidão;
  - os resultados individuais ficam só no prontuário, com acesso da equipe de saúde;
  - RH e gestores veem apenas indicadores agregados, com supressão de células pequenas (ver ANAMT-RQ-18).
- **Implementar:** cruzar os indicadores agregados com os fatores psicossociais do PGR (módulo `/psychosocial/*`), para orientar medidas coletivas, e não individuais.

### D14 — "Avaliação Clínica e Funcional da Pessoa com Deficiência para o Trabalho"

- **Autoria e data:** Comissão Técnica de Inclusão & Diversidade da ANAMT, a pedido da AMB. O cabeçalho diz "AMB / ANAMT – 2018" (p. 1–2). As referências foram consultadas em agosto de 2018. São 19 páginas.
- **Classificação:** procedimento técnico, com consenso de sociedades de especialidade (p. 6–7). Não é norma. Os critérios legais que transcreve são de 2018 e precisam de **verificação jurídica de vigência**, por exemplo as normas posteriores a 2018 sobre visão monocular e a vigência da IN SIT 98/2012 **[conferir]**.

**Pontos-chave:**

- Adota o modelo biopsicossocial da LBI (Lei 13.146/2015): a deficiência resulta da interação entre o impedimento e as barreiras (p. 2–3 e 5).
- Traz definições: adaptação razoável, tecnologia assistiva, trabalho adaptado, teste de campo e o termo "PcD", que substitui "portador" e "PNE" (p. 4–6). Resume a reserva de vagas do art. 93 da Lei 8.213/91, de 2% a 5% (p. 4–5).
- Define papéis do médico assistente, do coordenador do PCMSO, do examinador, da enfermagem, da segurança, do RH e de outros (p. 7–9).
- **Princípio central (p. 9):** a avaliação é sempre individual, **sem contraindicação prévia e sem trabalho "recomendado" por tipo de deficiência**, ouvindo a pessoa.
- Roteiro de avaliação (p. 10–17):
  - histórico ocupacional;
  - tecnologias assistivas;
  - identificação da deficiência pelos critérios legais transcritos;
  - comprometimentos funcionais, em termos de autonomia;
  - exigências da função;
  - **laudo descritivo** com conteúdo mínimo: CID principal, origem, limitações, tipo, profissional, data e **ciência e autorização da PcD para divulgar o laudo ao Ministério do Trabalho** (p. 17).
- As necessidades de tecnologia assistiva e de treinamento de colegas são providenciadas antes do início, e a efetividade é acompanhada (p. 12).

**Requisitos de produto:**

- **Implementar:**
  - entidade **Avaliação de PcD** separada do ASO, com os campos do roteiro e do laudo (p. 10–17);
  - consentimento explícito para divulgar o laudo;
  - plano de adaptações razoáveis e tecnologias assistivas com responsável, prazo e acompanhamento da efetividade, reusando o modelo de plano de ação.
- **Proteger:**
  - deficiência **não** gera inaptidão nem restrição automática;
  - nenhuma regra do tipo "deficiência X impede a função Y";
  - o CID e o laudo da PcD não aparecem no ASO;
  - o RH vê só o enquadramento na cota e as adaptações necessárias, sem diagnóstico.
- **Só documentar:** os critérios legais (audiometria, acuidade, campo visual) aparecem como referência, **sem virar regra automática** de enquadramento, até validação jurídica.

---

## 3. Sugestões de Conduta Médico-Administrativa (2000–2004): referência histórica com princípios aproveitáveis

Todas as Sugestões são anteriores à NR-7 de 2020/2022 e à NR-1 do GRO/PGR. Elas citam a NR-7 de 1994/1996 (Portaria SSST 24/1994 e Portaria SSST 8/1996), a Nota Técnica SSST de 01/10/1996, a NR-9 e o PPRA. **Os princípios éticos e de boa prática continuam úteis. As referências normativas, os prazos, os valores e as listas não continuam.**

### D03 — Sugestão 5: elaboração e desenvolvimento do PCMSO

- **Autoria e data:** Comitê Especial da ANAMT (redação de Mariano Ravski), coordenado por Hudson de Araújo Couto. Versão 1.00, maio de 2000 (p. 16). São 26 páginas, com anexos 1 a 6.
- **Classificação:** sugestão médico-administrativa, hoje **referência histórica** na parte normativa. Cita PPRA, os Quadros I, II e III da NR-7 antiga e a Nota Técnica SSST de 1996.

**Pontos-chave (parafraseados):**

- O PCMSO deve focar promoção e prevenção em todos os níveis, e **não** ficar restrito a um "programa de atestados" (p. 1–3).
- **Cuidados na contratação (p. 3–5).** Esta parte é **historicamente datada**:
  - limite de trabalhadores por coordenador;
  - honorários;
  - checagem da capacidade de médicos subordinados;
  - cláusula de entrega das recomendações sob protocolo.
- **Conhecer o trabalho (p. 5–6):**
  - análise _in loco_ de cada função: atividades, jornada, pausas, ritmo, mobiliário e exigências físicas e psíquicas;
  - a mesma função em setores diferentes pode ter riscos diferentes;
  - formar grupos homogêneos.
- **Documento-base para 12 meses (p. 6–7):**
  - identificação da empresa;
  - riscos e exigências por função, setor ou GHE;
  - programação de exames com periodicidade;
  - critérios de interpretação;
  - condutas diante de alterações (Anexo 3, p. 22–23: avaliar nexo e capacidade; CAT se houver nexo; afastar do **risco** antes de afastar do trabalho; tratamento e acompanhamento);
  - medicina preventiva opcional, com concordância do empregador;
  - treinamentos;
  - promoção da saúde (opcional);
  - visitas periódicas;
  - indicadores (opcional);
  - primeiros socorros;
  - relatório anual com data de apresentação à CIPA e à direção.
- Planilha de **planejamento e acompanhamento (programado × realizado)**, assinada pelo médico e pela empresa, com avaliação em 12 meses e atualização anual (p. 8; Anexo 4, p. 24).
- Treinamento "trabalhar preservando a saúde" por grupo exposto, com ciência ou lista de presença arquivada (p. 8).
- **Exame ocupacional (p. 9–11):**
  - anamnese clínica e ocupacional completa e exame físico de todos os sistemas;
  - a diretriz rejeita expressamente o exame reduzido a uma pergunta e à medida da pressão (p. 10);
  - análise documental do histórico ocupacional no admissional e declaração de histórico de saúde (Anexo 5, p. 25);
  - diagnósticos codificados por CID **no prontuário**, para epidemiologia (p. 11).
- Recomendações à empresa em relatório com protocolo, evidências (foto ou filme), prioridades e alternativas (p. 11).
- Visitas periódicas planejadas, registro do gestor da área e **adendos datados ao PCMSO** quando o ambiente muda (p. 12–13; Anexo 6, p. 26).
- No ASO, o risco aparece de forma específica: agente e categoria, por exemplo "químico: chumbo", e não só "químico" (p. 13).
- **Relatório anual (p. 13–14):**
  - perfil dos avaliados;
  - percentual de normalidade, de doenças não ocupacionais e de doença relacionada ao trabalho, confirmada ou suspeita, por função ou setor;
  - estudo do absenteísmo.
- **Prontuário (p. 14–15):**
  - registro legível, guardado por no mínimo 20 anos após o desligamento (fundamentado no Código Civil da época);
  - transferência ao novo coordenador só com protocolo e lista;
  - cópias dos exames entregues ao trabalhador.
- **Ética (p. 15–16):**
  - a capacidade laborativa é informada só como conclusão (apto, inapto ou contraindicado), preservando o diagnóstico;
  - examinar de fato;
  - não deixar atestado em branco;
  - não assinar PCMSO sem conhecer o local.

**Requisitos de produto:**

- **Implementar:**
  - modelo de PCMSO com as seções acima, adaptadas à NR-7 vigente (estrutura própria na §5.2);
  - cronograma **programado × realizado**;
  - adendos datados e versionados;
  - visitas técnicas com registro e ciência do gestor;
  - recomendações com protocolo de recebimento;
  - relatório com indicadores por GHE ou função **com supressão de grupos pequenos**;
  - transferência de prontuário entre coordenadores com termo e lista.
- **Proteger:** o CID fica no prontuário e nunca no ASO nem na visão do RH. O exame não pode ser concluído com anamnese ou exame físico vazios: obrigar um registro mínimo, sem impor o conteúdo clínico.
- **Só documentar:** o prazo de guarda segue a NR-7 vigente **[conferir item]**, não o fundamento de 2000. Limites de capacidade, honorários e tempos (ver §4) não entram.

### D04 — Sugestão 6 (cabeçalho interno "SCMA – ANAMT / 04"): Atestado de Saúde Ocupacional (ASO)

- **Autoria e data:** redação de Luiz Oscar Dornelles Schneider, coordenada por Hudson de Araújo Couto. Versão 1.00, abril de 2001 (p. 26). São 26 páginas. **A numeração é inconsistente:** a p. 1 diz "Sugestão 6", e os cabeçalhos dizem "SCMA – ANAMT / 04" e "Sugestão 4".
- **Classificação:** sugestão médico-administrativa. Os princípios éticos continuam válidos. A base normativa é **histórica**: NR-7 de 1994/1996, item 7.4.4 ("2 vias"), Instrução Técnica de 1996, NR-9 9.3.3 e PPRA. Os itens equivalentes de hoje são os 7.5.19 e 7.5.19.1, conforme o D02 e as referências do projeto.

**Pontos-chave:**

- O ASO encerra um ato médico e tem consequência ética, civil e penal. A sugestão cita o Código de Ética Médico e os Códigos Civil e Penal da época (p. 2–4).
- **Pressupostos antes de atestar a aptidão (p. 5–6):**
  - conhecer o posto e o processo daquele trabalhador, porque atividades com o mesmo nome podem ter riscos diferentes;
  - exame clínico orientado às patologias ocupacionais e às não ocupacionais que afetam o trabalho;
  - interpretar os exames complementares em função dos riscos;
  - **deduzir** a aptidão;
  - indicar restrições;
  - inaptidão só com diagnóstico de certeza e risco ao trabalhador ou a terceiros.
- Não examinar sem conhecer o trabalho. **Nunca assinar ASO em branco.** Todo conteúdo do ASO deve estar no prontuário (p. 6–9).
- **Conteúdo mínimo comentado (p. 10–15), na estrutura antiga:**
  - identificação e função, completada pelo setor;
  - riscos ocupacionais **específicos** ou ausência deles, com exemplos (p. 11–12) e "pontos de controle" de coerência entre risco e exame, como ruído e audiometria;
  - procedimentos e exames com data, porque a data serve para validade;
  - coordenador com CRM;
  - apto ou inapto;
  - examinador legível, com contato;
  - data e assinatura.
- **Decisão médica e decisão da empresa (p. 14–15).** O médico **não** responde pela demissão: ele informa as restrições, e a empresa decide administrativamente. Inaptidão é para poucos casos.
- **Informação ao trabalhador (p. 16–17):**
  - informar o diagnóstico ao trabalhador e registrar as restrições no ASO;
  - **o ASO é documento administrativo: sem diagnóstico, sem dados do exame físico e sem resultados.** Tipo e data do exame são permitidos (p. 17).
- **Situações complexas (p. 18–19):**
  - se a empresa contrata um trabalhador declarado inapto, a responsabilidade é da empresa, e o desacordo médico fica registrado;
  - o coordenador elabora o PCMSO e o examinador responde pelos exames que faz;
  - a deficiência pode ser caracterizada e informada;
  - a recomendação sobre CID em atestados é de 2001 (ver §4).
- **Três modelos de ASO (p. 20–25):**
  - com restrições;
  - só apto ou inapto;
  - com listas de riscos e de exames.
  - Todos trazem a ciência do trabalhador.
  - Ao indicar restrição, **não se justifica** a restrição à empresa. O diagnóstico é explicado ao trabalhador e registrado no prontuário com ciência (p. 21).

**Requisitos de produto:**

- **Implementar:**
  - conferência 7.5.19.1 (já existe em `/health-exams/[id]/aso`);
  - **alerta de coerência** entre risco do PGR/PCMSO e exames programados: um alerta de conferência, **não** bloqueio clínico;
  - campo de restrições descritivas, opcional e preenchido pelo médico;
  - registro de "desacordo médico" quando a empresa decide contra a conclusão;
  - ciência e entrega ao trabalhador (já existe: NOB-165).
- **Proteger:**
  - o ASO não aceita campos de diagnóstico, CID, resultado de exame ou achado clínico. Validar texto livre com aviso quando aparecer padrão de CID;
  - sem ASO pré-assinado ou "em branco". O sistema **não** assina por ninguém, o que já é regra do projeto;
  - a conclusão de aptidão é sempre inserida pelo médico examinador, **nunca calculada**.
- **Só documentar:** a orientação de não listar riscos de acidente nem riscos genéricos no ASO vem da Nota Técnica de 1996. **[Conferir]** contra a redação vigente do 7.5.19.1 (alínea dos riscos) antes de virar regra.

### D05 — Sugestão 7: ações de promoção da saúde

- **Autoria e data:** Comissão Técnica de Promoção da Saúde (Michel Patrick Polity, Ricardo de Marchi, Mariano Ravski e colaboradores), coordenada por Hudson de Araújo Couto. Versão 1.00, fevereiro de 2002 (p. 30). São 30 páginas.
- **Classificação:** sugestão médico-administrativa. A **estrutura de programa** é aproveitável. O **conteúdo clínico** (vacinas, metas, números) é **histórico** e não deve ser usado.

**Pontos-chave:**

- O médico do trabalho atua em todos os níveis de prevenção de Leavell & Clark. Negligenciar a prevenção primária equivale a um fator de risco permanente (p. 2).
- Perfil do médico (p. 5):
  - basear-se em evidência;
  - registrar as ações de forma confiável para validar os programas;
  - comunicar bem;
  - **respeitar valores e escolhas individuais.** Impor o conhecimento científico à vontade das pessoas não se justifica eticamente;
  - trabalhar em equipe multiprofissional.
- **Estratégia (p. 6–7):** levantamento inicial do perfil de saúde → definição de indicadores → metas gerais → planejamento orçamentário → estratégia de comunicação → base de dados de referência → plano de ação. O perfil é levantado com questionário testado e adaptado à cultura local, cobrindo as dimensões física, ocupacional, social, espiritual, intelectual e emocional.
- A análise permite conclusões epidemiológicas do grupo e individuais **para uso em consultório** (p. 8).
- **Tipos de ação (p. 8–9):**
  - comunicação;
  - educativas;
  - **intervenção preventiva** dirigida a quem tem fatores de risco e **participa por iniciativa própria**;
  - modelo multinível de mudança de comportamento.
- **Plano de ação em três blocos de perguntas (p. 10):**
  - estrutura;
  - processo: participação, controle, _feedback_, administração e **documentação e guarda**;
  - resultados: conhecimento, comportamento, economia e retorno sobre investimento.
- **Implantação (p. 11):** definição de temas, duração, orçamento por tema, ações, meios de comunicação, agendamento, documentação e análise, e levantamento anual. Fazer "menos e bem".
- **Sustentação (p. 12–13):**
  - repetir o questionário a cada 12 meses, com questões de participação e qualidade;
  - comparar os indicadores;
  - manter os temas antigos ativos.
- Resultados esperados de programas maduros (p. 13).
- **Temas (p. 14–28):** peso, pressão arterial, estresse, colesterol, diabetes, vacinação, bem-estar, alimentação, coluna, álcool e drogas, exercício, tabaco, direção e lesões no lar e no lazer.
  - No tema estresse, a sugestão propõe **classificar cada trabalhador examinado no periódico** por nível e origem do estresse (p. 16). Ver a proteção abaixo.
  - No bem-estar, a sugestão destaca **sigilo** e programas de assistência ao empregado (p. 23).
  - Em álcool e drogas, recomenda uma **comissão** que tire do médico a condução da política, para preservar a independência dele (p. 25).

**Requisitos de produto:**

- **Implementar:** um **Programa de Promoção da Saúde** como entidade própria, com a estrutura da §5.3: perfil inicial, indicadores, metas, planejamento, responsáveis, comunicação, execução, evidências e avaliação anual.
- **Proteger:**
  - participação voluntária nas intervenções individuais;
  - dados individuais (questionários de perfil, triagens) ficam só com a equipe de saúde;
  - **nenhuma classificação individual de estresse** (ou de qualquer comportamento) visível para RH ou gestão. Se houver mapeamento, só agregado e com supressão de grupos pequenos;
  - sem ranqueamento de trabalhadores.
- **Só documentar:** os temas servem de sugestões editáveis de catálogo. Calendários vacinais, faixas e percentuais **não** são carregados como regra (ver §4).

### D06 — Sugestão 8: interação do médico do trabalho com a perícia da Previdência Social

- **Autoria e data:** Eduardo H. R. de Almeida, Elôa N. Porto, Enrico Supino, Sérgio F. X. da Costa e Paulo Gonzaga, coordenados por Hudson de Araújo Couto. Versão 1.00, novembro de 2002 (p. 23–24). São 24 páginas.
- **Classificação:** sugestão médico-administrativa e **referência histórica** do lado previdenciário. Cita o Decreto 3.048/99 em versão antiga, as INs 57/2001 e 78/2002, espécies de benefício, "fases" periciais (que o próprio texto já dizia superadas, p. 6), fax e ofício.

**Pontos-chave:**

- O INSS segura a **capacidade laborativa**, e não a doença. A sequência pericial é: há doença, há incapacidade, há nexo técnico (p. 4 e 7).
- A sugestão separa o **nexo causal**, que cabe ao médico do trabalho, do **nexo técnico**, que cabe à perícia do INSS (p. 17).
- **Condutas gerais (p. 15–17):**
  - registros atualizados;
  - controle epidemiológico por GHE;
  - diagnóstico diferencial cuidadoso;
  - junta médica nos casos polêmicos, com assinatura de todos;
  - acompanhar afastamentos e **reabilitados e readaptados**;
  - CAT com relatório detalhado quando devida;
  - **preservar o direito do trabalhador** de buscar a Previdência;
  - intervir o mínimo na relação entre o segurado e o INSS.
- **Retorno ao trabalho (p. 19–22):**
  - exame de retorno detalhado **antes** de o trabalhador reassumir;
  - cinco cenários de retorno, conforme a queixa e o achado clínico, com condutas que incluem inaptidão para a função habitual, readaptação e reencaminhamento ao INSS;
  - **o texto alerta:** se a empresa bloqueia o retorno após alta do INSS, pode ter de pagar os dias não trabalhados (p. 19).
- Atenção ao posto de trabalho no retorno, para evitar recidiva (p. 23).

**Requisitos de produto:**

- **Implementar:**
  - **exame de retorno** vinculado ao afastamento, o que já existe parcialmente (sinalização 7.5.19.5 c no Postman);
  - registro de **divergência entre a alta do INSS e a avaliação do médico**, como alerta para o jurídico e o RH sem diagnóstico, **sem** decisão automática;
  - acompanhamento de **reabilitados e readaptados**: as restrições ficam vigentes e aparecem na mudança de função;
  - registro de junta médica (participantes e conclusão).
- **Proteger:**
  - o sistema **não** estabelece nexo automaticamente;
  - o sistema **não** emite CAT sozinho, porque a emissão é do empregador. Pode lembrar e preparar dados quando o médico registra uma doença relacionada ao trabalho.
- **Só documentar:** espécies de benefício, fases periciais e INs citadas **não** viram campos nem regras.

### D07 — SCMA nº 02/2004: médico coordenador ou examinador do PCMSO como assistente técnico

- **Autoria e data:** Luiz Frederico Hoppe (Diretor de Ética e Defesa Profissional da ANAMT), com colaboradores e coordenação de Arlindo Gomes. Belo Horizonte, 27/09/2004 (p. 4). São 4 páginas. **Diferente das demais Sugestões, permite reprodução desde que citada a fonte** (p. 4).
- **Classificação:** sugestão médico-administrativa de natureza **ética**. Ela própria diz que é guia e não regra definida (p. 1). Cita a Resolução CREMESP 76/1996 (art. 14), a Resolução CFM 1.488/1998 (art. 12) e o art. 120 do Código de Ética Médica **então vigente**. A numeração desses artigos pode ter mudado com códigos e resoluções posteriores **[conferir]**.

**Pontos-chave:**

- **Ementa (p. 1):** o médico do trabalho coordenador ou examinador do PCMSO, atual ou antigo, **não deve** atuar como assistente técnico da empresa **nem** do trabalhador dessa empresa.
- O fundamento é o dever de **isenção** e de credibilidade perante as duas partes, e o compromisso ético com os trabalhadores, que é **perene** mesmo depois de deixar a empresa (p. 2–4).

**Requisitos de produto:**

- **Proteger (alerta):** se o produto registrar perícias ou assistência técnica (fora do escopo atual), alertar quando o profissional for ou tiver sido coordenador ou examinador da mesma empresa.
- **Só documentar:** este princípio vale como política para a escolha de médicos no cadastro.

### D08 — Sugestão 4: distúrbios por sobrecarga funcional dos membros superiores

- **Autoria e data:** Comissão Técnica de Ergonomia (Sâmia M. B. Arantes e membros ad hoc), com redação final de Hudson de Araújo Couto. Versão 1.00, abril de 2000 (p. 32–33). São 33 páginas.
- **Classificação:** sugestão médico-administrativa e **referência histórica**. Cita a Portaria 3.751/1990, o Decreto 2.172/1997 e a OS/IN INSS 606/1998. Traz ainda um erro de data na Lei 8.213 (p. 1). O conteúdo de ergonomia preventiva é aproveitável. Parte das condutas de admissão é **inaceitável hoje** (ver proteções).

**Pontos-chave:**

- Sete momentos de conduta: risco ergonômico, admissional, atendimento à queixa, nexo, reintegração, providências legais e aspectos jurídicos (p. 3).
- **Determinantes (p. 4–7):**
  - biomecânicos: força, repetitividade, postura e compressão ou vibração;
  - organização do trabalho;
  - fatores psicossociais;
  - anulação dos mecanismos de regulação;
  - vulnerabilidade pessoal.
  - Fator psicossocial sozinho, sem fator biomecânico, não justifica lesão (p. 7).
- **Prevenção (p. 7–9):**
  - identificar postos de risco e GHE;
  - confirmar a classificação com mais de um critério (Moore-Garg, OSHA, Couto, Rodgers, OCRA/IEA);
  - recomendar correções e cobrar **planos de ação** (o item que a sugestão considera o mais importante);
  - epidemiologia das queixas;
  - sistema de gestão da ergonomia com comitê e monitoramento.
- **Atendimento (p. 10–19):**
  - diagnóstico clínico correto, porque "LER/DORT não é diagnóstico" (p. 11);
  - exame físico detalhado;
  - diagnóstico diferencial com especialistas;
  - quadro de lesões, causas e diferenciais (p. 18–19).
- **Nexo (p. 19–20):**
  - especialistas descrevem as alterações sem rotulá-las como ocupacionais;
  - análise qualitativa da tarefa por ação técnica;
  - **cautela com o "critério epidemiológico"**, ou seja, com o fato de colegas estarem acometidos.
- **Reintegração (p. 21–25):**
  - reintegrar cedo;
  - protocolo com reunião entre supervisor, segurança e trabalhador, registrada em **ata assinada**;
  - não criar setores para lesionados.
- **ASO e CAT (p. 26–28):** inapto ou apto com restrição conforme o caso; CAT quando a doença é confirmada; registrar achados negativos no demissional.

**Requisitos de produto:**

- **Implementar:**
  - no PGR: risco ergonômico de membros superiores com ferramenta de avaliação declarada, GHE e **plano de ação** (reusar `action_plans`);
  - queixa de dor como **indicador coletivo** por setor, agregado;
  - protocolo de reintegração com ata e participantes;
  - no demissional, campo para registrar achados negativos explicitamente, no prontuário.
- **Proteger:**
  - **sem triagem de "predispostos" no admissional** e **sem testes de personalidade** compartilhados com o RH. O texto de 2000 sugere os dois (p. 10–11). Isso é discriminatório e incompatível com a proteção de dados de saúde;
  - nexo nunca é automático, inclusive pelo critério epidemiológico.
- **Só documentar:** o quadro da OS 606/1998 não vira regra diagnóstica.

---

## 4. Afirmações que NÃO podem virar regra no produto

**Revogadas ou superadas:**

1. **A SCMA 01/2004 e suas listas de exames para trabalho em altura**, incluindo EEG e ECG. Foi revogada em 14/12/2015 (D11). A NR-35 não define exames (D12 p. 3).
2. **EEG de rastreamento**, com ou sem fotoestimulação, em qualquer função (D10 p. 14 e 19).
3. **Questionário OMS de epilepsia aplicado de forma sistemática** (D10 p. 18).
4. **ECG de repouso como rastreamento universal** para prevenir acidente, morte súbita ou síncope (D12 p. 10).
5. **Cinta lombar como EPI ou medida preventiva de lombalgia** (D13 p. 9). Esta diretriz ainda é versão de consulta pública.

**Referências normativas antigas** (D03, D04, D06 e D08): 6. A NR-7 de 1994/1996: item 7.4.4 ("ASO em 2 vias"), Quadros I, II e III, Portaria SSST 8/1996 e Nota Técnica SSST de 1996. 7. A NR-9 e o PPRA (item 9.3.3). 8. A OS/IN INSS 606/1998, as INs 57/2001 e 78/2002, o Decreto 2.172/1997, espécies e "fases" de benefício e comunicação por fax.

- Usar sempre a NR-7 e a NR-1 vigentes.

**Recomendações de capacidade, preço e tempo** (D03), que não são norma e seriam ingerência na prática médica: 9. Limite de 3.000 ou 2.000 trabalhadores por coordenador, conforme o grau de risco (p. 4). 10. A planilha de honorários, as alternativas de cobrança e a tabela AMB 99 (Anexo 1, p. 17–20). 11. Tempos médios de 30, 25 e 30 minutos por exame (p. 18). 12. Periodicidade das visitas "tri, quadri ou semestral" (p. 12) e "3 funções por hora" na visita (p. 18).

**Prazos, conteúdos e fundamentos datados:** 13. O prazo de guarda de prontuário **fundamentado** no art. 177 do Código Civil antigo (D03 p. 14; D04 p. 9). O prazo vale pela NR-7 vigente **[conferir]**. 14. Sobre CID, o D04 (p. 19) diz que só pode ser informado com autorização e em doença infectocontagiosa. Isso **não** vira regra de liberação: o produto simplesmente **não** põe CID no ASO. 15. "Não colocar riscos de acidente no ASO" (D03 p. 13; D04 p. 12) depende de conferir a alínea de riscos do 7.5.19.1 vigente.

**Listas de exames dos modelos de ASO** (D04 p. 25): 16. Os modelos incluem EEG, ECG, Anti-HIV e Beta-HCG. **Não** devem ser carregadas como catálogo padrão. Testagem de HIV e de gravidez em exame ocupacional tem restrição legal e risco discriminatório. Validar com o jurídico antes de qualquer menção.

**Conteúdo clínico de 2002** (D05): 17. Calendários e indicações vacinais. Exemplos: hepatite B gratuita só para menores de 19 anos; lista de estados endêmicos de febre amarela; esquemas de antitetânica. Seguir o calendário oficial vigente, definido pelo médico. 18. O percentual de "fatores de influência na saúde" (53/20/17/10%), os números da pesquisa Mercer de 1999 e as promessas de retorno sobre investimento. 19. **Classificação individual de estresse** no exame periódico (D05 p. 16).

**Condutas inaceitáveis hoje:** 20. **Triagem de "predispostos" e testes de personalidade no admissional com o RH** (D08 p. 10–11). 21. **Reintegração "obrigatória" na mesma área** como política (D08 p. 23). É decisão caso a caso. 22. Prazo de "10 a 15 dias" de recuperação (D08 p. 19).

**Ressalvas de leitura:** 23. A ideia de que a preocupação com o uso de rastreamento de depressão na **seleção admissional** é "infundada" (D09 p. 20) **não** justifica relaxar as proteções do produto. 24. O acórdão do TRT-15 de 15/09/2026 **não é definitivo**, porque ainda cabe recurso (D02 p. 4). A regra do produto se apoia na Resolução CFM 2.323/2022, art. 6º, I. 25. Os critérios legais de enquadramento de PcD transcritos em 2018 (D14 p. 13–15) não viram regra automática sem verificar a vigência. 26. A numeração de artigos do Código de Ética e das resoluções CFM e CREMESP citadas em 2004 (D07) deve ser conferida antes de citar em tela.

---

## 5. Estruturas que o produto pode adotar como modelos próprios

São modelos **do PGR-e**, inspirados nos documentos, sem reproduzir os formulários da ANAMT.

### 5.1 ASO (complementa a conferência 7.5.19.1 já existente)

| Bloco         | Campos                                                                                              | Regras                                                                                                                                  |
| ------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Tipo          | admissional, periódico, retorno ao trabalho, mudança de riscos ocupacionais, demissional (D02 p. 1) | O motivo clínico do retorno (por exemplo, doença ocupacional) fica no prontuário. Exibi-lo no ASO é decisão a validar com o Dr. Alcides |
| Organização   | razão social, CNPJ ou CAEPF, estabelecimento                                                        | Vem do cadastro                                                                                                                         |
| Trabalhador   | nome, CPF, função, setor ou GHE                                                                     | O setor liga a função aos riscos (D04 p. 10)                                                                                            |
| Riscos        | agentes **específicos** do PGR que exigem controle médico, ou "inexistência" declarada              | Agente e categoria, nunca só a categoria (D03 p. 13)                                                                                    |
| Procedimentos | exame clínico (data) e exames complementares (tipo e data)                                          | **Sem resultados** (D04 p. 17)                                                                                                          |
| Modalidade    | `presencial` ou `presencial_no_exterior_com_interconsulta`                                          | Sem modalidade válida, o ASO não é gerado (D02)                                                                                         |
| Conclusão     | apto ou inapto, e restrições descritivas opcionais                                                  | Inserida pelo médico examinador. Sem diagnóstico e sem justificativa (D04 p. 21)                                                        |
| Responsáveis  | médico responsável pelo PCMSO (nome e CRM) ou dispensa; examinador (nome, CRM e contato)            | Coordenador vigente na data do exame (já existe)                                                                                        |
| Formalização  | data, assinatura do examinador, ciência e entrega ao trabalhador                                    | O sistema não assina. A entrega tem comprovante (já existe)                                                                             |
| Trilha        | vínculo com o prontuário do atendimento; registro de desacordo médico, se houver                    | Fica no prontuário e na auditoria, sem dados clínicos no ASO                                                                            |

### 5.2 PCMSO

1. Identificação da organização e dos estabelecimentos.
2. Vínculo com o PGR: inventário de riscos por função, setor ou GHE, com data da versão.
3. Exigências físicas e psíquicas por função, a partir das visitas.
4. Programação de exames por GHE: tipo, periodicidade e justificativa ligada ao risco. **Sem pacotes universais** de EEG ou ECG.
5. Critérios de interpretação e **condutas diante de alterações**: avaliar o nexo, afastar do risco antes de afastar do trabalho, encaminhar, apoiar a decisão sobre CAT e acompanhar.
6. Ações coletivas: treinamentos ("trabalhar preservando a saúde"), primeiros socorros e promoção da saúde (link para §5.3).
7. Plano de visitas técnicas e registro de cada visita, com ciência do gestor.
8. Recomendações à organização: prioridade, alternativas, evidências e protocolo de recebimento.
9. Cronograma **programado × realizado** e indicadores coletivos.
10. Relatório analítico: data de apresentação e destinatários; indicadores por GHE **com supressão de grupos pequenos**. O conteúdo mínimo segue a NR-7 vigente **[conferir]**.
11. Adendos datados e versionamento.
12. Responsável pelo PCMSO, examinadores formalmente designados e assinaturas.

### 5.3 Programa de Promoção da Saúde (D05 p. 6–13)

| Etapa              | Conteúdo                                                                                                                       | Dados e privacidade                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| **Perfil inicial** | questionário validado nas dimensões física, ocupacional, social, emocional, intelectual e espiritual; adesão voluntária        | Individual só com a equipe de saúde. Para a gestão, só agregado                                                |
| **Indicadores**    | indicadores escolhidos, por exemplo: participação, cobertura vacinal, proporção com pressão controlada e absenteísmo por causa | Só agregados, com **limiar mínimo de grupo** (por exemplo, n < 5 suprimido; valor a definir com o Dr. Alcides) |
| **Metas**          | meta por indicador e prazo                                                                                                     | —                                                                                                              |
| **Planejamento**   | temas do período, duração, orçamento por tema e agenda                                                                         | —                                                                                                              |
| **Responsáveis**   | dono do programa, equipe multiprofissional e comissão (por exemplo, para álcool e drogas, D05 p. 25)                           | O médico não conduz a política disciplinar                                                                     |
| **Comunicação**    | canais, peças, calendário e canal aberto para dúvidas                                                                          | —                                                                                                              |
| **Execução**       | ações educativas, campanhas e intervenções preventivas voluntárias                                                             | Inscrição voluntária                                                                                           |
| **Evidências**     | listas de presença, materiais e registros de campanha                                                                          | Anexos no GED                                                                                                  |
| **Avaliação**      | reaplicar o perfil a cada 12 meses; comparar indicadores; avaliar a qualidade e a participação; manter temas anteriores        | Comparação só agregada                                                                                         |

---

## 6. Tabela consolidada de requisitos

Legenda de impacto: **Implementar** = funcionalidade; **Proteger** = trava, validação ou permissão; **Documentar** = nota, ajuda ou texto, sem lógica.

| ID          | Requisito                                                                                                                             | Fonte (doc e página)                 | Classificação                               | Impacto                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------- | ------------------------------------------- |
| ANAMT-RQ-01 | O ASO só é gerado ou anexado com exame clínico de modalidade **presencial** registrada                                                | D02 p. 1–2 e 4                       | Normativo (CFM 2.323/2022, art. 6º, I)      | Implementar + Proteger                      |
| ANAMT-RQ-02 | A teleconsulta do produto é separada do fluxo de ASO e serve só para orientação, triagem, interconsulta, seguimento e envio de exames | D02 p. 4                             | Normativo                                   | Proteger                                    |
| ANAMT-RQ-03 | Fluxo de exceção do expatriado (art. 7º), com campos obrigatórios e emissão pelo responsável pelo PCMSO                               | D02 p. 2 e 4                         | Normativo                                   | Implementar                                 |
| ANAMT-RQ-04 | A dispensa do demissional (7.5.11) nunca é apresentada como "demissional remoto"                                                      | D02 p. 1                             | Normativo                                   | Proteger + Documentar                       |
| ANAMT-RQ-05 | O ASO exige vínculo com os riscos do PGR/PCMSO da função, ou inexistência de risco declarada                                          | D02 p. 2; D04 p. 5–6 e 10–12         | Normativo (CFM art. 6º, III)                | Implementar                                 |
| ANAMT-RQ-06 | O ASO exige registro de prontuário do mesmo atendimento. O formato eletrônico não muda a exigência presencial                         | D02 p. 2; D04 p. 8–9                 | Normativo (CFM art. 6º, IV; NR-7 7.6.1.3)   | Implementar                                 |
| ANAMT-RQ-07 | O ASO não aceita diagnóstico, CID, achado clínico nem resultado de exame. Permite tipo e data                                         | D04 p. 17 e 21; D03 p. 15            | Sugestão (princípio ético vigente)          | Proteger                                    |
| ANAMT-RQ-08 | Conclusão apto ou inapto inserida pelo examinador, com restrições descritivas opcionais e sem justificativa                           | D04 p. 14–15 e 20–21                 | Normativo (7.5.19.1) + Sugestão             | Implementar                                 |
| ANAMT-RQ-09 | O sistema nunca calcula nem sugere aptidão a partir de exames, questionários ou deficiência                                           | D04 p. 5–6; D12 p. 7; D14 p. 9       | Diretriz + Sugestão                         | Proteger                                    |
| ANAMT-RQ-10 | Separar a conclusão médica da decisão administrativa da empresa e registrar o desacordo médico                                        | D04 p. 14 e 18                       | Sugestão                                    | Implementar                                 |
| ANAMT-RQ-11 | Sem ASO "em branco" ou pré-assinado. O sistema não assina por ninguém                                                                 | D04 p. 7–8; D03 p. 15–16             | Sugestão (ético)                            | Proteger                                    |
| ANAMT-RQ-12 | Identificar o examinador e o responsável pelo PCMSO separadamente (nome e CRM)                                                        | D04 p. 13, 15 e 18                   | Normativo (7.5.19.1)                        | Implementar (existente; conferir)           |
| ANAMT-RQ-13 | Riscos no ASO como agentes específicos (agente e categoria) ou "inexistência"                                                         | D03 p. 13; D04 p. 10–12              | Sugestão; conferir a alínea vigente         | Implementar                                 |
| ANAMT-RQ-14 | Alerta (não bloqueio) de coerência entre risco e exame programado, por exemplo ruído e audiometria                                    | D04 p. 10–12                         | Sugestão                                    | Implementar                                 |
| ANAMT-RQ-15 | Ciência do trabalhador, entrega da via e orientação sobre prevenção                                                                   | D04 p. 16–17 e 20; D03 p. 15         | Normativo (7.5.19) + Sugestão               | Implementar (existente)                     |
| ANAMT-RQ-16 | Modelo de PCMSO com as seções da §5.2, vinculado à versão do PGR                                                                      | D03 p. 6–8; D02 p. 1                 | Normativo (vínculo PGR) + Sugestão          | Implementar                                 |
| ANAMT-RQ-17 | Cronograma programado × realizado com avaliação anual                                                                                 | D03 p. 8 e 24                        | Sugestão                                    | Implementar                                 |
| ANAMT-RQ-18 | Indicadores coletivos por GHE, função ou setor **com supressão de grupos pequenos**                                                   | D03 p. 13–14; D09 p. 6; D05 p. 8     | Sugestão + decisão de produto (LGPD)        | Implementar + Proteger                      |
| ANAMT-RQ-19 | Visitas técnicas registradas, com ciência do gestor, e adendos datados ao PCMSO                                                       | D03 p. 12–13 e 26                    | Sugestão                                    | Implementar                                 |
| ANAMT-RQ-20 | Recomendações à organização com prioridade, evidências e protocolo de recebimento                                                     | D03 p. 11                            | Sugestão                                    | Implementar                                 |
| ANAMT-RQ-21 | Treinamentos de saúde por grupo exposto, com lista de presença ou ciência                                                             | D03 p. 8                             | Sugestão                                    | Implementar (reusar Treinamentos)           |
| ANAMT-RQ-22 | Prontuário sem exclusão, com retenção pela NR-7 vigente e transferência entre coordenadores com termo e lista                         | D03 p. 14–15; D04 p. 9               | Sugestão; prazo pela NR-7 [conferir]        | Implementar                                 |
| ANAMT-RQ-23 | CID só no prontuário, para epidemiologia, nunca na visão do RH                                                                        | D03 p. 11 e 15                       | Sugestão                                    | Implementar + Proteger                      |
| ANAMT-RQ-24 | Segregação entre dados clínicos e RH: o RH vê só a conclusão, as restrições e as datas                                                | D03 p. 15; D04 p. 17; D05 p. 23      | Sugestão (ético) + LGPD                     | Proteger                                    |
| ANAMT-RQ-25 | EEG nunca entra em protocolos, sugestões ou pacotes de rotina. Só por indicação clínica individual                                    | D10 p. 9, 14 e 19; D11               | Diretriz científica                         | Proteger                                    |
| ANAMT-RQ-26 | Sem triagem sistemática com o questionário OMS de epilepsia                                                                           | D10 p. 18–19                         | Diretriz científica                         | Proteger                                    |
| ANAMT-RQ-27 | Sem ECG universal de rastreamento. Exceções só por norma específica configurada pelo médico                                           | D12 p. 3 e 10                        | Diretriz científica                         | Proteger                                    |
| ANAMT-RQ-28 | Sem "pacote de exames para altura". A NR-35 não define exames                                                                         | D12 p. 3; D11                        | Diretriz + histórico                        | Proteger + Documentar                       |
| ANAMT-RQ-29 | Cinta lombar nunca é sugerida como EPI ou controle de levantamento de carga. Aviso se for cadastrada                                  | D13 p. 8–9                           | Diretriz (consulta pública)                 | Proteger + Documentar                       |
| ANAMT-RQ-30 | Deficiência não implica inaptidão: avaliação individual sem regras por tipo de deficiência                                            | D14 p. 9                             | Procedimento técnico                        | Proteger                                    |
| ANAMT-RQ-31 | Avaliação de PcD e laudo separados do ASO, com consentimento para divulgação                                                          | D14 p. 10–17                         | Procedimento técnico                        | Implementar                                 |
| ANAMT-RQ-32 | Plano de adaptação razoável e tecnologia assistiva, com responsável, prazo e verificação de efetividade                               | D14 p. 12                            | Procedimento técnico                        | Implementar                                 |
| ANAMT-RQ-33 | Rastreamento de depressão só voluntário, fora do admissional, seguido de confirmação e cuidado. Resultado individual restrito à saúde | D09 p. 6, 20 e 22                    | Diretriz + decisão de produto               | Proteger + Implementar (opcional)           |
| ANAMT-RQ-34 | Instrumentos de triagem validados (com licença conferida). O escore não é diagnóstico                                                 | D09 p. 10, 22 e 34–39                | Diretriz científica                         | Implementar (opcional)                      |
| ANAMT-RQ-35 | Cruzar indicadores agregados de saúde mental com os fatores psicossociais do PGR                                                      | D09 p. 5–6                           | Diretriz científica                         | Implementar                                 |
| ANAMT-RQ-36 | Programa de Promoção da Saúde com a estrutura da §5.3                                                                                 | D05 p. 6–13                          | Sugestão                                    | Implementar                                 |
| ANAMT-RQ-37 | Intervenções de promoção voluntárias, respeitando a autonomia                                                                         | D05 p. 5 e 8                         | Sugestão (ético)                            | Proteger                                    |
| ANAMT-RQ-38 | Sem classificação individual de estresse ou comportamento visível para gestão ou RH                                                   | D05 p. 16 (contraponto)              | Decisão de produto                          | Proteger                                    |
| ANAMT-RQ-39 | Nexo causal nunca automático, inclusive pelo critério epidemiológico. Hipótese e decisão médica fundamentada                          | D06 p. 17; D08 p. 19–20              | Sugestão                                    | Proteger                                    |
| ANAMT-RQ-40 | CAT: o sistema lembra e prepara dados quando o médico confirma doença relacionada ao trabalho, mas não emite sozinho                  | D03 p. 22; D06 p. 10 e 17; D08 p. 27 | Sugestão; a obrigação legal é do empregador | Implementar + Proteger                      |
| ANAMT-RQ-41 | Exame de retorno antes de reassumir, com registro de divergência entre a alta do INSS e o médico como alerta sem diagnóstico          | D06 p. 19–22                         | Sugestão                                    | Implementar                                 |
| ANAMT-RQ-42 | Restrições de reabilitados e readaptados persistentes e visíveis em mudança de função                                                 | D06 p. 16; D08 p. 23–25              | Sugestão                                    | Implementar                                 |
| ANAMT-RQ-43 | Ergonomia de membros superiores no PGR com ferramenta declarada, GHE e plano de ação. Queixa de dor como indicador coletivo           | D08 p. 7–9 e 22                      | Sugestão                                    | Implementar (reusar `action_plans`)         |
| ANAMT-RQ-44 | Sem triagem de "predispostos" ou testes de personalidade no admissional e sem compartilhar com o RH                                   | D08 p. 10–11 (contraponto)           | Decisão de produto (antidiscriminação/LGPD) | Proteger                                    |
| ANAMT-RQ-45 | Demissional com registro explícito de achados negativos no prontuário                                                                 | D08 p. 26–28                         | Sugestão                                    | Implementar                                 |
| ANAMT-RQ-46 | Alerta de conflito: coordenador ou examinador, atual ou antigo, como assistente técnico ou perito da mesma empresa                    | D07 p. 1 e 4                         | Sugestão (ético)                            | Proteger (se o escopo existir) / Documentar |
| ANAMT-RQ-47 | Nenhuma lista de exames padrão com HIV, Beta-HCG, EEG ou ECG copiada dos modelos de 2001                                              | D04 p. 25                            | Referência histórica                        | Proteger                                    |
| ANAMT-RQ-48 | Sem limites de capacidade, preço ou tempo por consulta como regra                                                                     | D03 p. 4 e 17–20                     | Referência histórica                        | Documentar (não implementar)                |

---

## 7. Pendências para validar com o Dr. Alcides e com o jurídico

1. Restrições descritivas no ASO (RQ-08): o médico quer o campo opcional, ou só apto e inapto?
2. Motivo do retorno no ASO (§5.1): exibir ou manter só no prontuário?
3. Alínea de riscos do 7.5.19.1 vigente: inclui ou exclui riscos de acidente (RQ-13)?
4. Limiar mínimo de grupo para indicadores agregados (RQ-18 e §5.3).
5. Prazo de guarda do prontuário pela NR-7 vigente: confirmar o item (RQ-22).
6. Vigência dos critérios legais de PcD citados em 2018 (D14).
7. Situação do recurso no ACP 0010786-58.2025.5.15.0043 (D02). Isso não muda a regra do produto, que se apoia no CFM.
8. Versão final da diretriz de cinta lombar (D13 é "consulta pública").
