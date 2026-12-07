import api from './api';

/* ── Commission CRUD ──
   Sem copia local: antes uma falha do servidor gravava "paga" so no browser (e o servidor ficava
   pendente); agora o erro chega a quem chama e o painel mostra-o. */

export async function listSellerCommissions(sellerId) {
  const { data } = await api.get(`/seller-commissions?seller_id=${sellerId}`);
  return data.data || [];
}

export async function markCommissionPaid(commissionId, notes = '') {
  const { data } = await api.put(`/seller-commissions/${commissionId}`, {
    status: 'paid', paid_at: new Date().toISOString(), notes,
  });
  return data.data;
}

/* ── Seller metadata (commission %, zone, tour_ids) ── */

export function getSellerMeta(sellerId) {
  try { return JSON.parse(localStorage.getItem(SELLER_META_KEY(sellerId)) || '{}'); }
  catch { return {}; }
}

export function saveSellerMeta(sellerId, meta) {
  localStorage.setItem(SELLER_META_KEY(sellerId), JSON.stringify(meta));
}

export function getSellerCommissionPct(sellerId, globalDefault = 10) {
  const meta = getSellerMeta(sellerId);
  return meta.commission_pct ?? globalDefault;
}
