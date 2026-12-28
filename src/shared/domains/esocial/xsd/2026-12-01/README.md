# Esquemas XSD do S-2220 (evtMonit), leiaute S-1.3 (até NT 08/2026)

Arquivos oficiais do eSocial, copiados **sem alteração** (bytes idênticos, inclusive o CRLF
original: `.gitattributes` marca `*.xsd` desta pasta como `-text`). Só os 3 arquivos que o S-2220
usa: `evtMonit.xsd` inclui `tipos.xsd` e importa `xmldsig-core-schema.xsd`.

- Página de origem: https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais/
  ("Esquemas XSD eSocial - Leiautes v. S-1.3 (até NT 08/2026)").
- Nota Técnica: https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais/nota-tecnica-s-1-3-08-2026.pdf
  (24/11/2026), itens 3.2 e 3.3.
- Baixado em: 10/12/2026.
- Namespace: `http://www.esocial.gov.br/schema/evt/evtMonit/v_S_01_03_00`.

## Pacotes conferidos

| Produção em | Arquivo                                      | SHA-256 do zip                                                     |
| ----------- | -------------------------------------------- | ------------------------------------------------------------------ |
| 01/12/2026  | `2026-12-01_esquemas_xsd_v_s_01_03_00.zip`   | `ae4a07be5e2711f15cb548cdc64c78d620f47e15eaca52ee2cbbfa18b415a757` |
| 14/12/2026  | `2026-12-14_esquemas_xsd_v_s_01_03_00-2.zip` | `5629b7086ba2f59f482fda1aa5a7c4400e09d4456725f7f3ff5a429729f8fd8d` |
| 18/01/2027  | `2027-01-18_esquemas_xsd_v_s_01_03_00-2.zip` | `bf7bfa116c53820d77cef022cb6c64441f636303d56b87fc8e1b8577026c32e4` |

URL de cada pacote: `https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais/<arquivo>`.

Os 3 arquivos do S-2220 são **idênticos nos 3 pacotes** (as diferenças entre eles estão em outros
eventos: evtInfoEmpregador, evtTabRubrica, evtBasesTrab, evtCS, evtContProc e evtAnotJud). Por isso fica uma cópia só, nesta pasta, e as três
datas de produção apontam para ela (`S2220_SCHEMA_PACKAGES` em `../../s2220-schema.ts`).

| Arquivo                   | SHA-256                                                            |
| ------------------------- | ------------------------------------------------------------------ |
| `evtMonit.xsd`            | `0fea8e042f7dd6a261d81a2ca47af6a088108c7614c7019244e7df54c6a8a1c1` |
| `tipos.xsd`               | `a43e48e4b32e91e400f5a261aae8cc453c68834d0afc76bb91bff2bc9b2c9436` |
| `xmldsig-core-schema.xsd` | `66393d90addacbbcbc717e6c3a88162a5a0c504e4ab863f16d01814496772b79` |

## Escolha do pacote

A NT 08/2026 liga cada pacote XSD à **data de implantação no ambiente de produção** ("produção em
01/12/2026", "produção em 14/12/2026"); a produção restrita recebe alguns dias antes. O esquema
que vale é o do dia em que o evento é gerado e enviado, não a data do ASO. O sistema usa a **data
de geração do XML** (hoje, fuso de São Paulo) e o pacote com a maior data de produção que seja
menor ou igual a ela. Data anterior a 01/12/2026: nenhum pacote, e a geração é bloqueada.

Pacote novo: baixe o zip, compare os 3 arquivos; se mudarem, crie uma pasta com a data de produção
e acrescente a entrada em `S2220_SCHEMA_PACKAGES`. Nunca edite um XSD à mão.

## Assinatura

O XSD exige `ds:Signature` no fim do `eSocial`. O sistema **não assina e não transmite** (sem
certificado). A validação local aceita só a ausência dessa assinatura; qualquer outro erro é
devolvido.
