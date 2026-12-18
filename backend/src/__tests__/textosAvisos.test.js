/* Textos das notificacoes do sino na lingua do operador (operators.language). */
const {
  textoAviso, textosEmTodasAsLinguas, normalizarLingua, linguaDoOperador, criarAviso, CHAVES,
} = require('../helpers/textosAvisos');

function supabaseFalso({ operador = null, erro = null, lanca = false } = {}) {
  const estado = { inserts: [], consultas: 0 };
  const supabase = {
    from: jest.fn((tabela) => {
      const b = {};
      b.select = jest.fn(() => b);
      b.eq = jest.fn(() => b);
      b.maybeSingle = jest.fn(() => {
        estado.consultas += 1;
        if (lanca) throw new Error('rede em baixo');
        return Promise.resolve({ data: operador, error: erro });
      });
      b.insert = jest.fn((linha) => {
        estado.inserts.push({ tabela, linha });
        return Promise.resolve({ error: null });
      });
      return b;
    }),
  };
  return { supabase, estado };
}

describe('normalizarLingua', () => {
  it('sem lingua fica em portugues', () => {
    expect(normalizarLingua(undefined)).toBe('pt');
    expect(normalizarLingua(null)).toBe('pt');
    expect(normalizarLingua('')).toBe('pt');
  });
  it('aceita pt, en, de e nl', () => {
    expect(normalizarLingua('pt')).toBe('pt');
    expect(normalizarLingua('EN')).toBe('en');
    expect(normalizarLingua('de')).toBe('de');
    expect(normalizarLingua('nl')).toBe('nl');
  });
  it('lingua desconhecida vai para ingles', () => {
    expect(normalizarLingua('fr')).toBe('en');
    expect(normalizarLingua('xx')).toBe('en');
  });
});

describe('textoAviso em portugues (igual ao texto de hoje)', () => {
  const casos = [
    ['nova_reserva', { cliente: 'Ana', unidade: 'Volta a ilha' }, 'Nova reserva de Ana — Volta a ilha'],
    ['nova_reserva', { cliente: 'Ana', unidade: 'Volta a ilha', canal: 'Viator' }, 'Nova reserva de Ana via Viator — Volta a ilha'],
    ['nova_reserva', { cliente: 'Ana', unidade: 'Volta a ilha', confirmada: true }, 'Nova reserva de Ana — Volta a ilha (já confirmada)'],
    ['nova_reserva', { cliente: 'Ana', unidade: 'Hilux', motorista: true, incompleto: true },
      'Nova reserva EXECUTIVO com motorista de Ana — Hilux (atribuir condutor) — Pagamento incompleto — verificar'],
    ['reserva_alterada_ota', { cliente: 'Ana', canal: 'Viator' }, 'Reserva de Ana alterada via Viator'],
    ['reserva_cancelada_ota', { cliente: 'Ana', canal: 'Viator' }, 'Reserva de Ana cancelada via Viator'],
    ['reserva_cancelada_gyg', { cliente: 'Ana', data: '2026-12-20' }, 'Reserva de Ana para 2026-12-20 cancelada na GetYourGuide'],
    ['importacao_falhou', { cliente: 'Ana', canal: 'Viator', motivo: 'Erro CRM: x' }, 'Reserva de Ana via Viator falhou ao importar: Erro CRM: x'],
    ['importacao_falhou', { canal: 'Viator', motivo: 'y' }, 'Reserva via Viator falhou ao importar: y'],
    ['pagamento_nao_concluido', { cliente: 'Ana', unidade: 'Barco' }, 'Pagamento não concluído — Ana — Barco'],
    ['pago_sem_lugar', { cliente: 'Ana', unidade: 'Barco' }, 'Pagamento recebido mas o lugar já foi ocupado — reembolsar ou remarcar — Ana — Barco'],
    ['pagamento_duplicado', { cliente: 'Ana', unidade: 'Barco', referencia: 'CAP1' }, 'Pagamento em duplicado recebido — reembolsar — Ana — Barco (CAP1)'],
    ['mensagem_chat', { cliente: 'Ana' }, 'Ana enviou uma mensagem pelo chat do site'],
    ['chamar_empregado', { mesa: 'Mesa 4' }, 'Mesa 4 pediu apoio'],
    ['novo_pedido', { mesa: 'Mesa 4', itens: 1 }, 'Mesa 4 fez um novo pedido (1 item)'],
    ['novo_pedido', { mesa: 'Mesa 4', itens: 3 }, 'Mesa 4 fez um novo pedido (3 itens)'],
    ['nova_avaliacao', { nota: 1 }, 'Nova avaliação de 1 estrela recebida'],
    ['nova_avaliacao', { nota: 5 }, 'Nova avaliação de 5 estrelas recebida'],
    ['parceria_pedido', { nome: 'Zy' }, 'Zy quer ser seu parceiro'],
    ['parceria_aceite', { nome: 'Zy' }, 'Zy aceitou o seu pedido de parceria'],
    ['parceria_recusada', { nome: 'Zy' }, 'Zy recusou o seu pedido de parceria'],
    ['parceria_terminada', { nome: 'Zy' }, 'Zy terminou a parceria'],
    ['parceiro_reserva_nova', { vendedor: 'Zy', unidade: 'Buggy', pessoas: 4, dia: '20/12', hora: '09:00' },
      'Zy reservou Buggy para 4 pessoas a 20/12 às 09:00'],
    ['parceiro_cancelou', { vendedor: 'Zy', unidade: 'Buggy', pessoas: 4, dia: '20/12', hora: '09:00' },
      'Zy cancelou Buggy de 20/12 às 09:00 (4 pessoas)'],
    ['parceiro_cancelamento_tardio', { vendedor: 'Zy', unidade: 'Buggy', dia: '20/12', hora: '09:00' },
      'O cliente de Zy cancelou a reserva de Buggy de 20/12 às 09:00. A reserva mantém-se; pode cancelá-la do seu lado se quiser libertar a vaga.'],
    ['parceiro_prestador_cancelou', { prestador: 'Sal Buggy', unidade: 'Buggy', pessoas: 4, dia: '20/12', hora: '09:00', ajustouTotal: true },
      'Sal Buggy cancelou Buggy de 20/12 às 09:00 (4 pessoas). O serviço saiu do total da reserva; o reembolso ao cliente fica consigo.'],
    ['parceiro_prestador_cancelou', { prestador: 'Sal Buggy', unidade: 'Buggy', pessoas: 4, dia: '20/12', hora: '09:00', ajustouTotal: false },
      'Sal Buggy cancelou Buggy de 20/12 às 09:00 (4 pessoas). A reserva do cliente já não estava activa; nada a pagar por este serviço.'],
  ];
  it.each(casos)('%s', (chave, params, esperado) => {
    expect(textoAviso(chave, params, 'pt')).toBe(esperado);
  });
});

describe('textoAviso nas outras linguas', () => {
  it('ingles, alemao e neerlandes', () => {
    expect(textoAviso('nova_reserva', { cliente: 'Ana', unidade: 'Barco', confirmada: true }, 'en'))
      .toBe('New booking from Ana — Barco (already confirmed)');
    expect(textoAviso('nova_avaliacao', { nota: 5 }, 'en')).toBe('New 5-star review received');
    expect(textoAviso('parceria_pedido', { nome: 'Zy' }, 'de')).toBe('Zy möchte Ihr Partner werden');
    expect(textoAviso('chamar_empregado', { mesa: 'Tafel 2' }, 'nl')).toBe('Tafel 2 vraagt om hulp');
  });

  it('todas as chaves existem nas 4 linguas e nenhuma fica em portugues', () => {
    const params = {
      cliente: 'Ana', unidade: 'Barco', canal: 'Viator', data: '2026-12-20', motivo: 'm', referencia: 'R',
      mesa: 'M', itens: 2, nota: 4, nome: 'Zy', vendedor: 'Zy', prestador: 'Zy', pessoas: 2, dia: '20/12', hora: '09:00',
    };
    for (const chave of CHAVES) {
      const pt = textoAviso(chave, params, 'pt');
      for (const lingua of ['en', 'de', 'nl']) {
        const t = textoAviso(chave, params, lingua);
        expect(typeof t).toBe('string');
        expect(t.length).toBeGreaterThan(0);
        expect(t).not.toBe(pt);
      }
    }
  });

  it('lingua desconhecida usa ingles; sem lingua usa portugues', () => {
    expect(textoAviso('parceria_terminada', { nome: 'Zy' }, 'fr')).toBe('Zy ended the partnership');
    expect(textoAviso('parceria_terminada', { nome: 'Zy' })).toBe('Zy terminou a parceria');
  });

  it('textosEmTodasAsLinguas devolve as 4 versoes', () => {
    expect(textosEmTodasAsLinguas('parceria_pedido', { nome: 'Zy' })).toEqual([
      'Zy quer ser seu parceiro', 'Zy wants to be your partner', 'Zy möchte Ihr Partner werden', 'Zy wil uw partner worden',
    ]);
  });
});

describe('linguaDoOperador', () => {
  it('usa a lingua que ja vem no operador, sem consultar', async () => {
    const { supabase, estado } = supabaseFalso();
    expect(await linguaDoOperador(supabase, { id: 'op1', language: 'en' })).toBe('en');
    expect(estado.consultas).toBe(0);
  });

  it('consulta operators.language pelo id', async () => {
    const { supabase, estado } = supabaseFalso({ operador: { language: 'en' } });
    expect(await linguaDoOperador(supabase, 'op1')).toBe('en');
    expect(await linguaDoOperador(supabase, { id: 'op1' })).toBe('en');
    expect(estado.consultas).toBe(2);
    expect(supabase.from).toHaveBeenCalledWith('operators');
  });

  it('erro ou excepcao na consulta fica em portugues', async () => {
    expect(await linguaDoOperador(supabaseFalso({ erro: { message: 'x' } }).supabase, 'op1')).toBe('pt');
    expect(await linguaDoOperador(supabaseFalso({ lanca: true }).supabase, 'op1')).toBe('pt');
    expect(await linguaDoOperador(supabaseFalso().supabase, 'op1')).toBe('pt');
    expect(await linguaDoOperador(null, 'op1')).toBe('pt');
  });
});

describe('criarAviso', () => {
  it('grava a notificacao na lingua do operador', async () => {
    const { supabase, estado } = supabaseFalso({ operador: { language: 'en' } });
    const r = await criarAviso(supabase, {
      operador: 'op1', tipo: 'new_review', chave: 'nova_avaliacao', params: { nota: 1 }, link: '/avaliacoes',
    });
    expect(r.error).toBeNull();
    expect(estado.inserts).toEqual([{ tabela: 'notifications', linha: {
      operator_id: 'op1', notification_type: 'new_review', content: 'New 1-star review received', link: '/avaliacoes',
    } }]);
  });

  it('a falha da lingua nunca impede a notificacao (fica em portugues)', async () => {
    const { supabase, estado } = supabaseFalso({ lanca: true });
    await criarAviso(supabase, { operador: 'op1', tipo: 'new_review', chave: 'nova_avaliacao', params: { nota: 2 }, link: '/avaliacoes' });
    expect(estado.inserts[0].linha.content).toBe('Nova avaliação de 2 estrelas recebida');
  });

  it('nunca lanca: devolve o erro do insert', async () => {
    const supabase = { from: () => ({ insert: () => { throw new Error('caiu'); } }) };
    const r = await criarAviso(supabase, { operador: { id: 'op1', language: 'pt' }, tipo: 't', chave: 'parceria_terminada', params: { nome: 'Zy' }, link: '/' });
    expect(r.error.message).toBe('caiu');
  });
});
