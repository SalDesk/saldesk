import { useState } from 'react';
import { Banknote } from 'lucide-react';
import Button from '../ui/Button';
import Input, { Select } from '../ui/Input';
import { registarPagamentoManual } from '../../services/paymentsService';
import { mensagemErro } from '../../utils/mensagemErro';
import { useLingua } from '../../utils/formatoLingua';
import { eurosDecimais } from '../../pages/reservations/shared';
import { rotuloMetodo } from '../../pages/financial/shared';
import { useT } from '../../i18n';

const METODOS = ['cash', 'transfer'];

/* O que falta pagar numa reserva, ao centimo */
export function emFalta(reserva) {
  const total = Number(reserva?.total_price) || 0;
  const pago = Number(reserva?.amount_paid) || 0;
  return Math.max(0, Math.round((total - pago) * 100) / 100);
}

/* So reservas activas com valor por pagar recebem pagamentos manuais */
export function podeReceberPagamento(reserva) {
  if (!reserva) return false;
  if (reserva.status === 'cancelled') return false;
  if (reserva.payment_status === 'paid' || reserva.payment_status === 'refunded') return false;
  return emFalta(reserva) > 0;
}

/* Botao "Registar pagamento" que abre um pequeno formulario (valor + metodo). aberto: comeca ja
   aberto (dentro de um dialogo); onRegistado(reservaActualizada) depois de gravar. */
export default function RegistarPagamento({ reserva, onRegistado, aberto = false, onCancelar }) {
  const t = useT();
  const lang = useLingua();
  const falta = emFalta(reserva);
  const [mostrar, setMostrar] = useState(aberto);
  const [valor, setValor] = useState(String(falta));
  const [metodo, setMetodo] = useState('cash');
  const [aGravar, setAGravar] = useState(false);
  const [erro, setErro] = useState('');
  const [feito, setFeito] = useState(false);

  if (feito) {
    return <p role="status" className="text-sm font-body text-[var(--success)]">{t('reservations.manualPayment.done')}</p>;
  }
  if (!podeReceberPagamento(reserva)) return null;

  const n = Number(valor);
  const valido = valor !== '' && Number.isFinite(n) && n > 0 && n <= falta + 0.005;

  function cancelar() {
    setMostrar(false);
    setErro('');
    setValor(String(falta));
    if (onCancelar) onCancelar();
  }

  async function gravar(e) {
    e.preventDefault();
    if (!valido || aGravar) return;
    setAGravar(true);
    setErro('');
    try {
      const actualizada = await registarPagamentoManual(reserva.id, n, metodo);
      setFeito(true);
      if (onRegistado) onRegistado(actualizada);
    } catch (err) {
      setErro(mensagemErro(err, t, t('errors.generic')));
    } finally {
      setAGravar(false);
    }
  }

  if (!mostrar) {
    return (
      <Button type="button" variant="secondary" size="sm" onClick={() => setMostrar(true)}>
        <Banknote size={14} strokeWidth={1.75} />
        {t('reservations.manualPayment.open')}
      </Button>
    );
  }

  return (
    <form onSubmit={gravar} className="space-y-3 rounded-[14px] border border-n-200 p-4">
      <p className="text-xs font-body text-n-600">
        {t('reservations.manualPayment.remaining', { valor: eurosDecimais(falta, lang) })}
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input
          label={t('reservations.manualPayment.amount')}
          aria-label={t('reservations.manualPayment.amount')}
          type="number" min="0.01" step="0.01" max={falta}
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          required
        />
        <Select
          label={t('reservations.manualPayment.method')}
          aria-label={t('reservations.manualPayment.method')}
          value={metodo}
          onChange={(e) => setMetodo(e.target.value)}
        >
          {METODOS.map((m) => <option key={m} value={m}>{rotuloMetodo(m, t)}</option>)}
        </Select>
      </div>
      {erro && <p role="alert" className="text-sm font-body text-error">{erro}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={cancelar}>{t('common.cancel')}</Button>
        <Button type="submit" variant="confirm" size="sm" disabled={!valido || aGravar} loading={aGravar}>
          {t('reservations.manualPayment.submit')}
        </Button>
      </div>
    </form>
  );
}
