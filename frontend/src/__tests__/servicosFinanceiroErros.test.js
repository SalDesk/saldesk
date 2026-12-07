/* Os servicos do Financeiro deixam o erro chegar ao ecra: antes uma falha virava "sem despesas" ou
   gravava "comissao paga" so no browser (o servidor ficava pendente). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import api from '../services/api';
import { listExpenses, getSalaryConfig, getSalaryPayments, getObligations } from '../services/expensesService';
import { listSellerCommissions, markCommissionPaid } from '../services/sellerService';

vi.mock('../services/api', () => ({ default: { get: vi.fn(), put: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

const FALHA = { response: { status: 500, data: { error: 'Erro interno' } } };
afterEach(() => { vi.clearAllMocks(); localStorage.clear(); });

describe('expensesService', () => {
  it.each([
    ['listExpenses', listExpenses], ['getSalaryConfig', getSalaryConfig],
    ['getSalaryPayments', getSalaryPayments], ['getObligations', getObligations],
  ])('%s rejeita quando o servidor falha', async (_, fn) => {
    api.get.mockRejectedValue(FALHA);
    await expect(fn()).rejects.toBe(FALHA);
  });
});

describe('sellerService', () => {
  it('listar comissoes rejeita quando o servidor falha', async () => {
    api.get.mockRejectedValue(FALHA);
    await expect(listSellerCommissions('s1')).rejects.toBe(FALHA);
  });

  it('marcar paga rejeita e nao grava nada no browser', async () => {
    api.put.mockRejectedValue(FALHA);
    await expect(markCommissionPaid('c1')).rejects.toBe(FALHA);
    expect(localStorage.getItem('saldesk_seller_commissions_v1')).toBeNull();
  });
});
