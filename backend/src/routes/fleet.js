const express = require('express');
const router  = express.Router();
const { listar, criar, actualizar, eliminar, getAvailability } = require('../controllers/fleetController');
const auth         = require('../middleware/auth');
const reqOp        = require('../middleware/requireOperator');
const reqOpOrStaff = require('../middleware/requireOperatorOrStaff');
const requirePlanActive = require('../middleware/requirePlanActive');

router.use(auth);
router.use(requirePlanActive);

router.get('/availability',  reqOpOrStaff, getAvailability);
router.get('/',              reqOp,        listar);
router.post('/',             reqOp,        criar);
router.put('/:id',           reqOp,        actualizar);
router.delete('/:id',        reqOp,        eliminar);

module.exports = router;
