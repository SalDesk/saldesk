/* Pontos que tinham ficado por fazer na verificacao: link/widget com o plano parado, perguntas
   frequentes incompletas, mes gratis guardado de quem paga por PayPal, registo (endereco e moeda) e
   o preco ao editar uma reserva pedido uma vez em vez de a cada tecla. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Marketing from '../pages/Marketing';
import PerfilPublicoTab from '../pages/settings/PerfilPublicoTab';
import FacturacaoTab from '../pages/settings/FacturacaoTab';
import OnboardingWizard from '../components/onboarding/OnboardingWizard';
import ReservationForm from '../components/reservations/ReservationForm';
import useAuthStore from '../store/authStore';
import useUiStore from '../store/uiStore';
import { getBookingLink, getMarketingStats, getWidgetCode, getQrCode, getReferrals } from '../services/marketingService';
import { getBillingHistory } from '../services/billingService';
import { createOperator, updateOperator } from '../services/authService';
import { quoteReservation } from '../services/reservationsService';
import { formatarData } from '../utils/formatoLingua';
import api from '../services/api';

vi.mock('../services/api', () => ({ default: { get: vi.fn() } }));
vi.mock('../services/authService', () => ({ createOperator: vi.fn(), updateOperator: vi.fn() }));
vi.mock('../services/islandsService', () => ({ listIslands: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/unitsService', () => ({ listUnits: vi.fn().mockResolvedValue([]) }));
vi.mock('../services/fleetService', () => ({ getFleetAvailability: vi.fn(() => new Promise(() => {})) }));
vi.mock('../services/reservationsService', () => ({ quoteReservation: vi.fn() }));
vi.mock('../services/billingService', () => ({
  getBillingHistory: vi.fn(), createSubscription: vi.fn(), cancelSubscription: vi.fn(), createSispCheckout: vi.fn(),
}));
vi.mock('../services/marketingService', () => ({
  getBookingLink: vi.fn(), getMarketingStats: vi.fn(), getWidgetCode: vi.fn(), getQrCode: vi.fn(), getReferrals: vi.fn(),
}));
vi.mock('../components/shared/ImageUploader', () => ({ default: () => null }));

const DIA = 86400000;
const emDias = (n) => new Date(Date.now() + n * DIA).toISOString();
const comRota = (el) => render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>{el}</MemoryRouter>);
const AVISO = /Reservas online fechadas/;
const entrar = (extra) => useAuthStore.setState({ token: 'tok', user: { id: 'u1' }, operator: { id: 'op1', slug: 'demo', name: 'Sal Aventura', plan: 'pro', plan_status: 'active', ...extra } });

beforeEach(() => {
  useUiStore.setState({ lang: 'pt' });
  URL.createObjectURL = vi.fn(() => 'blob:qr');
  URL.revokeObjectURL = vi.fn();
  api.get.mockReset().mockResolvedValue({ data: {} });
  updateOperator.mockReset().mockImplementation(async (d) => ({ id: 'op1', slug: 'sal-kite', ...d }));
  createOperator.mockReset().mockImplementation(async (d) => ({ id: 'op1', ...d, slug: 'sal-kite' }));
  getBillingHistory.mockReset().mockResolvedValue([]);
  getBookingLink.mockReset().mockResolvedValue({ url: 'https://app.saldesk.cv/book/demo' });
  getMarketingStats.mockReset().mockResolvedValue({});
  getWidgetCode.mockReset().mockResolvedValue({ html: '<iframe></iframe>' });
  getQrCode.mockReset().mockResolvedValue(new Blob(['png']));
  getReferrals.mockReset().mockResolvedValue({ referred: [], total: 0, convertidos: 0 });
  quoteReservation.mockReset();
});
afterEach(() => { vi.useRealTimers(); cleanup(); useAuthStore.setState({ token: null, user: null, operator: null }); });

describe('link e widget com o plano parado', () => {
  it.each([
    ['avaliacao terminada', { plan_status: 'trial', trial_ends_at: emDias(-1) }],
    ['periodo pago terminado', { plan_paid_until: emDias(-10) }],
    ['conta suspensa', { plan_status: 'suspended' }],
    ['cancelada e terminada', { plan_status: 'cancelled', plan_paid_until: emDias(-1) }],
  ])('%s: o Marketing diz que as reservas estao fechadas', async (_n, extra) => {
    entrar(extra);
    render(<Marketing />);
    await act(async () => {});
    expect(screen.getByText(AVISO)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver planos' })).toHaveAttribute('href', '/definicoes?tab=facturacao');
  });
  it.each([
    ['activa', {}],
    ['avaliacao a decorrer', { plan_status: 'trial', trial_ends_at: emDias(5) }],
    ['avaliacao terminada mas com periodo pago (mes gratis)', { plan_status: 'trial', trial_ends_at: emDias(-1), plan_paid_until: emDias(20) }],
    ['cancelada com periodo pago', { plan_status: 'cancelled', plan_paid_until: emDias(5) }],
  ])('%s: sem aviso', async (_n, extra) => {
    entrar(extra);
    render(<Marketing />);
    await act(async () => {});
    expect(screen.queryByText(AVISO)).not.toBeInTheDocument();
  });
  it('no separador do widget nao manda recarregar a pagina: o codigo volta com o plano', async () => {
    entrar({ plan_status: 'suspended' });
    getWidgetCode.mockRejectedValue(new Error('402'));
    render(<Marketing />);
    await act(async () => {});
    fireEvent.click(screen.getAllByText('Widget').find((e) => e.closest('button')).closest('button'));
    expect(screen.getByText('O código do widget volta a aparecer quando renovar o plano.')).toBeInTheDocument();
  });
  it('nas Definicoes tambem avisa, e o link nao fica em "..."', async () => {
    entrar({ plan_status: 'suspended' });
    api.get.mockRejectedValue(new Error('402'));
    comRota(<PerfilPublicoTab operator={{ id: 'op1', slug: 'demo' }} />);
    await act(async () => {});
    expect(screen.getByText(AVISO)).toBeInTheDocument();
    expect(screen.getByText(`${window.location.origin}/book/demo`)).toBeInTheDocument();
  });
});

describe('perguntas frequentes', () => {
  const ERRO = 'Cada pergunta precisa da resposta na mesma língua.';
  const abrir = async () => {
    entrar();
    comRota(<PerfilPublicoTab operator={{ id: 'op1', slug: 'demo' }} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: /Adicionar pergunta/ }));
  };
  const escrever = (nome, value) => fireEvent.change(screen.getByRole('textbox', { name: nome }), { target: { value } });
  it('pergunta sem resposta: avisa e nao grava', async () => {
    await abrir();
    escrever(/Pergunta 1.*PT|Pergunta 1.*português/i, 'Levam almoço?');
    expect(screen.getByText(ERRO)).toBeInTheDocument();
    fireEvent.submit(document.querySelector('form'));
    await act(async () => {});
    expect(updateOperator).not.toHaveBeenCalled();
  });
  it('resposta sem pergunta tambem avisa (antes desaparecia ao gravar)', async () => {
    await abrir();
    escrever(/Resposta 1.*PT|Resposta 1.*português/i, 'Sim.');
    expect(screen.getByText(ERRO)).toBeInTheDocument();
  });
  it('completa: grava', async () => {
    await abrir();
    escrever(/Pergunta 1.*PT|Pergunta 1.*português/i, 'Levam almoço?');
    escrever(/Resposta 1.*PT|Resposta 1.*português/i, 'Sim.');
    expect(screen.queryByText(ERRO)).not.toBeInTheDocument();
    fireEvent.submit(document.querySelector('form'));
    await waitFor(() => expect(updateOperator).toHaveBeenCalled());
    expect(updateOperator.mock.calls[0][0].custom_faqs).toEqual([{ question_pt: 'Levam almoço?', question_en: '', answer_pt: 'Sim.', answer_en: '' }]);
  });
});

describe('Facturacao: mes gratis de quem paga por PayPal', () => {
  it('mostra a data real da proxima cobranca e os dias guardados', async () => {
    entrar({ paypal_subscription_id: 'S1', plan_paid_until: emDias(50) });
    const ultimo = new Date(Date.now() - 10 * DIA);
    getBillingHistory.mockResolvedValue([{ id: 'p1', gateway: 'paypal', status: 'completed', plan: 'pro', amount_eur: 69, created_at: ultimo.toISOString(), completed_at: ultimo.toISOString() }]);
    render(<FacturacaoTab />);
    await act(async () => {});
    const proxima = new Date(ultimo); proxima.setMonth(proxima.getMonth() + 1);
    expect(screen.getByText(`Renova automaticamente a ${formatarData(proxima)}`)).toBeInTheDocument();
    expect(screen.getByText(/dias grátis guardados/)).toBeInTheDocument();
  });
  it('sem dias a mais fica como antes', async () => {
    const fim = emDias(20);
    entrar({ paypal_subscription_id: 'S1', plan_paid_until: fim });
    getBillingHistory.mockResolvedValue([{ id: 'p1', gateway: 'paypal', status: 'completed', plan: 'pro', amount_eur: 69, created_at: emDias(-10), completed_at: emDias(-10) }]);
    render(<FacturacaoTab />);
    await act(async () => {});
    expect(screen.getByText(`Renova automaticamente a ${formatarData(new Date(fim))}`)).toBeInTheDocument();
    expect(screen.queryByText(/dias grátis guardados/)).not.toBeInTheDocument();
  });
});

describe('registo', () => {
  it('mostra o endereco criado pelo servidor e nao oferece dolares', async () => {
    useAuthStore.setState({ token: 'tok', user: { id: 'u1' }, operator: null });
    comRota(<OnboardingWizard />);
    await act(async () => {});
    fireEvent.click(screen.getByText('Hotel / Pensão'));
    const seguinte = () => fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    seguinte();
    fireEvent.change(await screen.findByPlaceholderText('Ex: Sal Kite Center'), { target: { value: 'Sal Kite' } });
    seguinte();
    await waitFor(() => expect(createOperator).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByPlaceholderText('Ex: Sal Kite Center')).not.toBeInTheDocument());
    seguinte();
    expect(await screen.findByDisplayValue('sal-kite')).toBeInTheDocument();
    expect(document.querySelector('option[value="CVE"]')).not.toBeNull();
    expect(document.querySelector('option[value="USD"]')).toBeNull();
  });
});

describe('editar reserva: preco', () => {
  it('escrever depressa pede o preco uma vez, com o ultimo valor', async () => {
    vi.useFakeTimers();
    quoteReservation.mockResolvedValue({ anterior: 80, novo: 160, recalculado: true, motivo: null });
    const reserva = { id: 'r1', unit_id: 't1', check_in: '2026-12-20', check_out: '2026-12-20', guests: 2, customer_name: 'Ana', customer_email: 'a@b.cv', start_time: null, notes: '' };
    render(<ReservationForm reservation={reserva} units={[{ id: 't1', name: 'Tour', base_price: 40 }]} operatorType="activity" onSave={vi.fn()} onCancel={vi.fn()} />);
    const pessoas = screen.getByLabelText('Hóspedes');
    ['1', '12', '123', '12'].forEach((value) => fireEvent.change(pessoas, { target: { value } }));
    expect(quoteReservation).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(quoteReservation).toHaveBeenCalledTimes(1);
    expect(quoteReservation.mock.calls[0][1].guests).toBe(12);
  });
});
