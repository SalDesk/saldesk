const express = require('express');
const { supabaseAdmin } = require('../config/supabase');
const { frontendBase } = require('../utils/urls');
const { parseUnitMeta, diasLivresDoMes } = require('../helpers/bookingHelpers');
const { servicoVisivel, formatarOperador, formatarServico, modosDoServico } = require('../helpers/catalogoFormato');
const { requireCatalogKey, limiteCatalogo } = require('../middleware/requireCatalogKey');

/* API de catalogo para sites proprios dos operadores (so leitura). Documentacao publica em
   saldesk.cv/api. A reserva e o pagamento continuam na pagina do servico (booking_url/widget_url).
   Nao conta visitas (page_views): so as visitas que chegam pelos links contam, na pagina de reservas. */
const router = express.Router();

router.use(requireCatalogKey);
router.use(limiteCatalogo);

const CAMPOS_UNIDADE = 'id, name, description, unit_type, base_price, price_unit, duration_minutes, capacity, images, languages_offered, lat, lng, updated_at';

const naoEncontrado = (res) => res.status(404).json({ error: 'Serviço não encontrado.', code: 'NOT_FOUND' });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function lerServico(operador, id) {
  /* id que nao e uuid: 404 sem ir a BD (o Postgres responderia com erro 22P02) */
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  const { data, error } = await supabaseAdmin
    .from('units')
    .select(CAMPOS_UNIDADE)
    .eq('id', id)
    .eq('operator_id', operador.id)
    .eq('status', 'active')
    .maybeSingle();
  if (error) throw error;
  if (!data || !servicoVisivel(data, operador.operator_type)) return null;
  return data;
}

router.get('/operator', (req, res) => {
  res.json({ data: formatarOperador(req.catalogOperator, frontendBase()) });
});

router.get('/services', async (req, res, next) => {
  try {
    const operador = req.catalogOperator;
    const { data, error } = await supabaseAdmin
      .from('units')
      .select(CAMPOS_UNIDADE)
      .eq('operator_id', operador.id)
      .eq('status', 'active')
      .order('name');
    if (error) throw error;
    const base = frontendBase();
    const servicos = (data || [])
      .filter((u) => servicoVisivel(u, operador.operator_type))
      .map((u) => formatarServico(u, operador, base));
    return res.json({ data: servicos });
  } catch (err) {
    return next(err);
  }
});

router.get('/services/:id', async (req, res, next) => {
  try {
    const unidade = await lerServico(req.catalogOperator, req.params.id);
    if (!unidade) return naoEncontrado(res);
    return res.json({ data: formatarServico(unidade, req.catalogOperator, frontendBase()) });
  } catch (err) {
    return next(err);
  }
});

/* Dias com lugar num mes, so para actividades (as mesmas regras de getAvailabilityMonth). */
router.get('/services/:id/availability', async (req, res, next) => {
  try {
    const operador = req.catalogOperator;
    if (operador.operator_type !== 'activity') {
      return res.status(422).json({ error: 'A disponibilidade só existe para actividades.', code: 'AVAILABILITY_NOT_SUPPORTED' });
    }
    const { month } = req.query;
    if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return res.status(400).json({ error: 'Mês inválido (YYYY-MM).', code: 'INVALID_MONTH' });
    }
    const unidade = await lerServico(operador, req.params.id);
    if (!unidade) return naoEncontrado(res);

    const meta = parseUnitMeta(unidade);
    const modos = modosDoServico(meta);
    const modo = req.query.mode === undefined || req.query.mode === '' ? modos[0] : req.query.mode;
    if (!modos.includes(modo)) {
      return res.status(400).json({ error: 'Este serviço não tem esse modo.', code: 'INVALID_MODE' });
    }
    const paxN = parseInt(req.query.pax, 10);
    const pax = Number.isInteger(paxN) && paxN >= 1 ? paxN : 1;

    const resultado = await diasLivresDoMes(supabaseAdmin, unidade, meta, {
      month, pax, mode: modo === 'private' ? 'private' : 'per_person', agora: new Date(),
    });
    const dias = Object.keys((resultado && resultado.days) || {})
      .filter((d) => resultado.days[d])
      .sort();
    return res.json({ data: { month, days: dias } });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
