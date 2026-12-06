/* ChatWidget da pagina publica: a conversa so abre com a chave dela; um email que ja e
   cliente tem de confirmar o codigo enviado para esse email; erros visiveis. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ChatWidget } from '../pages/PublicBooking';

const ENVIADA = { id: 'm1', sender_type: 'guest', content: 'Ola, ha vagas?', created_at: '2026-12-06T12:00:00Z' };
const ANTIGA = { id: 'm0', sender_type: 'manager', content: 'Resposta antiga', created_at: '2026-12-01T12:00:00Z' };

let chamadas;
const json = (status, corpo) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(corpo) });

/* respostas: funcoes por rota que devolvem [status, corpo] */
function simularRede({ send, verify, history } = {}) {
  chamadas = [];
  global.fetch = vi.fn((url, opts) => {
    const u = String(url);
    chamadas.push({ url: u, opts, corpo: opts?.body ? JSON.parse(opts.body) : null });
    if (u.includes('/chat/send')) return json(...(send ? send(chamadas.at(-1).corpo) : [201, { data: { message: ENVIADA, customer_id: 'c-novo', token: 'tok-novo' } }]));
    if (u.includes('/chat/verify')) return json(...(verify ? verify(chamadas.at(-1).corpo) : [400, { error: 'Código inválido ou expirado.', code: 'INVALID_CODE' }]));
    if (u.includes('/chat/history')) return json(...(history ? history(chamadas.at(-1).corpo) : [200, { data: [] }]));
    return new Promise(() => {});
  });
}

function abrir(lang = 'pt') {
  render(<ChatWidget slug="demo" opName="Sal Aventura" lang={lang} />);
  fireEvent.click(document.querySelector('button.rounded-full'));
}

async function escreverPrimeira(email = 'ana@example.com', texto = 'Ola, ha vagas?') {
  fireEvent.change(document.querySelector('input[type="email"]'), { target: { value: email } });
  fireEvent.change(document.querySelector('textarea'), { target: { value: texto } });
  fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
  await waitFor(() => expect(chamadas.some(c => c.url.includes('/chat/send'))).toBe(true));
}

const pedidos = (rota) => chamadas.filter(c => c.url.includes(rota));

beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollTo = vi.fn();
});
afterEach(() => { vi.restoreAllMocks(); });

describe('ChatWidget: chave da conversa', () => {
  it('email novo: guarda a chave e pede o historico com ela no corpo, nunca no endereco', async () => {
    simularRede();
    abrir();
    await escreverPrimeira();
    await waitFor(() => expect(pedidos('/chat/history').length).toBeGreaterThan(0));
    const h = pedidos('/chat/history')[0];
    expect(h.opts.method).toBe('POST');
    expect(h.corpo).toEqual({ customer_id: 'c-novo', token: 'tok-novo' });
    expect(h.url).not.toContain('c-novo');
    expect(h.url).not.toContain('tok-novo');
    expect(JSON.parse(localStorage.getItem('sd-chat-demo'))).toMatchObject({ customer_id: 'c-novo', token: 'tok-novo' });
  });

  it('as mensagens seguintes levam a chave', async () => {
    simularRede();
    abrir();
    await escreverPrimeira();
    const campo = await screen.findByPlaceholderText('Escreva uma mensagem...');
    fireEvent.change(campo, { target: { value: 'Segunda' } });
    fireEvent.submit(campo.closest('form'));
    await waitFor(() => expect(pedidos('/chat/send')).toHaveLength(2));
    expect(pedidos('/chat/send')[1].corpo).toMatchObject({ customer_id: 'c-novo', token: 'tok-novo', content: 'Segunda' });
  });

  it('sessao antiga guardada sem chave conta como sem sessao', async () => {
    localStorage.setItem('sd-chat-demo', JSON.stringify({ customer_id: 'c-maria', name: 'Maria', email: 'maria@example.com' }));
    simularRede();
    abrir();
    expect(document.querySelector('input[type="email"]')).toBeInTheDocument();
    await new Promise(r => setTimeout(r, 20));
    expect(pedidos('/chat/history')).toHaveLength(0);
    expect(localStorage.getItem('sd-chat-demo')).toBeNull();
  });

  it('se o servidor recusa a chave (403) limpa a sessao e volta ao formulario', async () => {
    localStorage.setItem('sd-chat-demo', JSON.stringify({ customer_id: 'c1', token: 'velha', name: 'Ana', email: 'ana@example.com' }));
    simularRede({ history: () => [403, { error: 'Conversa não autorizada.', code: 'CHAT_FORBIDDEN' }] });
    abrir();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(document.querySelector('input[type="email"]')).toBeInTheDocument();
    expect(localStorage.getItem('sd-chat-demo')).toBeNull();
  });
});

describe('ChatWidget: email que ja e cliente', () => {
  function redeComVerificacao(codigoCerto = '123456') {
    simularRede({
      send: (c) => (c.customer_id
        ? (c.token === 'tok-maria' ? [201, { data: { message: { ...ENVIADA, id: 'm9' }, customer_id: 'c-maria', token: 'tok-maria' } }] : [403, { code: 'CHAT_FORBIDDEN' }])
        : [202, { data: { verification_required: true } }]),
      verify: (c) => (c.code === codigoCerto
        ? [200, { data: { customer_id: 'c-maria', token: 'tok-maria', name: 'Maria' } }]
        : [400, { error: 'Código inválido ou expirado.', code: 'INVALID_CODE' }]),
      history: (c) => (c.token === 'tok-maria' ? [200, { data: [ANTIGA, { ...ENVIADA, id: 'm9' }] }] : [403, {}]),
    });
  }

  it('pede o codigo, nao abre a conversa e mantem a mensagem por enviar', async () => {
    redeComVerificacao();
    abrir();
    await escreverPrimeira('maria@example.com');
    expect(await screen.findByLabelText('Código')).toBeInTheDocument();
    expect(screen.getByText(/maria@example\.com/)).toBeInTheDocument();
    expect(pedidos('/chat/history')).toHaveLength(0);
    expect(screen.queryByText('Resposta antiga')).not.toBeInTheDocument();
  });

  it('codigo certo: abre a conversa, envia a mensagem que ficou pendente e mostra o historico', async () => {
    redeComVerificacao();
    abrir();
    await escreverPrimeira('maria@example.com', 'Ola, ha vagas?');
    fireEvent.change(await screen.findByLabelText('Código'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(pedidos('/chat/verify')).toHaveLength(1));
    expect(pedidos('/chat/verify')[0].corpo).toEqual({ email: 'maria@example.com', code: '123456' });
    await waitFor(() => expect(pedidos('/chat/send')).toHaveLength(2));
    expect(pedidos('/chat/send')[1].corpo).toMatchObject({ customer_id: 'c-maria', token: 'tok-maria', content: 'Ola, ha vagas?' });
    expect(await screen.findByText('Resposta antiga')).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('sd-chat-demo'))).toMatchObject({ customer_id: 'c-maria', token: 'tok-maria' });
  });

  it('codigo errado: mostra o erro e continua a pedir o codigo', async () => {
    redeComVerificacao();
    abrir();
    await escreverPrimeira('maria@example.com');
    fireEvent.change(await screen.findByLabelText('Código'), { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Código inválido ou expirado.');
    expect(screen.getByLabelText('Código')).toBeInTheDocument();
    expect(localStorage.getItem('sd-chat-demo')).toBeNull();
  });

  it('em ingles mostra os textos e o erro em ingles', async () => {
    redeComVerificacao();
    render(<ChatWidget slug="demo" opName="Sal Aventura" lang="en" />);
    fireEvent.click(document.querySelector('button.rounded-full'));
    fireEvent.change(document.querySelector('input[type="email"]'), { target: { value: 'maria@example.com' } });
    fireEvent.change(document.querySelector('textarea'), { target: { value: 'Hi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid or expired/i);
  });
});

describe('ChatWidget: falhas visiveis', () => {
  it('se o envio falha mostra o erro e nao apaga o texto', async () => {
    simularRede({ send: () => [500, { error: 'Erro interno', code: 'INTERNAL_ERROR' }] });
    abrir();
    await escreverPrimeira();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(document.querySelector('textarea').value).toBe('Ola, ha vagas?');
  });

  it('sem rede mostra o erro', async () => {
    chamadas = [];
    global.fetch = vi.fn((url, opts) => { chamadas.push({ url: String(url), opts }); return Promise.reject(new Error('offline')); });
    abrir();
    await escreverPrimeira();
    expect(await screen.findByRole('alert')).toHaveTextContent(/ligação/);
  });
});
