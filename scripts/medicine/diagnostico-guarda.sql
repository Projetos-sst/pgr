-- NOB-110 (F2a, guarda do prontuário): diagnóstico SÓ DE LEITURA, para rodar antes e depois da 0108
-- com a conexão do dono (o Carlos roda; nunca pelo app). Devolve só contagens por org_id: sem nome,
-- CPF, conteúdo clínico nem identificador de trabalhador. Não altera nada (a transação é só leitura).
--
-- Uso: psql "$DATABASE_URL_UNPOOLED" -v ON_ERROR_STOP=1 -f scripts/medicine/diagnostico-guarda.sql
BEGIN TRANSACTION READ ONLY;

-- 1. Exames com complementar e sem ASO nem nota clínica: antes da 0108, apagáveis com os
--    complementares (pelo app, pela empresa ou pelo funcionário).
SELECT '1_exames_com_complementar_sem_aso_nem_nota' AS item, h.org_id, count(*) AS total
  FROM public.health_exams h
 WHERE EXISTS (SELECT 1 FROM public.health_exam_procedures p
                WHERE p.org_id = h.org_id AND p.health_exam_id = h.id)
   AND NOT EXISTS (SELECT 1 FROM public.aso_signed_documents s
                    WHERE s.org_id = h.org_id AND s.health_exam_id = h.id)
   AND NOT EXISTS (SELECT 1 FROM public.aso_documents d
                    WHERE d.org_id = h.org_id AND d.health_exam_id = h.id)
   AND NOT EXISTS (SELECT 1 FROM public.health_exam_clinical_notes n
                    WHERE n.org_id = h.org_id AND n.health_exam_id = h.id)
 GROUP BY h.org_id ORDER BY h.org_id;

-- 2. Funcionários desligados sem data de desligamento (marco da guarda desconhecido).
SELECT '2_desligados_sem_data' AS item, e.org_id, count(*) AS total
  FROM public.employees e
 WHERE e.status = 'dismissed' AND e.dismissal_date IS NULL
 GROUP BY e.org_id ORDER BY e.org_id;

-- 3. Funcionários com aptidão para radiação ionizante sem data de nascimento (Anexo V 5.4: 75 anos).
SELECT '3_radiacao_sem_nascimento' AS item, e.org_id, count(DISTINCT e.id) AS total
  FROM public.employees e
  JOIN public.health_exams h ON h.org_id = e.org_id AND h.employee_id = e.id
  JOIN public.health_exam_specific_aptitudes a
    ON a.org_id = h.org_id AND a.health_exam_id = h.id AND a.activity_code = 'ionizing_radiation'
 WHERE e.birth_date IS NULL
 GROUP BY e.org_id ORDER BY e.org_id;

-- 4. Versões aprovadas de política de guarda com registros de saúde abaixo do piso (240 meses a partir
--    do desligamento, NR-7 7.6.1.1). Ficam como estão; a leitura usa o piso (D2.11).
SELECT '4_politica_aprovada_abaixo_do_piso' AS item, v.org_id, count(*) AS total
  FROM public.retention_policy_versions v
  CROSS JOIN LATERAL jsonb_array_elements(v.terms -> 'categories') c
 WHERE v.status = 'approved' AND c ->> 'category' = 'health_records'
   AND ((c ->> 'retentionMonths')::int < 240 OR c ->> 'startingPoint' <> 'employee_termination')
 GROUP BY v.org_id ORDER BY v.org_id;

-- 5. Exames sem empresa de origem (anteriores ao controle da MED-07).
SELECT '5_exames_sem_empresa_de_origem' AS item, h.org_id, count(*) AS total
  FROM public.health_exams h
 WHERE h.company_id IS NULL
 GROUP BY h.org_id ORDER BY h.org_id;

-- 6. Empresas com ASO assinado e sem nota clínica (expostas ao R-F2-01 antes da 0108).
SELECT '6_empresas_com_aso_sem_nota' AS item, s.org_id, count(DISTINCT s.company_id) AS total
  FROM public.aso_signed_documents s
 WHERE NOT EXISTS (SELECT 1 FROM public.health_exam_clinical_notes n
                     JOIN public.health_exams h ON h.id = n.health_exam_id AND h.org_id = n.org_id
                    WHERE h.org_id = s.org_id AND h.company_id = s.company_id)
 GROUP BY s.org_id ORDER BY s.org_id;

-- 7. ASO do fluxo A (examinador) sem nota clínica no exame (frente 3).
SELECT '7_aso_fluxo_a_sem_nota_clinica' AS item, s.org_id, count(*) AS total
  FROM public.aso_signed_documents s
 WHERE s.origin = 'examiner'
   AND NOT EXISTS (SELECT 1 FROM public.health_exam_clinical_notes n
                    WHERE n.org_id = s.org_id AND n.health_exam_id = s.health_exam_id)
 GROUP BY s.org_id ORDER BY s.org_id;

ROLLBACK;
