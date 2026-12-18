const express = require('express');
const multer  = require('multer');
const router = express.Router();
const {
  listar, obter, criar, actualizar, segmentos, origens, exportCsv, importarCsv, enviarEmailCliente,
} = require('../controllers/customersController');
const { emailClienteLimiter } = require('../middleware/rateLimiters');
const authMiddleware = require('../middleware/auth');
const requireOperatorOrStaff = require('../middleware/requireOperatorOrStaff');
const requirePlanActive = require('../middleware/requirePlanActive');

const upload = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'text/csv' || file.originalname?.toLowerCase().endsWith('.csv')) {
      cb(null, true);
    } else {
      cb(Object.assign(new Error('Formato inválido. Use um ficheiro .csv.'), { status: 400 }));
    }
  },
});

router.use(authMiddleware);
router.use(requireOperatorOrStaff);
router.use(requirePlanActive);

/* Rotas literais primeiro -- "/:id" abaixo apanharia "/import" etc. */
router.get('/segments', segmentos);
router.get('/origins',  origens);
router.get('/export',   exportCsv);
router.post('/import',  upload.single('file'), importarCsv);

router.get('/',    listar);
router.post('/',   criar);
router.get('/:id', obter);
router.put('/:id', actualizar);
router.post('/:id/email', emailClienteLimiter, enviarEmailCliente);

/* Erros desta rota: os do upload do CSV (multer: tamanho/formato) tem mensagem propria;
   os outros (ex. uma pesquisa que falha) respondiam "Erro no upload." -- agora uma mensagem
   geral, e o detalhe fica no registo do servidor. */
function erroClientes(err, _req, res, _next) {
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'Ficheiro demasiado grande. Máximo 5MB.', code: 'FILE_TOO_LARGE' });
  }
  if (err.message?.includes('Formato')) {
    return res.status(400).json({ error: err.message, code: 'INVALID_FORMAT' });
  }
  if (err.name === 'MulterError') {
    return res.status(400).json({ error: 'Erro no upload.', code: 'UPLOAD_ERROR' });
  }
  console.error('[customers]', err.message);
  return res.status(500).json({ error: 'Ocorreu um erro. Tente de novo.', code: 'INTERNAL_ERROR' });
}
router.use(erroClientes);

module.exports = router;
module.exports.erroClientes = erroClientes;
