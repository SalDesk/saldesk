const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', '..', 'scripts', 'demo');
const ler = (nome) => fs.readFileSync(path.join(DIR, nome), 'utf8');

describe.each(['marcar-demo.sql', 'seed-hotel.sql'])('scripts de demonstracao: %s', (nome) => {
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

describe('seed-hotel.sql', () => {
  const sql = ler('seed-hotel.sql');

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

describe('marcar-demo.sql', () => {
  const sql = ler('marcar-demo.sql');

  test('recusa se existirem reservas, antes do UPDATE', () => {
    const contagem = sql.search(/from reservations/i);
    const update = sql.search(/update operators/i);
    expect(contagem).toBeGreaterThan(-1);
    expect(update).toBeGreaterThan(-1);
    expect(contagem).toBeLessThan(update);
  });
});

describe.each(['marcar-demo.sql', 'seed-hotel.sql'])('marcador do slug: %s', (nome) => {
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
