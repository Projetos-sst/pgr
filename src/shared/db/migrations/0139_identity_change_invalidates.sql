-- NOB-162 (decisões do tech lead, 29/12/2026): identidade médica.
-- 1) Mudança MATERIAL do cadastro do profissional (número do registro, UF, categoria ou nome)
--    invalida as verificações vigentes dele, com trilha: evento 'invalidated' em
--    professional_identity_review_events (quem alterou, qual verificação, motivo). Restaurar o
--    valor anterior NÃO reativa: a conta pede nova verificação e o operador confere de novo.
-- 2) Mudança só de formatação não invalida: o predicado e o gatilho comparam pela chave
--    normalizada (pontuação, espaços, caixa e zeros à esquerda do número; espaços, pontuação e
--    caixa do nome; espaços e caixa da UF).
-- 3) O operador continua gravando só 'rejected' e 'revoked' (policy); 'invalidated' só pelo
--    gatilho. Nada é apagado ou reescrito: o histórico das verificações fica como foi gravado.
--
-- Chave do número do registro: a forma canônica da 0081 (medico_registration_canonical) sem os
-- zeros à esquerda; número não canônico (com letras) só ignora caixa e espaços das pontas.
CREATE OR REPLACE FUNCTION public.identity_registration_key(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public, pg_temp
AS $fn$
  SELECT CASE
    WHEN p_value IS NULL THEN NULL
    WHEN public.medico_registration_canonical(p_value) IS NOT NULL
      THEN coalesce(nullif(ltrim(public.medico_registration_canonical(p_value), '0'), ''), '0')
    ELSE nullif(upper(btrim(p_value)), '')
  END
$fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.identity_registration_key(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.identity_registration_key(text) TO app_runtime, identity_verifier;--> statement-breakpoint
-- Chave do nome: sem espaços nem pontuação ASCII, em minúsculas. Acento e letra diferentes são
-- mudança material (conservador).
CREATE OR REPLACE FUNCTION public.identity_name_key(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = public, pg_temp
AS $fn$
  SELECT lower(regexp_replace(coalesce(p_value, ''), '[[:space:]!-/:-@\[-`{-~]+', '', 'g'))
$fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.identity_name_key(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.identity_name_key(text) TO app_runtime, identity_verifier;--> statement-breakpoint
ALTER TABLE "professional_identity_review_events" DROP CONSTRAINT "ck_identity_reviews_kind";--> statement-breakpoint
CREATE UNIQUE INDEX "uq_identity_reviews_invalidated" ON "professional_identity_review_events" USING btree ("verification_id") WHERE "professional_identity_review_events"."kind" = 'invalidated';--> statement-breakpoint
ALTER TABLE "professional_identity_review_events" ADD CONSTRAINT "ck_identity_reviews_kind" CHECK (("professional_identity_review_events"."kind" = 'rejected' and "professional_identity_review_events"."request_id" is not null and "professional_identity_review_events"."verification_id" is null) or ("professional_identity_review_events"."kind" in ('revoked', 'invalidated') and "professional_identity_review_events"."verification_id" is not null and "professional_identity_review_events"."request_id" is null));--> statement-breakpoint
ALTER POLICY "medico_user_links_invited_insert" ON "medico_user_links" TO app_runtime WITH CHECK ("medico_user_links"."linked_by" = current_setting('app.current_actor', true) and "medico_user_links"."revoked_at" is null and exists (select 1 from public.medico_link_invitations i
        where i.id = "medico_user_links"."invitation_id" and i.org_id = "medico_user_links"."org_id" and i.medico_id = "medico_user_links"."medico_id" and i.user_id = "medico_user_links"."user_id"
          and not exists (select 1 from public.medico_link_invitation_events c where c.org_id = i.org_id and c.invitation_id = i.id and c.kind in ('declined','cancelled')) and i.expires_at > now()
          and exists (select 1 from public.medico_link_invitation_events a where a.org_id = i.org_id and a.invitation_id = i.id and a.kind = 'accepted' and a.actor_user_id = i.user_id)
          and (i.invited_by <> i.user_id or exists (select 1 from public.medico_link_invitation_events p where p.org_id = i.org_id and p.invitation_id = i.id and p.kind = 'approved' and p.actor_user_id <> i.user_id)
            or exists (select 1 from public.professional_identity_verifications v
        join public.medicos vm on vm.id = v.medico_id and vm.org_id = v.org_id
        where v.org_id = i.org_id and v.medico_id = i.medico_id and v.user_id = i.user_id
          and public.identity_registration_key(v.crm) = public.identity_registration_key(vm.crm)
          and v.registration_uf = upper(btrim(vm.registration_uf)) and v.expires_at > now()
          and v.verified_at + interval '12 months' > now()
          and not exists (select 1 from public.professional_identity_review_events r
            where r.org_id = v.org_id and r.verification_id = v.id and r.kind in ('revoked', 'invalidated'))))));--> statement-breakpoint
ALTER POLICY "identity_reviews_verifier_insert" ON "professional_identity_review_events" TO identity_verifier WITH CHECK ("professional_identity_review_events"."kind" in ('rejected', 'revoked') and "professional_identity_review_events"."actor_user_id" = current_setting('app.current_actor', true) and exists (select 1 from public.identity_verifiers iv where iv.user_id = current_setting('app.current_actor', true) and iv.revoked_at is null)
        and not exists (select 1 from public.org_memberships om where om.org_id = "professional_identity_review_events"."org_id" and om.user_id = current_setting('app.current_actor', true)));
--> statement-breakpoint
-- Predicado central do acesso clínico (redefinição da 0083): chave normalizada do registro e
-- verificação nem revogada nem invalidada. CREATE OR REPLACE preserva os GRANTs.
CREATE OR REPLACE FUNCTION public.actor_clinical_medico_ids(p_org text)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  SELECT l.medico_id
    FROM public.medico_user_links l
    JOIN public.medicos m ON m.id = l.medico_id AND m.org_id = l.org_id
     AND m.status = 'active' AND m.profession = 'physician'
    JOIN public.org_memberships om ON om.org_id = l.org_id AND om.user_id = l.user_id
   WHERE l.org_id = p_org
     AND l.user_id = current_setting('app.current_actor', true)
     AND l.revoked_at IS NULL
     AND (l.invitation_id IS NOT NULL OR EXISTS (
           SELECT 1 FROM public.medico_link_reconfirmations rc
            WHERE rc.org_id = l.org_id AND rc.link_id = l.id AND rc.user_id = l.user_id))
     AND EXISTS (
           SELECT 1 FROM public.professional_identity_verifications v
            WHERE v.org_id = l.org_id AND v.medico_id = l.medico_id AND v.user_id = l.user_id
              AND public.identity_registration_key(v.crm) = public.identity_registration_key(m.crm)
              AND v.registration_uf = upper(btrim(m.registration_uf)) AND v.expires_at > now()
              AND v.verified_at + interval '12 months' > now()
              AND NOT EXISTS (
                SELECT 1 FROM public.professional_identity_review_events r
                 WHERE r.org_id = v.org_id AND r.verification_id = v.id
                   AND r.kind IN ('revoked', 'invalidated')))
$fn$;--> statement-breakpoint
-- Gatilho: SECURITY DEFINER é indispensável, porque o app_runtime não grava eventos de decisão
-- (REVOKE INSERT da 0071) e precisa invalidar quando o owner altera o cadastro. A função não recebe
-- argumento do chamador, só lê as verificações do próprio profissional (mesmo escritório) e grava o
-- evento com a conta da sessão (ou o papel do banco, em manutenção por SQL). EXECUTE revogado de
-- PUBLIC.
CREATE OR REPLACE FUNCTION public.medicos_identity_change_invalidates()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_actor text := coalesce(nullif(current_setting('app.current_actor', true), ''), 'system:' || session_user);
  v_profession boolean := OLD.profession IS DISTINCT FROM NEW.profession;
  v_name boolean := public.identity_name_key(OLD.name) IS DISTINCT FROM public.identity_name_key(NEW.name);
  v_new_key text := public.identity_registration_key(NEW.crm);
  v_new_uf text := nullif(upper(btrim(NEW.registration_uf)), '');
BEGIN
  -- Número e UF: comparados com o que a verificação conferiu (só formatação não conta; completar
  -- a UF com a mesma UF conferida não é mudança). Categoria e nome: qualquer mudança material.
  INSERT INTO public.professional_identity_review_events (org_id, kind, verification_id, reason, actor_user_id)
  SELECT v.org_id, 'invalidated', v.id,
         'Verificação invalidada: alteração material do registro profissional no cadastro ('
           || array_to_string(array_remove(ARRAY[
                CASE WHEN public.identity_registration_key(v.crm) IS DISTINCT FROM v_new_key THEN 'número do registro' END,
                CASE WHEN v.registration_uf IS DISTINCT FROM v_new_uf THEN 'UF do conselho' END,
                CASE WHEN v_profession THEN 'categoria profissional' END,
                CASE WHEN v_name THEN 'nome' END], NULL), ', ')
           || '). Restaurar o cadastro não a reativa; é preciso nova verificação.',
         v_actor
    FROM public.professional_identity_verifications v
   WHERE v.org_id = NEW.org_id AND v.medico_id = NEW.id
     AND (public.identity_registration_key(v.crm) IS DISTINCT FROM v_new_key
          OR v.registration_uf IS DISTINCT FROM v_new_uf
          OR v_profession OR v_name)
     AND NOT EXISTS (
       SELECT 1 FROM public.professional_identity_review_events r
        WHERE r.org_id = v.org_id AND r.verification_id = v.id
          AND r.kind IN ('revoked', 'invalidated'));
  RETURN NEW;
END
$fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.medicos_identity_change_invalidates() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS medicos_identity_change_invalidates ON public.medicos;--> statement-breakpoint
CREATE TRIGGER medicos_identity_change_invalidates
  AFTER UPDATE OF crm, registration_uf, profession, name ON public.medicos
  FOR EACH ROW EXECUTE FUNCTION public.medicos_identity_change_invalidates();--> statement-breakpoint
-- Legado: verificação ainda não revogada cujo registro conferido já não corresponde ao cadastro
-- (mudou antes desta migration e não voltou) fica invalidada, para que uma restauração futura não
-- a reative. Só inclusão de evento; a verificação não é alterada. Nome não entra aqui: a
-- verificação não guardou o nome conferido.
INSERT INTO public.professional_identity_review_events (org_id, kind, verification_id, reason, actor_user_id)
SELECT v.org_id, 'invalidated', v.id,
       'Verificação invalidada na migration 0139: o registro conferido (número, UF ou categoria) já não corresponde ao cadastro do profissional.',
       'system:migration-0139'
  FROM public.professional_identity_verifications v
  JOIN public.medicos m ON m.id = v.medico_id AND m.org_id = v.org_id
 WHERE (public.identity_registration_key(v.crm) IS DISTINCT FROM public.identity_registration_key(m.crm)
        OR v.registration_uf IS DISTINCT FROM upper(btrim(m.registration_uf))
        OR m.profession <> 'physician')
   AND NOT EXISTS (
     SELECT 1 FROM public.professional_identity_review_events r
      WHERE r.org_id = v.org_id AND r.verification_id = v.id
        AND r.kind IN ('revoked', 'invalidated'));
