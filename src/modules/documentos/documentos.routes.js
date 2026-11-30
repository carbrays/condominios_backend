const express = require('express');
const router = express.Router();
const documentosController = require('./documentos.controller');
const { authenticateJWT } = require('../../middlewares/auth.middleware');
const { requireTenant } = require('../../middlewares/tenant.middleware');
const { upload, handleUploadError } = require('../../middlewares/upload.middleware');

router.use(authenticateJWT);
router.use(requireTenant);

router.get('/', documentosController.listar);
router.post('/', upload.single('archivo'), handleUploadError, documentosController.create);
router.get('/:id/archivo', documentosController.descargarArchivo);
router.delete('/:id', documentosController.delete);

module.exports = router;
