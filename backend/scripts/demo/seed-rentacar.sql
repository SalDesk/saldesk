-- Dados ficticios para a conta de demonstracao do rent-a-car.
-- Substituir o marcador do slug (ver a declaracao de v_slug) pelo slug do operador antes de correr (depois de marcar-demo.sql).
-- Idempotente: apaga os dados desse operador e volta a criar tudo.
--
-- CONSTRUCAO DOS NUMEROS FIXOS (sem sorteios; tudo por indices e restos de divisao)
-- Viaturas 1 a 7 estao activas, a 8 esta inactiva e nunca recebe alugueres.
-- Cada aluguer e (viatura, inicio, dias) com inicio em dias relativos a hoje (0 = hoje);
-- check_in = hoje + inicio e check_out = hoje + inicio + dias, e o preco e dias x preco diario.
-- Regra inclusiva: um aluguer ocupa o dia de check_in ate ao dia de check_out, inclusive.
-- Por isso dois alugueres da mesma viatura nunca partilham um dia (o verificador de
-- sobreposicao abaixo usa  a.inicio <= b.inicio + b.dias  E  a.inicio + a.dias >= b.inicio).
-- Os de historico vivem em blocos de 30 dias que nao se tocam nem tocam a janela.
--
-- 1. Alugueres fixos ("nucleo"), que garantem os numeros marcados:
--    - Levantamentos de hoje: viatura 3 (pending, pagamento pending, 09:00) e viatura 4 (confirmed, paid, 15:30).
--    - Devolucoes de hoje: viaturas 1 (11:00) e 2 (18:00), checked_in, check_out = hoje.
--    - Devolucao em atraso: viatura 5, checked_in, check_out = hoje - 1 (conta como na rua hoje, so hoje).
--    - Na rua hoje = viaturas 1, 2, 3, 4 e 5 = 5 de 7 activas. As viaturas 6 e 7 ficam livres.
--    - Por receber: exactamente 2 alugueres com check_in <= hoje, estado confirmed, checked_in ou
--      checked_out e pagamento partial: viatura 5 (em atraso) e viatura 6 (checked_out, ha dias).
--      Todos os outros com check_in <= hoje estao paid (o levantamento pending de hoje tem estado
--      pending e fica de fora, como no hotel).
--    - Um aluguer Executivo com motorista (viatura 7, daqui a 3 dias): driver_included = true e
--      chauffeur_price = 40 por dia; o total soma o motorista.
-- 2. Alugueres de enchimento (janela de -10 a +14 dias): so entram se NAO cobrirem o dia de hoje
--    (nem comecarem nem acabarem hoje) e se nao se sobrepuserem a nenhum outro da mesma viatura.
--    Assim nao mexem em: na rua hoje, levantamentos e devolucoes de hoje, atraso, nem por receber.
--    Os do passado (acabam antes de hoje) sao checked_out e paid; os futuros sao pending ou confirmed.
--    Verificado por simulacao: cada dia da janela tem entre 4 e 6 viaturas na rua (57 % a 86 %),
--    para qualquer dia da semana de hoje (a regra nao depende do dia da semana).
-- 3. Historico: 12 blocos de 30 dias antes da janela, 4 a 8 alugueres checked_out por bloco.
-- 4. Avaliacoes: 6, em alugueres checked_out distintos, escolhidos de seis em seis.

DO $$
DECLARE
  v_slug     text := '__SLUG__';
  v_op       uuid;
  v_hoje     date := (now() AT TIME ZONE 'Atlantic/Cape_Verde')::date;
  v_demo     boolean;
  v_tipo     text;
  v_s        integer;
  v_r        integer;
  v_n        integer;
  v_estado   text;
  v_pag      text;
  v_nomes    text[] := ARRAY[
    'Joao Silva|PT','Marta Ferreira|PT','Pedro Costa|PT','Ines Carvalho|PT',
    'Lukas Weber|DE','Anna Schneider|DE','Jonas Fischer|DE','Laura Becker|DE',
    'Oliver Harris|GB','Emily Clarke|GB','James Walker|GB','Sophie Turner|GB',
    'Louis Martin|FR','Camille Dubois|FR','Hugo Laurent|FR','Chloe Moreau|FR',
    'Marco Rossi|IT','Giulia Bianchi|IT','Luca Romano|IT','Sara Conti|IT',
    'Daan Jansen|NL','Sanne Bakker|NL','Lars Visser|NL','Eva Smit|NL',
    'Carlos Tavares|CV','Neusa Lopes|CV','Edson Andrade|CV','Ludmila Fortes|CV',
    'Michael Brooks|US','Jessica Howard|US','Daniel Foster|US','Ashley Morgan|US',
    'Thomas Peeters|BE','Elise Janssens|BE','Noah Maes|BE','Lotte Claes|BE',
    'Javier Garcia|ES','Lucia Navarro|ES','Pablo Ortega|ES','Carmen Vidal|ES'
  ];
  v_coment_pt text[] := ARRAY[
    'Carro limpo e em optimo estado. Levantamento muito rapido.',
    'Excelente para explorar a ilha do Sal, sem surpresas.',
    'Atendimento simpatico e preco justo. Voltaremos.',
    'Tudo correu bem, a devolucao foi simples e sem filas.',
    'Boa relacao qualidade preco e carro confortavel.',
    'Optimo para a estrada ate Santa Maria, recomendo.'
  ];
  v_coment_en text[] := ARRAY[
    'Clean car in great shape. Pick-up was very quick.',
    'Perfect for exploring Sal island, no surprises.',
    'Friendly service and a fair price. We will be back.',
    'Everything went well and the return was easy.',
    'Good value for money and a comfortable car.',
    'Great for the road to Santa Maria, recommended.'
  ];
  v_n_unid   integer;
  v_n_res    integer;
  v_n_cli    integer;
  v_n_aval   integer;
BEGIN
  -- Guarda: so corre numa conta de rent-a-car marcada como demonstracao
  IF v_slug = '__' || 'SLUG__' THEN
    RAISE EXCEPTION 'O marcador do slug nao foi substituido pelo slug do operador';
  END IF;

  SELECT id, is_demo, operator_type INTO v_op, v_demo, v_tipo
  FROM operators WHERE slug = v_slug;

  IF v_op IS NULL THEN
    RAISE EXCEPTION 'Operador com slug % nao encontrado', v_slug;
  END IF;
  IF v_demo IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'O operador % nao esta marcado como demonstracao (is_demo)', v_slug;
  END IF;
  IF v_tipo IS DISTINCT FROM 'rentacar' THEN
    RAISE EXCEPTION 'O operador % nao e um rent-a-car (operator_type = %)', v_slug, v_tipo;
  END IF;

  -- Limpeza dos dados deste operador, por ordem de dependencia
  DELETE FROM reviews      WHERE operator_id = v_op;
  DELETE FROM orders       WHERE operator_id = v_op;
  DELETE FROM reservations WHERE operator_id = v_op;
  DELETE FROM customers    WHERE operator_id = v_op;
  DELETE FROM units        WHERE operator_id = v_op;

  -- Tabelas temporarias de trabalho
  DROP TABLE IF EXISTS _demo_veiculos;
  DROP TABLE IF EXISTS _demo_alugueres;
  DROP TABLE IF EXISTS _demo_clientes;
  CREATE TEMP TABLE _demo_veiculos (
    idx integer, marca text, modelo text, ano integer, matricula text, cor text,
    tipo text, lugares integer, caixa text, combustivel text, preco numeric,
    ativo boolean, seguro integer, iuc integer, inspecao integer,
    km integer, km_revisao integer
  ) ON COMMIT DROP;
  CREATE TEMP TABLE _demo_alugueres (
    veiculo integer, inicio integer, dias integer, estado text, pagamento text,
    hora time, motorista boolean
  ) ON COMMIT DROP;
  CREATE TEMP TABLE _demo_clientes (
    idx integer, nome text, pais text, lingua text, email text
  ) ON COMMIT DROP;

  -- Viaturas: 8, das quais 7 activas e 1 inactiva
  -- seguro, iuc e inspecao sao dias a somar a hoje; so o seguro da viatura 2 caduca em menos de 30 dias
  INSERT INTO _demo_veiculos VALUES
    (1, 'Toyota',        'Yaris',    2021, 'ST-12-AB', 'Branco',   'Economico', 5, 'manual',    'gasolina', 30, true,  210, 150, 180, 48200, 52000),
    (2, 'Suzuki',        'Swift',    2022, 'ST-34-CD', 'Vermelho', 'Compacto',  5, 'manual',    'gasolina', 38, true,  18,  140, 160, 31500, 35000),
    (3, 'Hyundai',       'i20',      2022, 'ST-56-EF', 'Cinzento', 'Compacto',  5, 'manual',    'gasolina', 40, true,  120, 200, 90,  27800, 32000),
    (4, 'Dacia',         'Duster',   2021, 'ST-78-GH', 'Verde',    'SUV',       5, 'manual',    'diesel',   60, true,  95,  110, 240, 61400, 65000),
    (5, 'Toyota',        'RAV4',     2023, 'ST-90-IJ', 'Preto',    'SUV',       5, 'automatico','gasolina', 75, true,  300, 260, 330, 19600, 25000),
    (6, 'Toyota',        'Hilux',    2022, 'ST-21-KL', 'Branco',   'Pickup',    5, 'manual',    'diesel',   85, true,  75,  170, 130, 54300, 60000),
    (7, 'Mercedes-Benz', 'Classe E', 2023, 'ST-43-MN', 'Preto',    'Executivo', 5, 'automatico','diesel',   90, true,  260, 280, 310, 14900, 20000),
    (8, 'Kia',           'Picanto',  2019, 'ST-65-OP', 'Azul',     'Economico', 4, 'manual',    'gasolina', 30, false, 140, 100, 70,  88700, 93000);

  INSERT INTO units (operator_id, name, description, unit_type, base_price, price_unit, capacity, status, conect_status)
  SELECT v_op,
         ve.marca || ' ' || ve.modelo,
         json_build_object(
           'brand', ve.marca, 'model', ve.modelo, 'year', ve.ano, 'plate', ve.matricula,
           'color', ve.cor, 'seats', ve.lugares,
           'transmission', ve.caixa, 'fuel', ve.combustivel,
           'chauffeur_daily_rate', CASE WHEN ve.tipo = 'Executivo' THEN 40 END,
           'amenities', '[]'::json, 'included_items', '[]'::json,
           'seguro_expiry', (v_hoje + ve.seguro)::text,
           'iuc_expiry', (v_hoje + ve.iuc)::text,
           'inspecao_expiry', (v_hoje + ve.inspecao)::text,
           'current_km', ve.km, 'next_revision_km', ve.km_revisao,
           'maintenance_history', '[]'::json
         )::text,
         ve.tipo, ve.preco, 'day', ve.lugares,
         CASE WHEN ve.ativo THEN 'active' ELSE 'inactive' END,
         'draft'
  FROM _demo_veiculos ve
  ORDER BY ve.idx;

  -- Clientes ficticios (emails sempre em example.com)
  INSERT INTO _demo_clientes (idx, nome, pais, lingua, email)
  SELECT t.i::integer,
         split_part(t.e, '|', 1),
         split_part(t.e, '|', 2),
         CASE WHEN split_part(t.e, '|', 2) IN ('PT', 'CV') THEN 'pt' ELSE 'en' END,
         lower(split_part(split_part(t.e, '|', 1), ' ', 1)) || '.' ||
         lower(split_part(split_part(t.e, '|', 1), ' ', 2)) || '@example.com'
  FROM unnest(v_nomes) WITH ORDINALITY AS t(e, i);

  INSERT INTO customers (operator_id, name, email, country_code, language)
  SELECT v_op, cl.nome, cl.email, cl.pais, cl.lingua
  FROM _demo_clientes cl
  ORDER BY cl.idx;

  -- Alugueres fixos (nucleo): ver o comentario no topo
  INSERT INTO _demo_alugueres (veiculo, inicio, dias, estado, pagamento, hora, motorista) VALUES
    (1, -3, 3, 'checked_in',  'paid',    '11:00', false),
    (2, -5, 5, 'checked_in',  'paid',    '18:00', false),
    (3,  0, 3, 'pending',     'pending', '09:00', false),
    (4,  0, 4, 'confirmed',   'paid',    '15:30', false),
    (5, -4, 3, 'checked_in',  'partial', '10:00', false),
    (6, -8, 3, 'checked_out', 'partial', '10:30', false),
    (7,  3, 3, 'confirmed',   'pending', '10:00', true);

  -- Alugueres de enchimento na janela, sem sobreposicao (regra inclusiva) e fora de hoje
  FOR v_s IN -10..14 LOOP
    FOR v_r IN 1..7 LOOP
      v_n := 2 + ((v_r + v_s + 10) % 3);
      -- Nao cobrir hoje, nem comecar ou acabar hoje
      CONTINUE WHEN v_s <= 0 AND v_s + v_n >= 0;
      CONTINUE WHEN ((v_r * 2 + v_s + 100) % 10) >= 5;
      CONTINUE WHEN EXISTS (
        SELECT 1 FROM _demo_alugueres x
        WHERE x.veiculo = v_r AND x.inicio <= v_s + v_n AND x.inicio + x.dias >= v_s
      );
      IF v_s + v_n < 0 THEN
        v_estado := 'checked_out';
        v_pag := 'paid';
      ELSIF (v_r + v_s + 10) % 7 = 0 THEN
        v_estado := 'pending';
        v_pag := 'pending';
      ELSE
        v_estado := 'confirmed';
        v_pag := CASE (v_r + v_s + 10) % 3 WHEN 0 THEN 'paid' WHEN 1 THEN 'partial' ELSE 'pending' END;
      END IF;
      INSERT INTO _demo_alugueres (veiculo, inicio, dias, estado, pagamento, hora, motorista)
      VALUES (v_r, v_s, v_n, v_estado, v_pag, NULL, false);
    END LOOP;
  END LOOP;

  -- Historico: 12 blocos de 30 dias, 4 a 8 alugueres checked_out por bloco
  -- A mesma viatura so repete com k e k + 7 (21 dias depois), e os blocos nao se tocam
  INSERT INTO _demo_alugueres (veiculo, inicio, dias, estado, pagamento, hora, motorista)
  SELECT 1 + ((b * 5 + k * 3) % 7),
         -11 - 30 * b + 1 + k * 3,
         2 + ((b + k) % 4),
         'checked_out',
         'paid',
         NULL,
         false
  FROM generate_series(1, 12) AS b, generate_series(0, 7) AS k
  WHERE k < 4 + ((b * 3) % 5);

  -- Reservas: cliente, origem, metodo, hospedes e hora por indice do aluguer
  WITH q AS (
    SELECT al.veiculo, al.inicio, al.dias, al.estado, al.pagamento, al.hora, al.motorista,
           row_number() OVER (ORDER BY al.inicio, al.veiculo) AS seq
    FROM _demo_alugueres al
  ),
  d AS (
    SELECT q.*, ve.marca, ve.modelo,
           v_hoje + q.inicio AS ci,
           v_hoje + q.inicio + q.dias AS co,
           q.dias * ve.preco + CASE WHEN q.motorista THEN q.dias * 40 ELSE 0 END AS total,
           CASE WHEN q.motorista THEN q.dias * 40 ELSE 0 END AS motorista_preco,
           q.seq % 20 AS m20
    FROM q JOIN _demo_veiculos ve ON ve.idx = q.veiculo
  )
  INSERT INTO reservations (
    operator_id, unit_id, customer_id, customer_name, customer_email, customer_country,
    check_in, check_out, guests, total_price, status, source,
    payment_status, payment_method, amount_paid, start_time,
    driver_included, chauffeur_price, created_at
  )
  SELECT v_op, u.id, c.id, c.name, c.email, c.country_code,
         d.ci, d.co,
         (1 + (d.seq % 4))::integer,
         d.total,
         d.estado,
         CASE WHEN d.m20 < 8 THEN 'direct'
              WHEN d.m20 < 14 THEN 'booking_com'
              WHEN d.m20 < 17 THEN 'manual'
              ELSE 'public' END,
         d.pagamento,
         CASE WHEN d.pagamento = 'pending' THEN NULL
              ELSE (ARRAY['cash', 'transfer', 'paypal'])[1 + (d.seq % 3)::integer] END,
         CASE d.pagamento WHEN 'paid' THEN d.total
                          WHEN 'partial' THEN round(d.total * 0.3, 2)
                          ELSE 0 END,
         COALESCE(d.hora, make_time(8 + (d.seq % 9)::integer, (30 * (d.seq % 2))::integer, 0)),
         d.motorista,
         d.motorista_preco,
         least(least(d.ci - (3 + ((d.seq * 11) % 58))::integer, v_hoje)::timestamp + interval '10 hours', now())
  FROM d
  JOIN units u ON u.operator_id = v_op AND u.name = d.marca || ' ' || d.modelo
  JOIN _demo_clientes cl ON cl.idx = 1 + ((d.seq * 7) % 40)
  JOIN customers c ON c.operator_id = v_op AND c.email = cl.email;

  -- Avaliacoes: 6, em alugueres checked_out distintos, de seis em seis
  INSERT INTO reviews (operator_id, reservation_id, customer_id, rating, comment, is_public, created_at)
  SELECT v_op, p.id, p.customer_id,
         CASE WHEN p.k % 3 = 0 THEN 4 ELSE 5 END,
         CASE WHEN p.lingua = 'pt' THEN v_coment_pt[p.k::integer] ELSE v_coment_en[p.k::integer] END,
         true,
         least((p.check_out + 1)::timestamp + interval '10 hours', now())
  FROM (
    SELECT z.*, row_number() OVER (ORDER BY z.rn) AS k
    FROM (
      SELECT r.id, r.customer_id, r.check_out, cl.language AS lingua,
             row_number() OVER (ORDER BY r.check_in DESC, r.id) AS rn
      FROM reservations r
      JOIN customers cl ON cl.id = r.customer_id
      WHERE r.operator_id = v_op AND r.status = 'checked_out'
    ) z
    WHERE z.rn % 6 = 1
    ORDER BY z.rn
    LIMIT 6
  ) p;

  -- Totais dos clientes a partir dos alugueres checked_out
  UPDATE customers c
  SET total_visits = x.visitas, total_spent = x.gasto
  FROM (
    SELECT r.customer_id, count(*)::integer AS visitas, sum(r.total_price) AS gasto
    FROM reservations r
    WHERE r.operator_id = v_op AND r.status = 'checked_out' AND r.customer_id IS NOT NULL
    GROUP BY r.customer_id
  ) x
  WHERE c.id = x.customer_id;

  SELECT count(*) INTO v_n_unid FROM units WHERE operator_id = v_op;
  SELECT count(*) INTO v_n_res  FROM reservations WHERE operator_id = v_op;
  SELECT count(*) INTO v_n_cli  FROM customers WHERE operator_id = v_op;
  SELECT count(*) INTO v_n_aval FROM reviews WHERE operator_id = v_op;

  RAISE NOTICE 'Seed do rent-a-car %: % viaturas, % reservas, % clientes, % avaliacoes',
    v_slug, v_n_unid, v_n_res, v_n_cli, v_n_aval;
END
$$;
