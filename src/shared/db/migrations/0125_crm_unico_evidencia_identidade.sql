-- NOB-121: o índice (org_id, crm) da 0029 recusava o mesmo texto de registro em outra UF ou em
-- outra categoria (CRM x CRP). A chave nova é (org_id, profession, registration_uf, crm), com
-- NULLS NOT DISTINCT: dois cadastros sem UF e com o mesmo texto continuam duplicata. A chave nova
-- contém a antiga, então nenhuma linha existente colide. O índice novo nasce antes da remoção do
-- antigo: em nenhum momento a tabela fica sem unicidade. O trigger medicos_registration_guard
-- (0081, forma canônica) não muda: ele já compara só a mesma categoria e a mesma UF (ou UF nula).
ALTER TABLE "medicos" ADD CONSTRAINT "uq_medicos_org_registration" UNIQUE NULLS NOT DISTINCT("org_id","profession","registration_uf","crm");--> statement-breakpoint
DROP INDEX "uq_medicos_org_crm";--> statement-breakpoint
-- Decisão C (runbook docs/deploy/identity-verifier.md): a verificação guarda só metadados, e a
-- referência de auditoria é um deles. NOT VALID: verificações anteriores sem referência ficam como
-- estão (nada é reescrito); a regra vale para as verificações novas.
ALTER TABLE "professional_identity_verifications" ADD CONSTRAINT "ck_identity_verifications_evidence_ref" CHECK ("professional_identity_verifications"."evidence_ref" is not null and btrim("professional_identity_verifications"."evidence_ref") <> '') NOT VALID;
