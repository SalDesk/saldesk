-- Marca uma conta acabada de registar como conta de demonstracao.
-- Substituir o marcador do slug (ver a declaracao de v_slug) pelo slug do operador antes de correr.
-- Recusa operadores inexistentes e operadores com reservas (conta real).

DO $$
DECLARE
  v_slug       text := '__SLUG__';
  v_op         uuid;
  v_ilha       uuid;
  v_ilha_demo  uuid;
  v_reservas   integer;
BEGIN
  IF v_slug = '__' || 'SLUG__' THEN
    RAISE EXCEPTION 'O marcador do slug nao foi substituido pelo slug do operador';
  END IF;

  SELECT id, island_id INTO v_op, v_ilha FROM operators WHERE slug = v_slug;
  IF v_op IS NULL THEN
    RAISE EXCEPTION 'Operador com slug % nao encontrado', v_slug;
  END IF;

  SELECT count(*) INTO v_reservas FROM reservations WHERE operator_id = v_op;
  IF v_reservas > 0 THEN
    RAISE EXCEPTION 'O operador % tem % reservas: nao e uma conta nova, recusado', v_slug, v_reservas;
  END IF;

  -- A ilha do operador de actividades de demonstracao (Sal)
  SELECT island_id INTO v_ilha_demo FROM operators WHERE slug = 'sal-adventures-demo';

  UPDATE operators SET
    is_demo             = true,
    plan                = 'business',
    plan_status         = 'active',
    plan_paid_until     = now() + interval '10 years',
    trial_ends_at       = now() + interval '10 years',
    onboarding_complete = true,
    tour_completed_at   = now(),
    timezone            = 'Atlantic/Cape_Verde',
    island_id           = COALESCE(v_ilha, v_ilha_demo)
  WHERE id = v_op;

  RAISE NOTICE 'Operador % marcado como demonstracao (id %)', v_slug, v_op;
END
$$;
