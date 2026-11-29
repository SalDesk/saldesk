-- Marca uma conta acabada de registar como conta de demonstracao.
-- Substituir o marcador do slug (ver a declaracao de v_slug) pelo slug do operador antes de correr.
-- Recusa operadores inexistentes, contas com reservas, quartos ou clientes, e contas criadas ha mais de 3 dias.
-- Antes de alterar, mostra os valores anteriores (RAISE NOTICE) para se poder desfazer.

DO $$
DECLARE
  v_slug       text := '__SLUG__';
  v_op         uuid;
  v_ilha       uuid;
  v_ilha_demo  uuid;
  v_reservas   integer;
  v_quartos    integer;
  v_clientes   integer;
  v_criado     timestamptz;
  v_antigo     boolean;
  v_ant        operators%ROWTYPE;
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

  SELECT count(*) INTO v_quartos FROM units WHERE operator_id = v_op;
  IF v_quartos > 0 THEN
    RAISE EXCEPTION 'O operador % tem % quartos/unidades: nao e uma conta nova, recusado', v_slug, v_quartos;
  END IF;

  SELECT count(*) INTO v_clientes FROM customers WHERE operator_id = v_op;
  IF v_clientes > 0 THEN
    RAISE EXCEPTION 'O operador % tem % clientes: nao e uma conta nova, recusado', v_slug, v_clientes;
  END IF;

  SELECT created_at, created_at < now() - interval '3 days' INTO v_criado, v_antigo FROM operators WHERE id = v_op;
  IF v_criado IS NULL OR v_antigo THEN
    RAISE EXCEPTION 'O operador % foi criado em % (ha mais de 3 dias): a conta tem de ser recem-registada, recusado', v_slug, v_criado;
  END IF;

  -- A ilha do operador de actividades de demonstracao (Sal)
  SELECT island_id INTO v_ilha_demo FROM operators WHERE slug = 'sal-adventures-demo';

  SELECT * INTO v_ant FROM operators WHERE id = v_op;
  RAISE NOTICE 'valores anteriores de %: is_demo=%, plan=%, plan_status=%, plan_paid_until=%, trial_ends_at=%, island_id=%, timezone=%',
    v_slug, v_ant.is_demo, v_ant.plan, v_ant.plan_status, v_ant.plan_paid_until, v_ant.trial_ends_at, v_ant.island_id, v_ant.timezone;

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
