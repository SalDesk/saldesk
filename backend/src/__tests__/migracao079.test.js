const fs = require('fs');
const path = require('path');

const FICHEIRO = path.join(__dirname, '..', '..', '..', 'database', '079_reservas_entre_parceiros.sql');
const ler = () => fs.readFileSync(FICHEIRO, 'utf8');
const contar = (texto, padrao) => (texto.match(padrao) || []).length;

describe('migracao 079: reservas entre parceiros', () => {
  let sql;
  beforeAll(() => { sql = ler(); });

  test('avisa para aplicar antes do backend', () => {
    expect(sql).toContain('ATENCAO: aplicar ANTES de implantar o backend');
  });

  test('cria as duas tabelas', () => {
    expect(sql).toMatch(/create table if not exists (public\.)?partner_offers/i);
    expect(sql).toMatch(/create table if not exists (public\.)?partner_bookings/i);
  });

  test('reservations_source_check inclui partner e os nove valores existentes', () => {
    const m = sql.match(/add constraint reservations_source_check\s+check\s*\(([^;]+)\);/i);
    expect(m).not.toBeNull();
    const def = m[1];
    for (const v of ['admin', 'public', 'direct', 'manual', 'viator', 'getyourguide', 'booking_com', 'airbnb', 'conect', 'partner']) {
      expect(def).toContain(`'${v}'`);
    }
  });

  test('define as tres funcoes publicas', () => {
    expect(sql).toContain('create or replace function public.criar_reserva_parceiro(');
    expect(sql).toContain('create or replace function public.cancelar_reserva_parceiro(');
    expect(sql).toContain('create or replace function public.marcar_reservas_parceiro_pagas(');
  });

  test('todas as funcoes fixam o search_path', () => {
    const funcoes = contar(sql, /create or replace function/gi);
    expect(funcoes).toBeGreaterThanOrEqual(3);
    expect(contar(sql, /set search_path = public, pg_temp/g)).toBe(funcoes);
  });

  test('tranca as linhas com for update', () => {
    expect(contar(sql, /for update/gi)).toBeGreaterThanOrEqual(3);
  });

  test('liga o RLS nas duas tabelas', () => {
    expect(contar(sql, /enable row level security/gi)).toBe(2);
  });

  test('levanta os codigos de erro esperados', () => {
    for (const c of ['PARTNER_RESERVATION_NOT_ELIGIBLE', 'PARTNER_UNAVAILABLE', 'PARTNER_BOOKING_NOT_ACTIVE']) {
      expect(sql).toContain(`raise exception '${c}'`);
    }
  });

  test('capacidade nula falha fechada com PARTNER_UNAVAILABLE', () => {
    expect(sql).toMatch(/if p_capacity is null or v_grupo or v_ocupados \+ p_guests > p_capacity then\s+raise exception 'PARTNER_UNAVAILABLE';/);
  });

  test('so o service role executa as funcoes', () => {
    for (const f of ['criar_reserva_parceiro', 'cancelar_reserva_parceiro', 'marcar_reservas_parceiro_pagas']) {
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${f}\\([^)]*\\) from public, anon, authenticated;`));
    }
  });
});
