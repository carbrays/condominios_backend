const express = require('express');
const router = express.Router();
const unidadesController = require('./unidades.controller');
const { authenticateJWT } = require('../../middlewares/auth.middleware');
const { requireTenant } = require('../../middlewares/tenant.middleware');
const { requirePermission } = require('../../middlewares/permission.middleware');
const { upload, handleUploadError } = require('../../middlewares/upload.middleware');

router.use(authenticateJWT);
router.use(requireTenant);

router.get('/', requirePermission('UNIDAD_VER'), unidadesController.listar);
router.get('/mis-unidades', unidadesController.getMisUnidades);
router.get('/buscar-inquilino/:ci', unidadesController.buscarPersonaPorCiParaInquilino);
router.get('/resumen', requirePermission('UNIDAD_VER'), unidadesController.getResumen);
router.get('/tipos', requirePermission('UNIDAD_VER'), unidadesController.getTiposUnidad);
router.get('/bloques', requirePermission('UNIDAD_VER'), unidadesController.getBloques);
router.post('/bloques', requirePermission('UNIDAD_CREAR'), unidadesController.createBloque);
router.put('/bloques/:id', requirePermission('UNIDAD_EDITAR'), unidadesController.updateBloque);
router.delete('/bloques/:id', requirePermission('UNIDAD_EDITAR'), unidadesController.deleteBloque);
router.get('/pisos', requirePermission('UNIDAD_VER'), unidadesController.getPisos);
router.post('/pisos', requirePermission('UNIDAD_CREAR'), unidadesController.createPiso);
router.post('/pisos/lote', requirePermission('UNIDAD_CREAR'), unidadesController.createPisosLote);
router.put('/pisos/:id', requirePermission('UNIDAD_EDITAR'), unidadesController.updatePiso);
router.delete('/pisos/:id', requirePermission('UNIDAD_EDITAR'), unidadesController.deletePiso);
router.get('/:id', requirePermission('UNIDAD_VER'), unidadesController.findById);
router.post('/', requirePermission('UNIDAD_CREAR'), unidadesController.create);
router.post('/lote', requirePermission('UNIDAD_CREAR'), unidadesController.createLote);
router.post('/prorratear-alicuotas', requirePermission('UNIDAD_EDITAR'), unidadesController.prorratearAlicuotasPorM2);
router.put('/:id', requirePermission('UNIDAD_EDITAR'), unidadesController.update);
router.delete('/:id', requirePermission('UNIDAD_EDITAR'), unidadesController.delete);
router.patch('/:id/propietarios/:propId/baja', requirePermission('UNIDAD_EDITAR'), unidadesController.darBajaPropietario);
router.patch('/:id/propietarios/:propId', requirePermission('UNIDAD_EDITAR'), unidadesController.actualizarPropietario);
router.patch('/:id/contratos/:contratoId/finalizar', unidadesController.finalizarContratoResidencia);

// Asignaciones
router.post(
  '/asignar-propietario',
  requirePermission('UNIDAD_EDITAR'),
  upload.fields([
    { name: 'folio_archivo', maxCount: 1 },
    { name: 'ci_anverso', maxCount: 1 },
    { name: 'ci_reverso', maxCount: 1 }
  ]),
  handleUploadError,
  unidadesController.asignarPropietario
);
router.post(
  '/contrato-residencia',
  upload.fields([
    { name: 'ci_anverso', maxCount: 1 },
    { name: 'ci_reverso', maxCount: 1 },
    { name: 'contrato_archivo', maxCount: 1 }
  ]),
  handleUploadError,
  unidadesController.crearContratoResidencia
);

module.exports = router;
