/* Registar um pagamento recebido em dinheiro ou por transferencia numa reserva: no detalhe da
   reserva e nas transaccoes do Financeiro. O valor sugerido e o que falta pagar; os erros do
   servidor aparecem; a Caixa conta o que ja foi recebido. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import RegistarPagamento from '../components/reservations/RegistarPagamento';
import TransacoesTable from '../pages/financial/TransacoesTable';
import CaixaTab from '../pages/financial/CaixaTab';
import { registarPagamentoManual } from '../services/paymentsService';
import { MES, eur } from './helpers/financeFixtures';

vi.mock('../services/paymentsService', () => ({ registarPagamentoManual: vi.fn() }));

const RESERVA = { id: 'r1', status: 'confirmed', total_price: 100, amount_paid: 30, payment_status: 'partial' };

let spyErr;
beforeEach(() => {
  spyErr = vi.spyOn(console, 'error').mockImplementation(() => {});
  registarPagamentoManual.mockResolvedValue({ id: 'r1', amount_paid: 100, payment_status: 'paid', payment_method: 'cash' });
});
afterEach(() => {
  const erros = spyErr.mock.calls.map(c => String(c[0]).slice(0, 200));
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  expect(erros).toEqual([]);
});

function abrirFormulario() {
  fireEvent.click(screen.getByRole('button', { name: 'Registar pagamento' }));
  return { valor: screen.getByLabelText('Valor recebido'), metodo: screen.getByLabelText('Método') };
}

describe('RegistarPagamento', () => {
  it('sugere_o_que_falta_pagar_e_so_oferece_dinheiro_ou_transferencia', () => {
    render(<RegistarPagamento reserva={RESERVA} onRegistado={() => {}} />);
    const { valor, metodo } = abrirFormulario();
    expect(valor).toHaveValue(70);
    expect(Array.from(metodo.options).map(o => o.textContent)).toEqual(['Dinheiro', 'Transferência']);
    expect(screen.getByText(/Falta pagar:/)).toHaveTextContent('€70.00');
  });

  it('regista_e_avisa_quem_chamou', async () => {
    const onRegistado = vi.fn();
    render(<RegistarPagamento reserva={RESERVA} onRegistado={onRegistado} />);
    const { metodo } = abrirFormulario();
    fireEvent.change(metodo, { target: { value: 'transfer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Registar' }));
    await waitFor(() => expect(onRegistado).toHaveBeenCalledTimes(1));
    expect(registarPagamentoManual).toHaveBeenCalledWith('r1', 70, 'transfer');
    expect(await screen.findByRole('status')).toHaveTextContent('Pagamento registado.');
  });

  it('erro_do_servidor_aparece_e_o_formulario_fica', async () => {
    registarPagamentoManual.mockRejectedValue({ response: { status: 400, data: { error: 'O valor é maior do que o que falta pagar (70.00).', code: 'AMOUNT_TOO_HIGH' } } });
    const onRegistado = vi.fn();
    render(<RegistarPagamento reserva={RESERVA} onRegistado={onRegistado} />);
    abrirFormulario();
    fireEvent.click(screen.getByRole('button', { name: 'Registar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('maior do que o que falta pagar');
    expect(onRegistado).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Valor recebido')).toBeInTheDocument();
  });

  it.each([['0'], ['-5'], ['70.01'], ['']])('valor %p nao deixa registar', (v) => {
    render(<RegistarPagamento reserva={RESERVA} onRegistado={() => {}} />);
    const { valor } = abrirFormulario();
    fireEvent.change(valor, { target: { value: v } });
    expect(screen.getByRole('button', { name: 'Registar' })).toBeDisabled();
  });

  it.each([
    ['paga', { payment_status: 'paid', amount_paid: 100 }],
    ['cancelada', { status: 'cancelled' }],
    ['reembolsada', { payment_status: 'refunded' }],
    ['sem valor', { total_price: 0, amount_paid: 0 }],
  ])('reserva %s nao mostra o botao', (_, muda) => {
    render(<RegistarPagamento reserva={{ ...RESERVA, ...muda }} onRegistado={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Registar pagamento' })).toBeNull();
  });
});

describe('Transaccoes: registar pagamento', () => {
  const TX = [
    { id: 't1', check_in: `${MES}-03`, customer_name: 'Ana Silva', units: { name: 'Tour Ilha' }, source: 'direct', payment_method: 'paypal', payment_status: 'paid', total_price: 200, amount_paid: 200 },
    { id: 't3', check_in: `${MES}-05`, customer_name: 'Carla Dias', units: { name: 'Tour Ilha' }, source: 'manual', payment_method: null, payment_status: 'pending', total_price: 80, amount_paid: 0 },
  ];

  it('so_as_reservas_por_pagar_tem_o_botao_e_depois_recarrega', async () => {
    const onPagamentoRegistado = vi.fn();
    render(<TransacoesTable transacoes={TX} currency="EUR" loading={false} onPagamentoRegistado={onPagamentoRegistado} />);
    expect(within(screen.getByText('Ana Silva').closest('tr')).queryByRole('button', { name: /Registar pagamento/ })).toBeNull();
    fireEvent.click(within(screen.getByText('Carla Dias').closest('tr')).getByRole('button', { name: /Registar pagamento/ }));
    const dialogo = await screen.findByRole('dialog');
    expect(within(dialogo).getByLabelText('Valor recebido')).toHaveValue(80);
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Registar' }));
    await waitFor(() => expect(onPagamentoRegistado).toHaveBeenCalledTimes(1));
    expect(registarPagamentoManual).toHaveBeenCalledWith('t3', 80, 'cash');
  });
});

describe('Caixa: o que ja foi recebido', () => {
  it('pagamento_parcial_em_dinheiro_conta_o_recebido_e_o_que_falta', () => {
    const TX = [
      { id: 'a', check_in: `${MES}-03`, customer_name: 'Ana', payment_method: 'cash', payment_status: 'partial', total_price: 100, amount_paid: 40 },
      { id: 'b', check_in: `${MES}-04`, customer_name: 'Bruno', payment_method: 'cash', payment_status: 'paid', total_price: 50, amount_paid: 50 },
    ];
    render(<CaixaTab transacoes={TX} currency="EUR" loading={false} />);
    const valor = (rotulo) => screen.getByText(rotulo).closest('article').querySelector('p.font-display').textContent;
    expect(valor('Confirmado')).toBe(eur(90));
    expect(valor('Por confirmar')).toBe(eur(60));
    expect(valor('Total recebido')).toBe(eur(150));
  });
});
