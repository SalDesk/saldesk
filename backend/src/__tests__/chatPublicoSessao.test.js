/* Chave da conversa e codigo de verificacao do chat publico (sem tabela nova:
   tudo assinado com o segredo do servidor). */
process.env.ENCRYPTION_KEY = 'a'.repeat(64);

const s = require('../helpers/chatPublicoSessao');

const T0 = Date.UTC(2026, 11, 6, 12, 0, 0);
const MIN = 60 * 1000;

beforeEach(() => s._limparMemoria());

describe('chave da conversa', () => {
  it('e sempre a mesma para o mesmo operador e cliente, e valida', () => {
    const k = s.chaveConversa('op1', 'c1');
    expect(typeof k).toBe('string');
    expect(k.length).toBeGreaterThanOrEqual(40);
    expect(s.chaveConversa('op1', 'c1')).toBe(k);
    expect(s.chaveValida('op1', 'c1', k)).toBe(true);
  });

  it('nao serve para outro cliente nem para outro operador', () => {
    const k = s.chaveConversa('op1', 'c1');
    expect(s.chaveValida('op1', 'c2', k)).toBe(false);
    expect(s.chaveValida('op2', 'c1', k)).toBe(false);
  });

  it('recusa chave vazia, errada ou de outro tipo sem rebentar', () => {
    expect(s.chaveValida('op1', 'c1', '')).toBe(false);
    expect(s.chaveValida('op1', 'c1', undefined)).toBe(false);
    expect(s.chaveValida('op1', 'c1', 'abc')).toBe(false);
    expect(s.chaveValida('op1', 'c1', ['x'])).toBe(false);
    const k = s.chaveConversa('op1', 'c1');
    expect(s.chaveValida('op1', 'c1', k.slice(0, -1) + (k.endsWith('A') ? 'B' : 'A'))).toBe(false);
  });

  it('sem segredo no servidor recusa-se a gerar chaves', () => {
    const antes = { E: process.env.ENCRYPTION_KEY, S: process.env.SUPABASE_SERVICE_KEY, C: process.env.CHAT_PUBLICO_SECRET };
    delete process.env.ENCRYPTION_KEY; delete process.env.SUPABASE_SERVICE_KEY; delete process.env.CHAT_PUBLICO_SECRET;
    try {
      expect(() => s.chaveConversa('op1', 'c1')).toThrow();
    } finally {
      if (antes.E !== undefined) process.env.ENCRYPTION_KEY = antes.E;
      if (antes.S !== undefined) process.env.SUPABASE_SERVICE_KEY = antes.S;
      if (antes.C !== undefined) process.env.CHAT_PUBLICO_SECRET = antes.C;
    }
  });
});

describe('codigo de verificacao', () => {
  it('tem 6 digitos e e aceite logo a seguir', () => {
    const c = s.codigoVerificacao('op1', 'c1', T0);
    expect(c).toMatch(/^\d{6}$/);
    expect(s.codigoValido('op1', 'c1', c, T0 + 1 * MIN)).toBe(true);
  });

  it('continua valido pelo menos 10 minutos e deixa de valer passados 20', () => {
    const c = s.codigoVerificacao('op1', 'c1', T0);
    expect(s.codigoValido('op1', 'c1', c, T0 + 10 * MIN)).toBe(true);
    expect(s.codigoValido('op1', 'c1', c, T0 + 21 * MIN)).toBe(false);
  });

  it('e diferente para outro cliente e nao serve para ele', () => {
    const c = s.codigoVerificacao('op1', 'c1', T0);
    expect(s.codigoValido('op1', 'c2', c, T0)).toBe(c === s.codigoVerificacao('op1', 'c2', T0));
    expect(s.codigoValido('op1', 'c1', '000000x', T0)).toBe(false);
    expect(s.codigoValido('op1', 'c1', '', T0)).toBe(false);
    expect(s.codigoValido('op1', 'c1', null, T0)).toBe(false);
  });

  it('aceita o codigo com espacos a volta', () => {
    const c = s.codigoVerificacao('op1', 'c1', T0);
    expect(s.codigoValido('op1', 'c1', ` ${c} `, T0)).toBe(true);
  });
});

describe('limites em memoria', () => {
  it('bloqueia depois de 5 tentativas erradas e desbloqueia passados 20 minutos', () => {
    for (let i = 0; i < 4; i++) s.registarFalha('op1:c1', T0);
    expect(s.bloqueado('op1:c1', T0)).toBe(false);
    s.registarFalha('op1:c1', T0);
    expect(s.bloqueado('op1:c1', T0 + MIN)).toBe(true);
    expect(s.bloqueado('op1:c2', T0 + MIN)).toBe(false);
    expect(s.bloqueado('op1:c1', T0 + 21 * MIN)).toBe(false);
  });

  it('um acerto limpa as falhas', () => {
    for (let i = 0; i < 4; i++) s.registarFalha('op1:c1', T0);
    s.limparFalhas('op1:c1');
    s.registarFalha('op1:c1', T0);
    expect(s.bloqueado('op1:c1', T0)).toBe(false);
  });

  it('so deixa enviar um codigo por minuto para a mesma conversa', () => {
    expect(s.podeEnviarCodigo('op1:c1', T0)).toBe(true);
    s.marcarEnvio('op1:c1', T0);
    expect(s.podeEnviarCodigo('op1:c1', T0 + 30 * 1000)).toBe(false);
    expect(s.podeEnviarCodigo('op1:c2', T0 + 30 * 1000)).toBe(true);
    expect(s.podeEnviarCodigo('op1:c1', T0 + 61 * 1000)).toBe(true);
  });
});
