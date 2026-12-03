const express = require('express');
const router  = express.Router();
const { criar, listarDaReserva, cancelar } = require('../controllers/partnerBookingsController');
const auth  = require('../middleware/auth');
const reqOp = require('../middleware/requireOperator');
const requirePlanActive = require('../middleware/requirePlanActive');

router.use(auth);
router.use(reqOp);
router.use(requirePlanActive);

router.get('/',  listarDaReserva);
router.post('/', criar);
router.post('/:id/cancel', cancelar);

module.exports = router;
