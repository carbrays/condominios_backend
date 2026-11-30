const express = require('express');
const router = express.Router();
const { reputacionController } = require('./reputacion.service');
const { authenticateJWT } = require('../../middlewares/auth.middleware');
const { requireTenant } = require('../../middlewares/tenant.middleware');

router.use(authenticateJWT);
router.use(requireTenant);

router.get('/', reputacionController.listar);
router.get('/candidatos', reputacionController.listarCandidatos);
router.get('/mi-reputacion', reputacionController.obtenerMiReputacion);
router.get('/persona/:persona_id', reputacionController.obtener);
router.post('/', reputacionController.calificar);

module.exports = router;
