/* Base de dados em memoria para testes: aplica os filtros, a ordem e o intervalo das consultas do
   supabase-js, devolve so as colunas pedidas e junta tabelas ligadas ('units(name)').
   bd.gancho recebe cada pedido { tabela, accao, payload, linhas } (linhas: as que os filtros apanham)
   e pode devolver o erro da BD, como faria um gatilho. bd.escritas guarda as escritas aceites. */
const POR_OMISSAO = {
  departures: { status: 'open', capacity_custom: false, pickup_mode: 'shared' },
  pickup_points: { name_en: null, address: null, lat: null, lng: null, active: true },
  unit_pickups: { minutes_before: 0, price: 0, quota: null, active: true, sort: 0 },
};
const LIGACAO = { units: 'unit_id', operators: 'operator_id', pickup_points: 'pickup_point_id' };

function criarBd() {
  const bd = { tabelas: {}, gancho: null, escritas: [], seq: 0 };
  bd.repor = (tabelas) => Object.assign(bd, { tabelas, gancho: null, escritas: [], seq: 0 });
  const linhasDe = (t) => (bd.tabelas[t] = bd.tabelas[t] || []);

  function projectar(r, colunas) {
    const saida = {};
    for (const parte of String(colunas || '*').split(/,(?![^(]*\))/).map((c) => c.trim())) {
      const junta = parte.match(/^(\w+)[^(]*\((.*)\)$/);
      if (parte === '*') Object.assign(saida, r);
      else if (junta) {
        const outra = linhasDe(junta[1]).find((x) => x.id === r[LIGACAO[junta[1]]]);
        saida[junta[1]] = outra ? projectar(outra, junta[2]) : null;
      } else saida[parte] = r[parte];
    }
    return saida;
  }

  function from(tabela) {
    const filtros = [];
    const ordem = [];
    let accao = 'ler';
    let payload = null;
    let opcoes = {};
    let colunas = null;
    let intervalo = null;
    const b = {};
    const f = (fn) => { filtros.push(fn); return b; };
    const igual = (k, x, y) => (k === 'start_time' && x && y ? x.slice(0, 5) === y.slice(0, 5) : x === y); // coluna time: '09:00' = '09:00:00'
    const vazio = (v) => v === null || v === undefined;
    b.select = (c) => { colunas = c; return b; };
    b.eq = (k, v) => f((r) => igual(k, r[k], v));
    b.neq = (k, v) => f((r) => !vazio(r[k]) && r[k] !== v);
    b.in = (k, v) => f((r) => v.includes(r[k]));
    b.is = (k, v) => f((r) => (v === null ? vazio(r[k]) : r[k] === v));
    b.gte = (k, v) => f((r) => !vazio(r[k]) && r[k] >= v);
    b.gt = (k, v) => f((r) => !vazio(r[k]) && r[k] > v);
    b.lte = (k, v) => f((r) => !vazio(r[k]) && r[k] <= v);
    b.lt = (k, v) => f((r) => !vazio(r[k]) && r[k] < v);
    b.contains = (k, v) => f((r) => Object.keys(v).every((c) => (r[k] || {})[c] === v[c]));
    b.not = (k, op, v) => f((r) => (op === 'is' ? !vazio(r[k]) : !String(v).replace(/[()"]/g, '').split(',').includes(r[k])));
    b.order = (k, { ascending = true } = {}) => { ordem.push([k, ascending ? 1 : -1]); return b; };
    b.range = (de, ate) => { intervalo = [de, ate + 1]; return b; };
    b.limit = (n) => { intervalo = [0, n]; return b; };
    b.insert = (l) => { accao = 'inserir'; payload = l; return b; };
    b.upsert = (l, o) => { accao = 'upsert'; payload = l; opcoes = o || {}; return b; };
    b.update = (v) => { accao = 'mudar'; payload = v; return b; };
    b.delete = () => { accao = 'apagar'; return b; };

    function gravar(achadas) {
      const linhas = linhasDe(tabela);
      const nova = (p) => {
        bd.seq += 1;
        const r = { id: `${tabela}-${bd.seq}`, created_at: new Date().toISOString(), ...POR_OMISSAO[tabela], ...p };
        linhas.push(r);
        return r;
      };
      if (accao === 'inserir') return [].concat(payload).map(nova);
      if (accao === 'mudar') return achadas.map((r) => Object.assign(r, payload));
      if (accao === 'apagar') {
        bd.tabelas[tabela] = linhas.filter((r) => !achadas.includes(r));
        return achadas;
      }
      const chaves = opcoes.onConflict.split(',');
      return [].concat(payload).flatMap((p) => {
        const existente = linhas.find((r) => chaves.every((k) => igual(k, r[k], p[k])));
        if (!existente) return [nova(p)];
        return opcoes.ignoreDuplicates ? [] : [Object.assign(existente, p)];
      });
    }
    function executar() {
      let achadas = accao === 'inserir' || accao === 'upsert' ? [] : linhasDe(tabela).filter((r) => filtros.every((fn) => fn(r)));
      const erro = bd.gancho && bd.gancho({ tabela, accao, payload, linhas: achadas });
      if (erro) return { data: null, error: erro };
      if (accao !== 'ler') {
        achadas = gravar(achadas);
        if (achadas.length) bd.escritas.push({ tabela, accao, payload, ids: achadas.map((r) => r.id) });
      } else {
        achadas = [...achadas].sort((x, y) => {
          for (const [k, s] of ordem) if (x[k] !== y[k]) return x[k] < y[k] ? -s : s;
          return 0;
        });
        achadas = intervalo ? achadas.slice(...intervalo) : achadas;
      }
      return { data: achadas.slice(0, 1000).map((r) => projectar(r, colunas)), error: null };
    }
    b.maybeSingle = async () => { const { data, error } = executar(); return { data: data ? data[0] || null : null, error }; };
    b.single = async () => {
      const r = await b.maybeSingle();
      return r.data || r.error ? r : { data: null, error: { code: 'PGRST116', message: 'no rows' } };
    };
    b.then = (ok, ko) => (async () => executar())().then(ok, ko);
    return b;
  }
  bd.supabaseAdmin = { from };
  return bd;
}

/* Corre um controller e devolve { status, corpo } ou { lancou } */
async function chamar(fn, pedido) {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  const next = jest.fn();
  await fn({ params: {}, query: {}, body: {}, ...pedido }, res, next);
  if (next.mock.calls.length) return { lancou: next.mock.calls[0][0] };
  return { status: res.status.mock.calls.length ? res.status.mock.calls[0][0] : 200, corpo: res.json.mock.calls[0][0] };
}

module.exports = { criarBd, chamar };
