const express = require('express');
const router = express.Router();
const { reservasController } = require('./reservas.service');
const { authenticateJWT } = require('../../middlewares/auth.middleware');
const { requireTenant } = require('../../middlewares/tenant.middleware');
const { requirePermission } = require('../../middlewares/permission.middleware');
const { upload, handleUploadError } = require('../../middlewares/upload.middleware');

router.use(authenticateJWT);
router.use(requireTenant);

router.get('/reglas', requirePermission('RESERVA_VER'), reservasController.getReglas);
router.put('/reglas', requirePermission('CONDOMINIO_EDITAR'), reservasController.updateReglas);
router.get('/mis-unidades', requirePermission('RESERVA_VER'), reservasController.getMisUnidades);

router.get('/areas', reservasController.getAreasComunes);
router.post('/areas', requirePermission('CONDOMINIO_EDITAR'), upload.single('foto'), handleUploadError, reservasController.createAreaComun);
router.put('/areas/:id', requirePermission('CONDOMINIO_EDITAR'), upload.single('foto'), handleUploadError, reservasController.updateAreaComun);
router.delete('/areas/:id', requirePermission('CONDOMINIO_EDITAR'), reservasController.deleteAreaComun);

router.get('/', requirePermission('RESERVA_VER'), reservasController.listar);
router.post('/', requirePermission('RESERVA_CREAR'), upload.single('comprobante'), handleUploadError, reservasController.crear);
router.post('/:id/comprobante', requirePermission('RESERVA_CREAR'), upload.single('comprobante'), handleUploadError, reservasController.subirComprobante);
router.patch('/:id/validar-pago', requirePermission('PAGO_VALIDAR'), reservasController.validarPagoReserva);
router.patch('/:id/cancelar', requirePermission('RESERVA_CREAR'), reservasController.cancelar);

module.exports = router;
