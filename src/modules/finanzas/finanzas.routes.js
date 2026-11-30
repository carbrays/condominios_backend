const express = require('express');
const router = express.Router();
const finanzasController = require('./finanzas.controller');
const { authenticateJWT } = require('../../middlewares/auth.middleware');
const { requireTenant } = require('../../middlewares/tenant.middleware');
const { requirePermission } = require('../../middlewares/permission.middleware');
const { upload, handleUploadError } = require('../../middlewares/upload.middleware');

router.use(authenticateJWT);
router.use(requireTenant);

router.get('/conceptos', finanzasController.getConceptosGasto);
router.post('/conceptos', requirePermission('EXPENSA_CREAR'), finanzasController.createConceptoGasto);

router.get('/expensas', requirePermission('EXPENSA_VER'), finanzasController.listarExpensas);
router.get('/expensas/resumen', requirePermission('EXPENSA_VER'), finanzasController.getResumenExpensas);
router.post('/expensas', requirePermission('EXPENSA_CREAR'), finanzasController.crearExpensaIndividual);
router.post('/expensas/generar', requirePermission('EXPENSA_CREAR'), finanzasController.generarExpensasMensuales);
router.post('/expensas/procesar-mora', requirePermission('EXPENSA_CREAR'), finanzasController.procesarMora);
router.get('/expensas/:id', requirePermission('EXPENSA_VER'), finanzasController.getExpensaById);
router.patch('/expensas/:id/anular', requirePermission('EXPENSA_CREAR'), finanzasController.anularExpensa);

router.get('/estado-cuenta/:unidad_id', requirePermission('EXPENSA_VER'), finanzasController.getEstadoDeCuenta);

// Alertas Configurables de Vencimiento (RF-07)
router.get('/alertas/config', requirePermission('EXPENSA_VER'), finanzasController.getConfigAlertas);
router.put('/alertas/config', requirePermission('EXPENSA_CREAR'), finanzasController.updateConfigAlertas);
router.post('/alertas/ejecutar', requirePermission('EXPENSA_CREAR'), finanzasController.ejecutarAlertas);

// Transparencia de Gastos / Rendición de Cuentas
router.get('/transparencia', requirePermission('EXPENSA_VER'), finanzasController.listarTransparencia);
router.post('/transparencia', requirePermission('EXPENSA_CREAR'), upload.single('comprobante'), handleUploadError, finanzasController.registrarTransparencia);
router.delete('/transparencia/:id', requirePermission('EXPENSA_CREAR'), finanzasController.eliminarTransparencia);

// Reporte Financiero para Excel/PDF (RF-08)
router.get('/reporte', requirePermission('EXPENSA_VER'), finanzasController.getReporteFinanciero);

module.exports = router;
