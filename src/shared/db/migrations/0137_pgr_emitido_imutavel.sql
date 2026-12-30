CREATE TABLE "pgr_frozen_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"pgr_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"lock_key" text NOT NULL,
	"reason" text NOT NULL,
	"signature_request_id" uuid,
	"snapshot_json" text NOT NULL,
	"snapshot_sha256" text NOT NULL,
	"frozen_by" text,
	"frozen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_pgr_frozen_versions_number" UNIQUE("org_id","pgr_id","version_number"),
	CONSTRAINT "uq_pgr_frozen_versions_lock_key" UNIQUE("org_id","pgr_id","lock_key"),
	CONSTRAINT "pgr_frozen_versions_reason" CHECK ("pgr_frozen_versions"."reason" in ('signed', 'published', 'backfill')),
	CONSTRAINT "pgr_frozen_versions_version_positive" CHECK ("pgr_frozen_versions"."version_number" > 0),
	CONSTRAINT "pgr_frozen_versions_sha256" CHECK ("pgr_frozen_versions"."snapshot_sha256" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
ALTER TABLE "pgr_frozen_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "pgr_frozen_versions" ADD CONSTRAINT "pgr_frozen_versions_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pgr_frozen_versions" ADD CONSTRAINT "pgr_frozen_versions_pgr_id_pgr_id_fk" FOREIGN KEY ("pgr_id") REFERENCES "public"."pgr"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_pgr_frozen_versions_org_pgr" ON "pgr_frozen_versions" USING btree ("org_id","pgr_id");--> statement-breakpoint
CREATE POLICY "pgr_frozen_versions_module_access" ON "pgr_frozen_versions" AS RESTRICTIVE FOR ALL TO "app_runtime" USING (exists (select 1 from public.pgr parent where parent.id = "pgr_frozen_versions"."pgr_id" and parent.org_id = "pgr_frozen_versions"."org_id")) WITH CHECK (exists (select 1 from public.pgr parent where parent.id = "pgr_frozen_versions"."pgr_id" and parent.org_id = "pgr_frozen_versions"."org_id"));--> statement-breakpoint
CREATE POLICY "pgr_frozen_versions_isolation" ON "pgr_frozen_versions" AS PERMISSIVE FOR ALL TO "app_runtime" USING (org_id = current_setting('app.current_org', true)) WITH CHECK (org_id = current_setting('app.current_org', true));--> statement-breakpoint
-- NOB-130 (0137): versões congeladas do PGR são append-only para o app. Sem UPDATE nem DELETE: a
-- versão assinada não é reescrita; reabrir o PGR gera a próxima versão na próxima trava.
GRANT SELECT, INSERT ON public.pgr_frozen_versions TO app_runtime;--> statement-breakpoint
-- NOB-130 (0137): trava de conteúdo do PGR assinado ou publicado, no banco. Trava = published_at
-- preenchido ou a solicitação de assinatura mais recente do PGR em 'signed' (mesma regra de
-- isPgrEditLocked). A função trava as linhas do PGR com FOR SHARE antes de ler o estado: a
-- assinatura e a publicação pegam FOR UPDATE na mesma linha, então escrita e trava se serializam
-- (sem janela de corrida). SECURITY DEFINER é indispensável: sob a RLS de escopo do ator, um PGR
-- de outra unidade ficaria invisível e a trava não o enxergaria. Só responde para o escritório da
-- sessão, devolve só um booleano; EXECUTE revogado de PUBLIC.
CREATE OR REPLACE FUNCTION public.pgr_content_locked(p_org_id text, p_pgr_ids uuid[])
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
  IF p_org_id IS NULL
     OR p_org_id IS DISTINCT FROM nullif(current_setting('app.current_org', true), '')
     OR coalesce(cardinality(p_pgr_ids), 0) = 0 THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM public.pgr p
    WHERE p.org_id = p_org_id AND p.id = ANY (p_pgr_ids)
    ORDER BY p.id
    FOR SHARE;
  RETURN EXISTS (
    SELECT 1 FROM public.pgr p
     WHERE p.org_id = p_org_id
       AND p.id = ANY (p_pgr_ids)
       AND (
         p.published_at IS NOT NULL
         OR (
           SELECT sr.status::text FROM public.signature_requests sr
            WHERE sr.org_id = p.org_id AND sr.target_type = 'pgr' AND sr.target_id = p.id
            ORDER BY sr.created_at DESC
            LIMIT 1
         ) = 'signed'
       )
  );
END $fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pgr_content_locked(text, uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pgr_content_locked(text, uuid[]) TO app_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ges_pgr_content_locked(p_org_id text, p_ges_ids uuid[])
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_pgrs uuid[];
BEGIN
  SELECT coalesce(array_agg(DISTINCT pg.pgr_id), '{}') INTO v_pgrs
    FROM public.pgr_ges pg
   WHERE pg.org_id = p_org_id AND pg.ges_id = ANY (p_ges_ids);
  RETURN public.pgr_content_locked(p_org_id, v_pgrs);
END $fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ges_pgr_content_locked(text, uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ges_pgr_content_locked(text, uuid[]) TO app_runtime;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.risk_pgr_content_locked(p_org_id text, p_risk_ids uuid[])
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_ges uuid[];
BEGIN
  SELECT coalesce(array_agg(DISTINCT r.ges_id), '{}') INTO v_ges
    FROM public.risks r
   WHERE r.org_id = p_org_id AND r.id = ANY (p_risk_ids);
  RETURN public.ges_pgr_content_locked(p_org_id, v_ges);
END $fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.risk_pgr_content_locked(text, uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.risk_pgr_content_locked(text, uuid[]) TO app_runtime;--> statement-breakpoint
-- Fatos do PGR inteiro, fora da RLS do ator: os GES vivos vinculados e quantas linhas de expostos
-- congelados ele tem. O servidor compara com o que o ator enxerga e recusa congelar (ou descongelar)
-- um PGR que o escopo do ator cobre só em parte: o documento emitido sairia incompleto.
CREATE OR REPLACE FUNCTION public.pgr_scope_facts(
  p_org_id text,
  p_pgr_id uuid,
  OUT ges_ids uuid[],
  OUT exposed_snapshots integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  SELECT
    coalesce((
      SELECT array_agg(pg.ges_id ORDER BY pg.ges_id)
        FROM public.pgr_ges pg
        JOIN public.ges g ON g.id = pg.ges_id AND g.org_id = pg.org_id
       WHERE pg.org_id = p_org_id AND pg.pgr_id = p_pgr_id AND g.deleted_at IS NULL
    ), '{}'::uuid[]),
    (
      SELECT count(*)::integer
        FROM public.pgr_ges_exposed_snapshots s
       WHERE s.org_id = p_org_id AND s.pgr_id = p_pgr_id
    )
   WHERE p_org_id = current_setting('app.current_org', true)
$fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pgr_scope_facts(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pgr_scope_facts(text, uuid) TO app_runtime;--> statement-breakpoint
-- NOB-130 (0137): gatilho de trava do conteúdo do PGR emitido. Vale para escritas do app_runtime (o
-- papel da aplicação); migrations e manutenção do dono seguem como hoje. SECURITY INVOKER de
-- propósito, para current_user ser o papel que escreve. Fora do escopo: cascatas de FK
-- (pg_trigger_depth > 1), a exclusão lógica de risco (deleted_at/deleted_by, regra própria das
-- funções soft_delete) e a publicação (published_at). Erro 23514 com a constraint
-- pgr_issued_content_lock, que o servidor traduz em VALIDATION com a mensagem abaixo.
CREATE OR REPLACE FUNCTION public.pgr_issued_content_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_old jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  v_new jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  v_ignored text[];
  v_org text;
  v_key text;
  v_ids uuid[];
  v_locked boolean;
BEGIN
  IF current_user <> 'app_runtime' OR pg_trigger_depth() > 1 THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  v_ignored := CASE TG_TABLE_NAME
    WHEN 'pgr' THEN ARRAY['published_at', 'updated_at']
    WHEN 'risks' THEN ARRAY['deleted_at', 'deleted_by', 'updated_at']
    ELSE ARRAY['updated_at']
  END;
  IF TG_OP = 'UPDATE' AND (v_old - v_ignored) = (v_new - v_ignored) THEN
    RETURN NEW;
  END IF;
  v_org := coalesce(v_new ->> 'org_id', v_old ->> 'org_id');
  v_key := CASE
    WHEN TG_TABLE_NAME = 'pgr' THEN 'id'
    WHEN TG_TABLE_NAME = 'risks' THEN 'ges_id'
    WHEN TG_TABLE_NAME IN ('risk_assessments', 'control_measures', 'ergonomic_evaluations') THEN 'risk_id'
    ELSE 'pgr_id'
  END;
  v_ids := array_remove(ARRAY[(v_old ->> v_key)::uuid, (v_new ->> v_key)::uuid], NULL);
  v_locked := CASE v_key
    WHEN 'ges_id' THEN public.ges_pgr_content_locked(v_org, v_ids)
    WHEN 'risk_id' THEN public.risk_pgr_content_locked(v_org, v_ids)
    ELSE public.pgr_content_locked(v_org, v_ids)
  END;
  IF v_locked THEN
    RAISE EXCEPTION USING
      ERRCODE = '23514',
      CONSTRAINT = 'pgr_issued_content_lock',
      MESSAGE = 'PGR assinado ou publicado não pode ser alterado: o documento emitido fica congelado. Para mudar riscos, avaliações ou medidas, crie uma nova versão do GES.';
  END IF;
  RETURN coalesce(NEW, OLD);
END $fn$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pgr_issued_content_guard() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pgr_issued_content_guard() TO app_runtime;--> statement-breakpoint
CREATE TRIGGER pgr_issued_content_guard BEFORE INSERT OR UPDATE OR DELETE ON public.risks
  FOR EACH ROW EXECUTE FUNCTION public.pgr_issued_content_guard();--> statement-breakpoint
CREATE TRIGGER pgr_issued_content_guard BEFORE INSERT OR UPDATE OR DELETE ON public.risk_assessments
  FOR EACH ROW EXECUTE FUNCTION public.pgr_issued_content_guard();--> statement-breakpoint
CREATE TRIGGER pgr_issued_content_guard BEFORE INSERT OR UPDATE OR DELETE ON public.control_measures
  FOR EACH ROW EXECUTE FUNCTION public.pgr_issued_content_guard();--> statement-breakpoint
CREATE TRIGGER pgr_issued_content_guard BEFORE INSERT OR UPDATE OR DELETE ON public.ergonomic_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.pgr_issued_content_guard();--> statement-breakpoint
CREATE TRIGGER pgr_issued_content_guard BEFORE INSERT OR UPDATE OR DELETE ON public.pgr_ges
  FOR EACH ROW EXECUTE FUNCTION public.pgr_issued_content_guard();--> statement-breakpoint
CREATE TRIGGER pgr_issued_content_guard BEFORE INSERT OR UPDATE OR DELETE ON public.pgr_ges_psychosocial_evaluations
  FOR EACH ROW EXECUTE FUNCTION public.pgr_issued_content_guard();--> statement-breakpoint
CREATE TRIGGER pgr_issued_content_guard BEFORE INSERT OR UPDATE OR DELETE ON public.pgr_docx_text_versions
  FOR EACH ROW EXECUTE FUNCTION public.pgr_issued_content_guard();--> statement-breakpoint
CREATE TRIGGER pgr_issued_content_guard BEFORE UPDATE OR DELETE ON public.pgr
  FOR EACH ROW EXECUTE FUNCTION public.pgr_issued_content_guard();
