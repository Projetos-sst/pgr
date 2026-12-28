-- NOB-129 (0126): arquivo do GED vinculado a PGR, ART do responsável técnico (id do PGR), GES ou
-- risco só existe para quem vê o registro vinculado. A subconsulta roda sob a RLS do registro
-- (escritório, escopo do membro e serviço da empresa); sem vínculo, segue do escritório inteiro.
-- Máquina já tem documents_machine_attachment_scope (0089). Tipo de vínculo novo fica invisível
-- até ganhar regra própria. Sem SECURITY DEFINER; nenhuma policy de pgr, ges ou risks lê
-- documents (sem recursão 42P17).
CREATE POLICY "documents_linked_entity_scope" ON "documents" AS RESTRICTIVE FOR ALL TO "app_runtime" USING ((case
    when "documents"."related_entity_type" is null then true
    when "documents"."related_entity_type" = 'pgr' then exists (select 1 from public.pgr p where p.id = "documents"."related_entity_id" and p.org_id = "documents"."org_id")
    when "documents"."related_entity_type" = 'responsible_technician' then exists (select 1 from public.pgr p where p.id = "documents"."related_entity_id" and p.org_id = "documents"."org_id")
    when "documents"."related_entity_type" = 'ges' then exists (select 1 from public.ges g where g.id = "documents"."related_entity_id" and g.org_id = "documents"."org_id")
    when "documents"."related_entity_type" = 'risk' then exists (select 1 from public.risks r where r.id = "documents"."related_entity_id" and r.org_id = "documents"."org_id")
    when "documents"."related_entity_type" = 'machine_installation' then true
    else false end)) WITH CHECK ((case
    when "documents"."related_entity_type" is null then true
    when "documents"."related_entity_type" = 'pgr' then exists (select 1 from public.pgr p where p.id = "documents"."related_entity_id" and p.org_id = "documents"."org_id")
    when "documents"."related_entity_type" = 'responsible_technician' then exists (select 1 from public.pgr p where p.id = "documents"."related_entity_id" and p.org_id = "documents"."org_id")
    when "documents"."related_entity_type" = 'ges' then exists (select 1 from public.ges g where g.id = "documents"."related_entity_id" and g.org_id = "documents"."org_id")
    when "documents"."related_entity_type" = 'risk' then exists (select 1 from public.risks r where r.id = "documents"."related_entity_id" and r.org_id = "documents"."org_id")
    when "documents"."related_entity_type" = 'machine_installation' then true
    else false end));