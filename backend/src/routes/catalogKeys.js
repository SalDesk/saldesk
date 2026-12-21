const express = require('express');
const { supabaseAdmin } = require('../config/supabase');
const auth = require('../middleware/auth');
const requireOperator = require('../middleware/requireOperator');
const requirePlanActive = require('../middleware/requirePlanActive');
const requirePlano = require('../middleware/requirePlano');
const { gerarChave, hashChave, ultimos4 } = require('../helpers/chaveCatalogo');

/* Chave da API de catalogo, gerida na pagina Integracoes (planos Pro e Business). So o dono da
   conta: requireOperator exige req.operator, que fica vazio nas sessoes de colaboradores.
   A chave em claro so sai na resposta de POST; na BD fica o hash e os ultimos 4 caracteres. */
const router = express.Router();

router.use(auth);
router.use(requireOperator);
router.use(requirePlanActive);
router.use(requirePlano('pro'));

router.get('/', async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('operator_api_keys')
      .select('key_last4, created_at, last_used_at')
      .eq('operator_id', req.operator.id)
      .maybeSingle();
    if (error) throw error;
    return res.json({
      data: {
        exists: !!data,
        last4: data ? data.key_last4 : null,
        created_at: data ? data.created_at : null,
        last_used_at: data ? data.last_used_at : null,
      },
    });
  } catch (err) {
    return next(err);
  }
});

/* Cria ou substitui numa so escrita (indice unico em operator_id): a chave anterior deixa de
   funcionar, e dois cliques seguidos nao dao erro (fica a ultima). */
router.post('/', async (req, res, next) => {
  try {
    const chave = gerarChave();
    const { data, error } = await supabaseAdmin
      .from('operator_api_keys')
      .upsert({
        operator_id: req.operator.id,
        key_hash: hashChave(chave),
        key_last4: ultimos4(chave),
        created_at: new Date().toISOString(),
        last_used_at: null,
      }, { onConflict: 'operator_id' })
      .select('key_last4, created_at')
      .single();
    if (error) throw error;
    return res.status(201).json({ data: { key: chave, last4: data.key_last4, created_at: data.created_at } });
  } catch (err) {
    return next(err);
  }
});

router.delete('/', async (req, res, next) => {
  try {
    const { error } = await supabaseAdmin
      .from('operator_api_keys')
      .delete()
      .eq('operator_id', req.operator.id);
    if (error) throw error;
    return res.json({ data: { deleted: true } });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
