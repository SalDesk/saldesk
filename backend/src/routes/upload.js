/**
 * SalDesk — Image Upload Route
 * POST /api/v1/upload/image
 *
 * Dependencies (install in backend):
 *   npm install multer sharp
 */

const express  = require('express');
const multer   = require('multer');
const sharp    = require('sharp');
const path     = require('path');
const fs       = require('fs');
const authMiddleware = require('../middleware/auth');

const router = express.Router();

/* ── Constants ── */
const UPLOADS_DIR    = process.env.UPLOADS_DIR || '/var/www/saldesk/uploads';
const MAX_FILE_SIZE  = 5 * 1024 * 1024;  // 5MB
const ALLOWED_MIMES  = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_WIDTH      = 2000;
const THUMB_WIDTH    = 400;
const WEBP_QUALITY   = 85;
const THUMB_QUALITY  = 80;

/* ── Multer — memory storage (we process with sharp before writing) ── */
const upload = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: MAX_FILE_SIZE },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIMES.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(Object.assign(new Error('Formato inválido. Use JPG, PNG ou WebP.'), { status: 400 }));
    }
  },
});

/* ── POST /upload/image ── */
router.post('/image', authMiddleware, upload.single('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'Nenhum ficheiro recebido.' });
    }

    /* O tipo vem do browser; so o conteudo diz se e mesmo uma imagem */
    const formato = await sharp(req.file.buffer).metadata().then((m) => m.format).catch(() => null);
    if (!['jpeg', 'png', 'webp'].includes(formato)) {
      return res.status(400).json({ success: false, error: 'Formato inválido. Use JPG, PNG ou WebP.' });
    }

    /* Operador OU viajante -- ambos autenticados pelo mesmo authMiddleware
       (que ja resolve req.operator/req.staff/req.traveler pelo discriminador
       existente), so muda a subpasta onde o ficheiro fica. */
    const operatorId = req.operator?.id || req.user?.operator_id;
    const travelerId = req.traveler?.id;
    if (!operatorId && !travelerId) {
      return res.status(401).json({ success: false, error: 'Utilizador não identificado.' });
    }
    const namespace = operatorId ? 'operators' : 'travelers';
    const ownerId   = operatorId || travelerId;

    const ownerDir = path.join(UPLOADS_DIR, namespace, ownerId);
    const thumbDir = path.join(ownerDir, 'thumbnails');
    fs.mkdirSync(ownerDir, { recursive: true });
    fs.mkdirSync(thumbDir, { recursive: true });

    const timestamp = Date.now();
    const filename  = `${timestamp}.webp`;
    const thumbname = `${timestamp}_thumb.webp`;

    /* Main image — resize to max width, convert to WebP */
    await sharp(req.file.buffer)
      .resize({ width: MAX_WIDTH, withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toFile(path.join(ownerDir, filename));

    /* Thumbnail — 400px width */
    await sharp(req.file.buffer)
      .resize({ width: THUMB_WIDTH, withoutEnlargement: true })
      .webp({ quality: THUMB_QUALITY })
      .toFile(path.join(thumbDir, thumbname));

    const baseUrl = process.env.API_URL || 'https://api.saldesk.cv';
    const url      = `${baseUrl}/uploads/${namespace}/${ownerId}/${filename}`;
    const thumbUrl = `${baseUrl}/uploads/${namespace}/${ownerId}/thumbnails/${thumbname}`;

    return res.json({
      success: true,
      data: { url, thumbnail_url: thumbUrl },
    });

  } catch (err) {
    console.error('[upload] Error:', err);
    if (err.status === 400) {
      return res.status(400).json({ success: false, error: err.message });
    }
    return res.status(500).json({ success: false, error: 'Erro ao processar imagem.' });
  }
});

/* ── Error handler for multer ── */
router.use((err, _req, res, _next) => {
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ success: false, error: 'Ficheiro demasiado grande. Máximo 5MB.' });
  }
  if (err.message?.includes('Formato')) {
    return res.status(400).json({ success: false, error: err.message });
  }
  return res.status(500).json({ success: false, error: 'Erro no upload.' });
});

module.exports = router;
