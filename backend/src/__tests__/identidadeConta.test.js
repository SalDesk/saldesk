/* O user_metadata de uma conta Supabase e escrito pelo proprio utilizador: nunca pode decidir
   quem e fundador nem que colaborador e. So o id da conta (verificado no token) conta. */
const FUNDADOR = '2a2f83e6-f728-46f8-a92e-4a8dec205230';

const mockGetUser = jest.fn();
const mockFrom = jest.fn();
jest.mock('../config/supabase', () => ({
  supabaseAdmin: { auth: { getUser: (...a) => mockGetUser(...a) }, from: (...a) => mockFrom(...a) },
}));
jest.mock('../services/logStore', () => ({ addSecurityEvent: jest.fn() }));

const mockPedidos = [];
let mockLinhas = {};
jest.mock('https', () => ({
  request: (opts, cb) => {
    mockPedidos.push(opts.path);
    const tabela = opts.path.match(/rest\/v1\/([a-z_]+)/)[1];
    const { EventEmitter } = require('events');
    const res = new EventEmitter();
    const req = new EventEmitter();
    req.end = () => {
      cb(res);
      const filtro = Object.fromEntries(new URL(`http://x${opts.path}`).searchParams);
      const linha = (mockLinhas[tabela] || []).find((l) => Object.entries(filtro)
        .every(([k, v]) => k === 'limit' || `eq.${l[k]}` === v));
      res.emit('data', JSON.stringify(linha ? [linha] : []));
      res.emit('end');
    };
    return req;
  },
}));

let mockUse;
let mockLigacao;
jest.mock('socket.io', () => ({
  Server: class { use(f) { mockUse = f; } on(_e, f) { mockLigacao = f; } to() { return { emit: () => {} }; } },
}), { virtual: true });

process.env.SUPABASE_URL = 'http://supabase.test';
const auth = require('../middleware/auth');
const requireFounder = require('../middleware/requireFounder');
const { initSocket } = require('../services/socketService');

const STAFF = { id: 's1', user_id: 'conta-do-staff', status: 'active', operator_id: 'opA' };
const resposta = () => {
  const r = { statusCode: 200 };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
};

async function entrar(user) {
  mockGetUser.mockResolvedValue({ data: { user }, error: null });
  const req = { headers: { authorization: 'Bearer t' }, originalUrl: '/api/v1/staff/me', method: 'GET' };
  await auth(req, resposta(), () => {});
  return req;
}

beforeEach(() => {
  mockPedidos.length = 0;
  mockLinhas = { staff: [STAFF] };
  mockFrom.mockImplementation((tabela) => {
    const f = {};
    const q = {
      select: () => q,
      eq: (k, v) => { f[k] = v; return q; },
      single: async () => ({ data: (mockLinhas[tabela] || []).find((l) => Object.entries(f).every(([k, v]) => l[k] === v)) || null }),
    };
    q.maybeSingle = q.single;
    return q;
  });
});

describe('fundador', () => {
  const pedir = (user) => {
    const res = resposta();
    const next = jest.fn();
    requireFounder({ user, headers: {}, method: 'GET' }, res, next);
    return { res, next };
  };

  it('escrever role FUNDADOR no proprio perfil nao abre o painel', () => {
    const { res, next } = pedir({ id: 'viajante-qualquer', user_metadata: { role: 'FUNDADOR' } });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  it('a conta do fundador entra', () => {
    expect(pedir({ id: FUNDADOR, user_metadata: {} }).next).toHaveBeenCalled();
  });

  it('sem conta: recusado', () => {
    expect(pedir(undefined).res.statusCode).toBe(403);
  });
});

describe('colaborador', () => {
  it('escrever o staff_id de outra pessoa no perfil nao entra como ela', async () => {
    const req = await entrar({ id: 'intruso', user_metadata: { staff_id: 's1' } });
    expect(req.staff).toBeNull();
  });

  it('a conta ligada ao colaborador entra', async () => {
    const req = await entrar({ id: 'conta-do-staff', user_metadata: {} });
    expect(req.staff.id).toBe('s1');
  });

  it('colaborador inactivo nao entra', async () => {
    mockLinhas = { staff: [{ ...STAFF, status: 'inactive' }] };
    const req = await entrar({ id: 'conta-do-staff', user_metadata: { staff_id: 's1' } });
    expect(req.staff).toBeNull();
  });
});

describe('ligacao em tempo real', () => {
  const ligar = async (user) => {
    initSocket({});
    mockGetUser.mockResolvedValue({ data: { user }, error: null });
    const socket = { handshake: { auth: { token: 't' } }, data: {} };
    const erro = await new Promise((r) => { mockUse(socket, r); });
    return { erro, dados: socket.data };
  };

  it('role FUNDADOR ou staff_id escritos pelo utilizador nao dao acesso', async () => {
    expect((await ligar({ id: 'x', user_metadata: { role: 'FUNDADOR' } })).erro).toBeInstanceOf(Error);
    expect((await ligar({ id: 'x', user_metadata: { staff_id: 's1' } })).erro).toBeInstanceOf(Error);
  });

  it('o fundador e o colaborador verdadeiros ligam-se', async () => {
    expect((await ligar({ id: FUNDADOR, user_metadata: {} })).dados.role).toBe('FUNDADOR');
    expect((await ligar({ id: 'conta-do-staff', user_metadata: {} })).dados.operatorId).toBe('opA');
    expect(mockLigacao).toBeDefined();
  });
});
