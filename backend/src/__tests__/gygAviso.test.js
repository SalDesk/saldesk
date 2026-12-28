/* Avisos de vagas a GYG: juntam os pedidos da mesma actividade em 10 s, tentam mais uma vez ao fim
   de 60 s se falharem e nunca lancam nem atrasam quem chama. */
jest.mock('../controllers/gygIntegratorController', () => ({ notifyAvailabilityChanged: jest.fn() }));

const { notifyAvailabilityChanged: enviar } = require('../controllers/gygIntegratorController');
const { avisarGyg } = require('../services/gygAviso');

const passar = (ms) => jest.advanceTimersByTimeAsync(ms);
const enviados = () => enviar.mock.calls.map(([id]) => id);
/* Um envio que so acaba quando o teste quiser */
function envioPendente() {
  let acabar;
  let falhar;
  enviar.mockImplementationOnce(() => new Promise((ok, ko) => { acabar = ok; falhar = ko; }));
  return { acabar: () => acabar(), falhar: (e) => falhar(e) };
}

let erros;
beforeEach(() => {
  jest.useFakeTimers();
  enviar.mockReset().mockResolvedValue(undefined);
  erros = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  await passar(300000); // esvazia o que ficou agendado: o estado e do modulo
  expect(jest.getTimerCount()).toBe(0);
  erros.mockRestore();
  jest.useRealTimers();
});

describe('janela de 10 s', () => {
  it('tres chamadas em 2 s dao um envio, 10 s depois da primeira', async () => {
    avisarGyg('u1');
    await passar(1000);
    avisarGyg('u1');
    await passar(1000);
    avisarGyg('u1');
    await passar(7999);
    expect(enviar).not.toHaveBeenCalled();
    await passar(1);
    expect(enviados()).toEqual(['u1']);
    await passar(120000);
    expect(enviados()).toEqual(['u1']);
  });

  it('actividades diferentes tem janelas independentes', async () => {
    avisarGyg('u1');
    await passar(4000);
    avisarGyg('u2');
    await passar(6000);
    expect(enviados()).toEqual(['u1']);
    await passar(4000);
    expect(enviados()).toEqual(['u1', 'u2']);
  });

  it('depois de um envio, uma chamada nova abre outra janela', async () => {
    avisarGyg('u1');
    await passar(10000);
    avisarGyg('u1');
    await passar(9999);
    expect(enviar).toHaveBeenCalledTimes(1);
    await passar(1);
    expect(enviar).toHaveBeenCalledTimes(2);
  });

  it.each([undefined, null, ''])('id vazio (%p) nao agenda nada', (id) => {
    avisarGyg(id);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('falhas', () => {
  it('uma falha da uma segunda tentativa aos 60 s e nenhuma terceira', async () => {
    enviar.mockRejectedValue(new Error('em baixo'));
    avisarGyg('u1');
    await passar(10000);
    expect(enviar).toHaveBeenCalledTimes(1);
    await passar(59999);
    expect(enviar).toHaveBeenCalledTimes(1);
    await passar(1);
    expect(enviar).toHaveBeenCalledTimes(2);
    await passar(600000);
    expect(enviar).toHaveBeenCalledTimes(2);
    expect(erros).toHaveBeenCalledTimes(2);
  });

  it('depois de desistir, um aviso novo volta a ter as duas tentativas', async () => {
    enviar.mockRejectedValue(new Error('em baixo'));
    avisarGyg('u1');
    await passar(70000);
    avisarGyg('u1');
    await passar(70000);
    expect(enviar).toHaveBeenCalledTimes(4);
  });

  it('uma chamada durante a espera troca a segunda tentativa por uma janela normal', async () => {
    enviar.mockRejectedValueOnce(new Error('em baixo'));
    avisarGyg('u1');
    await passar(10000);
    await passar(5000);
    avisarGyg('u1');
    await passar(9999);
    expect(enviar).toHaveBeenCalledTimes(1);
    await passar(1);
    expect(enviar).toHaveBeenCalledTimes(2);
    await passar(120000);
    expect(enviar).toHaveBeenCalledTimes(2);
  });

  it('um erro lancado logo na chamada tambem nao escapa', async () => {
    enviar.mockImplementation(() => { throw new Error('logo'); });
    expect(avisarGyg('u1')).toBeUndefined();
    await passar(70000);
    expect(enviar).toHaveBeenCalledTimes(2);
  });

  it('o log so leva a unidade, a mensagem e o estado HTTP, nunca o erro do axios', async () => {
    const erro = Object.assign(new Error('Request failed with status code 401'), {
      config: { auth: { username: 'utilizador', password: 'segredo' } }, response: { status: 401, data: 'corpo' },
    });
    enviar.mockRejectedValue(erro);
    avisarGyg('u1');
    await passar(70000);
    expect(erros).toHaveBeenCalledTimes(2);
    for (const args of erros.mock.calls) {
      expect(args.every((a) => typeof a === 'string')).toBe(true);
      const texto = args.join(' ');
      expect(texto).toMatch(/u1/);
      expect(texto).toMatch(/HTTP 401/);
      expect(texto).toMatch(/Request failed with status code 401/);
      expect(texto).not.toMatch(/segredo|utilizador|corpo/);
    }
  });
});

describe('chamada com um envio a decorrer', () => {
  it('sai outro envio depois, nunca dois ao mesmo tempo', async () => {
    const primeiro = envioPendente();
    avisarGyg('u1');
    await passar(10000);
    avisarGyg('u1');
    avisarGyg('u1');
    await passar(30000);
    expect(enviar).toHaveBeenCalledTimes(1);
    primeiro.acabar();
    await passar(10000);
    expect(enviar).toHaveBeenCalledTimes(2);
    await passar(120000);
    expect(enviar).toHaveBeenCalledTimes(2);
  });

  it('se esse envio falhar, a chamada nova conta como janela normal e nao gasta a segunda tentativa', async () => {
    const primeiro = envioPendente();
    avisarGyg('u1');
    await passar(10000);
    avisarGyg('u1');
    enviar.mockRejectedValueOnce(new Error('outra vez'));
    primeiro.falhar(new Error('em baixo'));
    await passar(10000);
    expect(enviar).toHaveBeenCalledTimes(2);
    await passar(60000);
    expect(enviar).toHaveBeenCalledTimes(3);
  });

  it('durante a segunda tentativa tambem', async () => {
    enviar.mockRejectedValueOnce(new Error('em baixo'));
    avisarGyg('u1');
    await passar(10000);
    const segunda = envioPendente();
    await passar(60000);
    avisarGyg('u1');
    segunda.falhar(new Error('em baixo'));
    await passar(10000);
    expect(enviar).toHaveBeenCalledTimes(3);
  });
});

it('os temporizadores nao prendem o processo', async () => {
  const espia = jest.spyOn(global, 'setTimeout');
  enviar.mockRejectedValueOnce(new Error('em baixo'));
  avisarGyg('u1');
  await passar(10000);
  const nossos = espia.mock.results.map((r) => r.value).filter((_t, i) => [10000, 60000].includes(espia.mock.calls[i][1]));
  expect(nossos).toHaveLength(2);
  nossos.forEach((t) => expect(t.hasRef()).toBe(false));
  espia.mockRestore();
});
