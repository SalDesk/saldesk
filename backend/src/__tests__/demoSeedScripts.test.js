const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', 'scripts', 'demo');
const ler = (nome) => fs.readFileSync(path.join(DIR, nome), 'utf8');

describe.each(['marcar-demo.sql', 'seed-hotel.sql', 'seed-rentacar.sql', 'seed-restaurant.sql'])('scripts de demonstracao: %s', (nome) => {
  const sql = ler(nome);

  test('contem o marcador __SLUG__', () => {
    expect(sql).toContain('__SLUG__');
  });

  test('recusa com RAISE EXCEPTION', () => {
    expect(sql).toContain('RAISE EXCEPTION');
  });

  test('e um unico bloco DO $$', () => {
    expect(sql.match(/DO \$\$/g)).toHaveLength(1);
    expect(sql.match(/\$\$;/g)).toHaveLength(1);
  });
});

describe.each(['seed-hotel.sql', 'seed-rentacar.sql', 'seed-restaurant.sql'])('%s', (nome) => {
  const sql = ler(nome);

  test('a guarda verifica is_demo e operator_type', () => {
    const guarda = sql.slice(0, sql.search(/delete from reviews/i));
    expect(guarda).toContain('is_demo');
    expect(guarda).toContain('operator_type');
  });

  test('so usa emails em @example.com', () => {
    const emails = sql.match(/'[^']+@[^']+'/g) || [];
    for (const e of emails) expect(e).toMatch(/@example\.com'$/);
  });

  test('sem datas literais nem random(', () => {
    expect(sql).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(sql).not.toMatch(/random\(/i);
  });

  test('usa a data local de Cabo Verde e nao current_date', () => {
    expect(sql).not.toMatch(/current_date/i);
    expect(sql).toMatch(/v_hoje\s+date\s*:=\s*\(now\(\) AT TIME ZONE 'Atlantic\/Cape_Verde'\)::date/);
  });

  test('nao preenche telefone, retencao nem whatsapp', () => {
    expect(sql).not.toMatch(/customer_phone/);
    expect(sql).not.toMatch(/hold_expires_at/);
    expect(sql).not.toMatch(/whatsapp_/);
  });

  test('apaga por ordem: reviews, orders, reservations, customers, units', () => {
    const pos = ['reviews', 'orders', 'reservations', 'customers', 'units']
      .map((t) => sql.search(new RegExp(`delete from ${t}\\b`, 'i')));
    pos.forEach((p) => expect(p).toBeGreaterThan(-1));
    const ordenado = [...pos].sort((a, b) => a - b);
    expect(pos).toEqual(ordenado);
  });
});

describe('guardas por tipo de operador', () => {
  test('seed-hotel.sql exige operator_type hotel', () => {
    expect(ler('seed-hotel.sql')).toMatch(/v_tipo IS DISTINCT FROM 'hotel'/);
  });

  test('seed-rentacar.sql exige operator_type rentacar', () => {
    const sql = ler('seed-rentacar.sql');
    const guarda = sql.slice(0, sql.search(/delete from reviews/i));
    expect(guarda).toMatch(/v_tipo IS DISTINCT FROM 'rentacar'/);
    expect(guarda).not.toMatch(/'hotel'/);
  });

  test('seed-restaurant.sql exige operator_type restaurant', () => {
    const sql = ler('seed-restaurant.sql');
    const guarda = sql.slice(0, sql.search(/delete from reviews/i));
    expect(guarda).toMatch(/v_tipo IS DISTINCT FROM 'restaurant'/);
    expect(guarda).not.toMatch(/'hotel'/);
    expect(guarda).not.toMatch(/'rentacar'/);
  });
});

describe('seed-rentacar.sql viaturas', () => {
  test('o JSON da viatura inclui chauffeur_daily_rate, so para Executivo', () => {
    const sql = ler('seed-rentacar.sql');
    expect(sql).toMatch(/'chauffeur_daily_rate',\s*CASE WHEN ve\.tipo = 'Executivo' THEN 40 END/);
  });
});

describe('seed-restaurant.sql pratos', () => {
  test('daily_special segue o formato do menu (objecto por dia da semana), nao um booleano', () => {
    const sql = ler('seed-restaurant.sql');
    expect(sql).toMatch(/'daily_special', p\.prato_dia::json/);
    expect(sql).not.toMatch(/prato_dia boolean/);
    expect(sql).toMatch(/'\{"0": true, "1": true, "2": true, "3": true, "4": true, "5": true, "6": true\}'/);
  });
});

describe('marcar-demo.sql', () => {
  const sql = ler('marcar-demo.sql');

  test('recusa se existirem reservas, antes do UPDATE', () => {
    const contagem = sql.search(/from reservations/i);
    const update = sql.search(/update operators/i);
    expect(contagem).toBeGreaterThan(-1);
    expect(update).toBeGreaterThan(-1);
    expect(contagem).toBeLessThan(update);
  });

  test('recusa se existirem quartos ou clientes, antes do UPDATE', () => {
    const update = sql.search(/update operators/i);
    for (const tabela of ['units', 'customers']) {
      const pos = sql.search(new RegExp('from ' + tabela + '[^a-z_]', 'i'));
      expect(pos).toBeGreaterThan(-1);
      expect(pos).toBeLessThan(update);
    }
  });

  test('recusa contas com mais de 3 dias, antes do UPDATE', () => {
    const update = sql.search(/update operators/i);
    const pos = sql.search(/created_at\s*<\s*now\(\)\s*-\s*interval '3 days'/i);
    expect(pos).toBeGreaterThan(-1);
    expect(pos).toBeLessThan(update);
  });

  test('mostra os valores anteriores num NOTICE antes do UPDATE', () => {
    const update = sql.search(/update operators/i);
    const notice = sql.search(/RAISE NOTICE[^;]*valores anteriores/i);
    expect(notice).toBeGreaterThan(-1);
    expect(notice).toBeLessThan(update);
    const texto = sql.slice(notice, update);
    for (const c of ['is_demo', 'plan', 'plan_status', 'plan_paid_until', 'trial_ends_at', 'island_id', 'timezone']) {
      expect(texto).toContain(c);
    }
  });
});

describe.each(['marcar-demo.sql', 'seed-hotel.sql', 'seed-rentacar.sql', 'seed-restaurant.sql'])('marcador do slug: %s', (nome) => {
  const sql = ler(nome);

  test('o marcador aparece exactamente uma vez', () => {
    expect(sql.match(/__SLUG__/g)).toHaveLength(1);
  });

  test('apos substituir tudo por abc, nenhuma comparacao v_slug = abc resta', () => {
    const feito = sql.split('__SLUG__').join('abc');
    expect(feito).toContain("text := 'abc'");
    expect(feito).not.toMatch(/v_slug\s*=\s*'abc'/);
  });
});
