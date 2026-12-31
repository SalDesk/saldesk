/* Texto da migracao 085 (saidas e recolhas) e do ficheiro que a reverte. O que os gatilhos fazem
   testa-se contra a BD de testes, em bd/. */
const fs = require('fs');
const path = require('path');

const ler = (nome) => fs.readFileSync(path.join(__dirname, '..', '..', '..', 'database', nome), 'utf8').replace(/\r\n/g, '\n');
// So o que corre: sem comentarios nem linhas vazias
const codigo = (sql) => sql.split('\n').map((l) => l.replace(/--.*$/, '').trimEnd()).filter((l) => l.trim()).join('\n');
const TRANCAS = `begin;
set local lock_timeout = '3s';
lock table public.reservations, public.ota_reservation_holds, public.units in access exclusive mode;
`;
const funcao = (sql, nome) => {
  const m = sql.match(new RegExp(`create or replace function public\\.${nome}\\([\\s\\S]*?\\n\\$(?:function)?\\$;`));
  return m && m[0];
};

describe('migracao 085', () => {
  const sql = ler('085_saidas_pickup.sql');
  const corre = codigo(sql);

  test('tranca as tabelas em uso antes de tudo, pela ordem das reservas e com limite de espera', () => {
    expect(corre.startsWith(TRANCAS)).toBe(true);
    expect(sql).toMatch(/nada muda/);
  });

  test('uma saida fechada so recebe a reserva do retido que ja la tem os lugares; cancelada nunca', () => {
    const f = codigo(funcao(sql, 'verificar_lugares_reserva'));
    expect(f).toContain("if v_dep.status = 'cancelled' or (v_dep.status <> 'open' and not exists (");
    for (const condicao of ['h.id = new.ota_hold_id', 'h.departure_id = new.departure_id', "h.status = 'held'", 'h.expires_at > now()', 'h.participants >= new.guests']) {
      expect(f).toContain(condicao);
    }
    expect(f.indexOf('DEPARTURE_CLOSED')).toBeLessThan(f.indexOf('lugares_ocupados_saida'));
    expect(codigo(funcao(sql, 'verificar_lugares_retido'))).toContain("if v_dep.status <> 'open' then");
  });

  test('apagar uma saida solta o retido, mas nunca uma reserva', () => {
    expect(corre).toMatch(/alter table public\.ota_reservation_holds\s+add column departure_id uuid references public\.departures\(id\) on delete set null;/);
    expect(corre).toMatch(/add column departure_id\s+uuid references public\.departures\(id\) on delete restrict,/);
  });

  test('o backend (service_role) tem acesso as tres tabelas, e a API recarrega o esquema no fim', () => {
    expect(corre).toContain('grant select, insert, update, delete on public.pickup_points, public.unit_pickups, public.departures to service_role;');
    expect(corre.endsWith("commit;\nnotify pgrst, 'reload schema';")).toBe(true);
  });

  test('aponta para o ficheiro que a reverte, sem o repetir', () => {
    expect(sql).toContain('085_saidas_pickup_reverter.sql');
    expect(sql).not.toMatch(/--.*drop (trigger|table|column)/);
  });
});

describe('reversao da 085', () => {
  const sql = ler('085_saidas_pickup_reverter.sql');
  const corre = codigo(sql);
  const ida = ler('085_saidas_pickup.sql');

  test('corre inteira numa transaccao, com as mesmas trancas', () => {
    expect(corre.startsWith(TRANCAS)).toBe(true);
    expect(corre.endsWith("commit;\nnotify pgrst, 'reload schema';")).toBe(true);
  });

  test('retira todos os gatilhos, funcoes, tabelas e colunas que a 085 cria', () => {
    const criados = (padrao) => [...codigo(ida).matchAll(padrao)].map((m) => m[1]);
    const gatilhos = criados(/create trigger (\w+)/g).filter((g) => !g.endsWith('_updated_at')); // esses caem com as tabelas
    expect(gatilhos).toHaveLength(3);
    gatilhos.forEach((g) => expect(corre).toMatch(new RegExp(`drop trigger if exists ${g} on public\\.`)));
    const funcoes = criados(/create or replace function public\.(\w+)/g);
    expect(funcoes).toHaveLength(5);
    funcoes.forEach((f) => expect(corre).toContain(`drop function if exists public.${f}(`));
    const tabelas = criados(/create table public\.(\w+)/g);
    expect(tabelas).toHaveLength(3);
    tabelas.forEach((t) => expect(corre).toContain(`drop table if exists public.${t};`));
    const colunas = criados(/add column (\w+)/g);
    expect(colunas).toHaveLength(10);
    colunas.forEach((c) => {
      const vezes = colunas.filter((x) => x === c).length;
      expect(corre.match(new RegExp(`drop column if exists ${c}\\b`, 'g'))).toHaveLength(vezes);
    });
    expect(corre).toContain('drop constraint if exists units_id_operator_key');
  });

  test('repoe criar_reserva_parceiro tal como esta na 079, com as permissoes', () => {
    const da079 = ler('079_reservas_entre_parceiros.sql');
    expect(funcao(da079, 'criar_reserva_parceiro')).toMatch(/for update;[\s\S]*return v_id;/);
    expect(funcao(sql, 'criar_reserva_parceiro')).toBe(funcao(da079, 'criar_reserva_parceiro'));
    for (const inicio of ['revoke all on', 'grant execute on']) {
      const linha = da079.split('\n').find((l) => l.startsWith(`${inicio} function public.criar_reserva_parceiro(`));
      expect(sql.split('\n')).toContain(linha);
    }
  });

  test('avisa do que se perde e do que exportar, e guarda em comentario o caminho que nao perde nada', () => {
    expect(sql).toMatch(/ATENCAO/);
    expect(sql).toMatch(/exportar/i);
    const leve = sql.split('\n').filter((l) => l.startsWith('--   ')).join('\n');
    expect(leve).toContain('update public.units set uses_departures = false');
    expect(leve).toContain('drop trigger if exists reservations_lugares_saida on public.reservations;');
    expect(leve).toContain('drop trigger if exists ota_holds_lugares_saida on public.ota_reservation_holds;');
    expect(corre).not.toContain('set uses_departures = false');
  });
});
