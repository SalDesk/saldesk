const express = require('express');
const router = express.Router();
const { listar, criar, actualizar, eliminar } = require('../controllers/pickupPointsController');
const authMiddleware = require('../middleware/auth');
const requireOperatorOrStaff = require('../middleware/requireOperatorOrStaff');
const requirePlanActive = require('../middleware/requirePlanActive');

router.use(authMiddleware);
router.use(requireOperatorOrStaff);
router.use(requirePlanActive);

router.get('/', listar);
router.post('/', criar);
router.put('/:id', actualizar);
router.delete('/:id', eliminar);

module.exports = router;
