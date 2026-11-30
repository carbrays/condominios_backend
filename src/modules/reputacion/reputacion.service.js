const { query } = require('../../config/db');
const { successResponse } = require('../../utils/response.util');
const auditoriaService = require('../auditoria/auditoria.service');

class ReputacionService {
  /**
   * Obtiene resumen y listado de calificaciones en el condominio (RF-12)
   */
  async listarCondominio(condominioId, { tipo = null } = {}) {
    // 1. Estadísticas globales
    const { rows: stats } = await query(
      `SELECT 
         COUNT(*) as total,
         COALESCE(ROUND(AVG(puntuacion), 2), 5.0) as promedio_general,
         COALESCE(ROUND(AVG(CASE WHEN tipo_calificado = 'PROPIETARIO' THEN puntuacion END), 2), 5.0) as promedio_propietarios,
         COALESCE(ROUND(AVG(CASE WHEN tipo_calificado = 'INQUILINO' THEN puntuacion END), 2), 5.0) as promedio_inquilinos,
         COALESCE(ROUND(AVG(CASE WHEN tipo_calificado = 'ADMINISTRACION' THEN puntuacion END), 2), 5.0) as promedio_administracion
       FROM reputacion_calificaciones
       WHERE condominio_id = $1`,
      [condominioId]
    );

    // 2. Historial de calificaciones
    const conditions = ['rc.condominio_id = $1'];
    const params = [condominioId];

    if (tipo && ['PROPIETARIO', 'INQUILINO', 'ADMINISTRACION'].includes(tipo)) {
      conditions.push('rc.tipo_calificado = $2');
      params.push(tipo);
    }

    const { rows: calificaciones } = await query(
      `SELECT 
         rc.*,
         concat(p_calificador.nombres, ' ', p_calificador.apellidos) as calificador_nombre,
         m_calificador.rol_id as calificador_rol,
         concat(p_calificado.nombres, ' ', p_calificado.apellidos) as calificado_nombre,
         p_calificado.ci as calificado_ci
       FROM reputacion_calificaciones rc
       JOIN usuarios u_calificador ON rc.calificador_id = u_calificador.id
       JOIN personas p_calificador ON u_calificador.persona_id = p_calificador.id
       LEFT JOIN membresias m_calificador ON m_calificador.usuario_id = u_calificador.id AND m_calificador.condominio_id = rc.condominio_id
       JOIN personas p_calificado ON rc.calificado_persona_id = p_calificado.id
       WHERE ${conditions.join(' AND ')}
       ORDER BY rc.created_at DESC`,
      params
    );

    return {
      stats: {
        total: parseInt(stats[0]?.total || 0, 10),
        promedio_general: parseFloat(stats[0]?.promedio_general || 5.0),
        promedio_propietarios: parseFloat(stats[0]?.promedio_propietarios || 5.0),
        promedio_inquilinos: parseFloat(stats[0]?.promedio_inquilinos || 5.0),
        promedio_administracion: parseFloat(stats[0]?.promedio_administracion || 5.0)
      },
      calificaciones
    };
  }

  /**
   * Obtiene la lista de personas elegibles para ser calificadas en el condominio
   */
  async listarCandidatos(condominioId, excludePersonaId) {
    const { rows } = await query(
      `SELECT DISTINCT
         p.id as persona_id,
         p.nombres,
         p.apellidos,
         p.ci,
         m.rol_id,
         CASE 
           WHEN m.rol_id IN ('COPROPIETARIO') THEN 'PROPIETARIO'
           WHEN m.rol_id IN ('INQUILINO') THEN 'INQUILINO'
           ELSE 'ADMINISTRACION'
         END as tipo_calificado,
         COALESCE(
           (SELECT u2.codigo FROM unidades u2 
            LEFT JOIN unidad_propietarios up2 ON up2.unidad_id = u2.id AND up2.persona_id = p.id
            LEFT JOIN contratos_residencia cr2 ON cr2.unidad_id = u2.id AND cr2.persona_id = p.id
            WHERE (up2.id IS NOT NULL OR cr2.id IS NOT NULL) AND u2.condominio_id = $1 LIMIT 1),
           'Admin / Directiva'
         ) as unidad_numero,
         COALESCE(
           ROUND((SELECT AVG(rc.puntuacion) FROM reputacion_calificaciones rc WHERE rc.calificado_persona_id = p.id), 1),
           5.0
         ) as promedio,
         COALESCE(
           (SELECT COUNT(*) FROM reputacion_calificaciones rc WHERE rc.calificado_persona_id = p.id),
           0
         ) as total_evaluaciones
       FROM personas p
       JOIN usuarios u ON u.persona_id = p.id
       JOIN membresias m ON m.usuario_id = u.id AND m.condominio_id = $1
       WHERE p.id != $2 AND m.estado = 'ACTIVO'
       ORDER BY p.apellidos, p.nombres`,
      [condominioId, excludePersonaId || 0]
    );

    return rows;
  }

  /**
   * Obtiene reputación de una persona específica
   */
  async obtenerReputacionPersona(personaId) {
    const { rows: stats } = await query(
      `SELECT 
         COUNT(*) as total_calificaciones,
         COALESCE(ROUND(AVG(puntuacion), 2), 5.0) as promedio_calificacion
       FROM reputacion_calificaciones
       WHERE calificado_persona_id = $1`,
      [personaId]
    );

    const { rows: historial } = await query(
      `SELECT rc.*, c.nombre as condominio_nombre,
              concat(p.nombres, ' ', p.apellidos) as calificador_nombre
       FROM reputacion_calificaciones rc
       JOIN condominios c ON rc.condominio_id = c.id
       JOIN usuarios u ON rc.calificador_id = u.id
       JOIN personas p ON u.persona_id = p.id
       WHERE rc.calificado_persona_id = $1
       ORDER BY rc.created_at DESC`,
      [personaId]
    );

    return {
      persona_id: personaId,
      total: parseInt(stats[0]?.total_calificaciones || 0, 10),
      promedio: parseFloat(stats[0]?.promedio_calificacion || 5.0),
      historial
    };
  }

  /**
   * Registra una nueva calificación (1 a 5 estrellas) con auditoría
   */
  async calificar(condominioId, data, calificadorId, calificadorPersonaId) {
    const { calificado_persona_id, tipo_calificado, puntuacion, comentario } = data;

    if (!calificado_persona_id || !tipo_calificado || !puntuacion) {
      throw { statusCode: 400, message: 'calificado_persona_id, tipo_calificado y puntuacion son requeridos', code: 'VALIDATION_ERROR' };
    }

    const puntajeNum = parseInt(puntuacion, 10);
    if (isNaN(puntajeNum) || puntajeNum < 1 || puntajeNum > 5) {
      throw { statusCode: 400, message: 'La puntuación debe ser un valor entero entre 1 y 5 estrellas', code: 'INVALID_SCORE' };
    }

    if (String(calificadorPersonaId) === String(calificado_persona_id)) {
      throw { statusCode: 400, message: 'No está permitido calificarse a sí mismo', code: 'SELF_RATING_FORBIDDEN' };
    }

    const { rows } = await query(
      `INSERT INTO reputacion_calificaciones
       (condominio_id, calificador_id, calificado_persona_id, tipo_calificado, puntuacion, comentario)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *;`,
      [condominioId, calificadorId, calificado_persona_id, tipo_calificado, puntajeNum, comentario || null]
    );

    // Registro en auditoría
    await auditoriaService.registrar({
      usuarioId: calificadorId,
      condominioId,
      accion: 'CALIFICAR_REPUTACION',
      entidad: 'REPUTACION',
      entidadId: rows[0].id,
      datosNuevos: {
        calificado_persona_id,
        tipo_calificado,
        puntuacion: puntajeNum,
        comentario
      }
    });

    return rows[0];
  }
}

const reputacionService = new ReputacionService();

class ReputacionController {
  async listar(req, res, next) {
    try {
      const data = await reputacionService.listarCondominio(req.condominioId, { tipo: req.query.tipo });
      return successResponse(res, data);
    } catch (error) {
      next(error);
    }
  }

  async listarCandidatos(req, res, next) {
    try {
      const data = await reputacionService.listarCandidatos(req.condominioId, req.user.persona_id);
      return successResponse(res, data);
    } catch (error) {
      next(error);
    }
  }

  async obtenerMiReputacion(req, res, next) {
    try {
      const data = await reputacionService.obtenerReputacionPersona(req.user.persona_id);
      return successResponse(res, data);
    } catch (error) {
      next(error);
    }
  }

  async obtener(req, res, next) {
    try {
      const data = await reputacionService.obtenerReputacionPersona(req.params.persona_id);
      return successResponse(res, data);
    } catch (error) {
      next(error);
    }
  }

  async calificar(req, res, next) {
    try {
      const nueva = await reputacionService.calificar(req.condominioId, req.body, req.user.usuario_id, req.user.persona_id);
      return successResponse(res, nueva, 'Calificación registrada exitosamente', 201);
    } catch (error) {
      next(error);
    }
  }
}

const reputacionController = new ReputacionController();

module.exports = {
  reputacionService,
  reputacionController
};
