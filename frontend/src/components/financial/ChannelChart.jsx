import { PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { useT } from '../../i18n';
import DicaGrafico from './DicaGrafico';

/* Canais das plataformas: nomes de marca, iguais em todas as linguas */
const MARCAS = {
  booking_com:  'Booking.com',
  airbnb:       'Airbnb',
  viator:       'Viator',
  getyourguide: 'GetYourGuide',
};
/* Rotulo de um canal: directa e manual traduzem-se, as marcas nao, o resto mostra-se tal e qual */
function rotuloCanal(source, t) {
  if (source === 'direct' || source === 'public') return t('financial.sources.direct');
  if (source === 'admin' || source === 'manual') return t('financial.sources.manual');
  if (source === 'table_orders') return t('financial.sources.tableOrders');
  return MARCAS[source] || source;
}

/* Fatias em tons de oceano, areia e neutros (a legenda traz o nome de cada canal) */
const COLORS = ['var(--ocean-500)','var(--sand-500)','var(--ocean-300)','var(--n400)','var(--ocean-700)','var(--sand-400)','var(--ocean-100)','var(--n300)'];

const CustomTooltip = ({ active, payload }) => {
  const t = useT();
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <DicaGrafico>
      <p className="font-bold text-n-800 mb-1">{d.name}</p>
      <p className="text-n-600">{d.pedidos ? t('financial.ordersCount', { n: d.num_reservas }) : t('financial.bookingsCount', { n: d.num_reservas })}</p>
      <p className="font-mono tabular-nums text-ocean-900 font-semibold">€{Number(d.receita).toFixed(2)}</p>
    </DicaGrafico>
  );
};

export default function ChannelChart({ data }) {
  const t = useT();
  if (!data?.length) {
    return (
      <div className="flex items-center justify-center h-48 text-n-500 text-sm font-body">
        {t('financial.noData')}
      </div>
    );
  }

  /* Cada fatia mede-se pelas reservas (num_reservas); a dos pedidos a mesa (0 reservas) mede-se pelos
     pedidos, que ficam no mesmo campo com pedidos: true */
  const consolidated = data.reduce((acc, d) => {
    const label = rotuloCanal(d.source, t);
    const pedidos = d.source === 'table_orders';
    const num = Number(pedidos ? d.num_pedidos : d.num_reservas) || 0;
    const ex = acc.find((x) => x.name === label);
    if (ex) {
      ex.num_reservas += num;
      ex.receita = Number(ex.receita) + Number(d.receita);
    } else {
      acc.push({ name: label, num_reservas: num, receita: Number(d.receita), ...(pedidos ? { pedidos: true } : {}) });
    }
    return acc;
  }, []);

  return (
    <ResponsiveContainer width="100%" height={220}>
      <PieChart>
        <Pie
          data={consolidated}
          dataKey="num_reservas"
          nameKey="name"
          cx="50%"
          cy="50%"
          outerRadius={80}
          innerRadius={45}
          paddingAngle={2}
        >
          {consolidated.map((_, i) => (
            <Cell key={i} fill={COLORS[i % COLORS.length]} />
          ))}
        </Pie>
        <Tooltip content={<CustomTooltip />} />
        <Legend
          iconType="circle"
          iconSize={8}
          formatter={(v) => <span className="text-xs font-body text-n-700">{v}</span>}
        />
      </PieChart>
    </ResponsiveContainer>
  );
}
