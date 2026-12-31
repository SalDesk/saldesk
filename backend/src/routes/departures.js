const express = require('express');
const router = express.Router();
const { listar, mudar } = require('../controllers/departuresController');
const authMiddleware = require('../middleware/auth');
const requireOperatorOrStaff = require('../middleware/requireOperatorOrStaff');
const requirePlanActive = require('../middleware/requirePlanActive');

router.use(authMiddleware);
router.use(requireOperatorOrStaff);
router.use(requirePlanActive);

router.get('/', listar);
router.patch('/', mudar);

module.exports = router;
