const express = require('express');
const router = express.Router();
const { listar, criar, actualizar, eliminar, getLogs, listarLogs } = require('../controllers/automationsController');
const authMiddleware = require('../middleware/auth');
const requireOperator = require('../middleware/requireOperator');
const requirePlanActive = require('../middleware/requirePlanActive');

router.use(authMiddleware);
router.use(requireOperator);
router.use(requirePlanActive);

router.get('/', listar);
router.get('/logs', listarLogs);
router.post('/', criar);
router.put('/:id', actualizar);
router.delete('/:id', eliminar);
router.get('/:id/logs', getLogs);

module.exports = router;
