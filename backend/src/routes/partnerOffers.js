const express = require('express');
const router  = express.Router();
const { obterOferta, guardarOferta, disponiveis } = require('../controllers/partnerOffersController');
const auth  = require('../middleware/auth');
const reqOp = require('../middleware/requireOperator');
const requirePlanActive = require('../middleware/requirePlanActive');

router.use(auth);
router.use(reqOp);
router.use(requirePlanActive);

// "available" antes de qualquer rota com parametro.
router.get('/available',      disponiveis);
router.get('/unit/:unitId',   obterOferta);
router.put('/unit/:unitId',   guardarOferta);

module.exports = router;
