const { query } = require('../../config/db');
const storageService = require('../../services/storage.service');
const notificationService = require('../../services/notification.service');
const { successResponse, paginateResponse } = require('../../utils/response.util');

class ServiciosRepository {
  async listar(condominioId, { unidadId, servicio, page = 1, limit = 50 }) {
    const offset = (page - 1) * limit;
    let sql = `
      SELECT rs.*, u.codigo as unidad_codigo,
             concat(p.nombres, ' ', p.apellidos) as registrado_por_nombre
      FROM recibos_servicios rs
      LEFT JOIN unidades u ON rs.unidad_id = u.id
      LEFT JOIN usuarios usr ON rs.registrado_por = usr.id
      LEFT JOIN personas p ON usr.persona_id = p.id
      WHERE rs.condominio_id = $1
    `;
    const params = [condominioId];
    let idx = 2;

    if (unidadId) {
      sql += ` AND rs.unidad_id = $${idx++}`;
      params.push(unidadId);
    }
    if (servicio) {
      sql += ` AND rs.servicio = $${idx++}`;
      params.push(servicio);
    }

    const countRes = await query(`SELECT COUNT(*) FROM (${sql}) sub`, params);
    const total = parseInt(countRes.rows[0].count, 10);

    sql += ` ORDER BY rs.id DESC LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, offset);

    const { rows } = await query(sql, params);
    return { items: rows, total, page, limit };
  }

  async create(data) {
    const { rows } = await query(
      `INSERT INTO recibos_servicios
       (condominio_id, unidad_id, servicio, periodo, monto, fecha_emision, fecha_vencimiento, imagen_url, registrado_por, estado)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'REGISTRADO')
       RETURNING *;`,
      [
        data.condominio_id,
        data.unidad_id || null,
        data.servicio,
        data.periodo,
        data.monto,
        data.fecha_emision || null,
        data.fecha_vencimiento || null,
        data.imagen_url,
        data.registrado_por
      ]
    );
    return rows[0];
  }

  async actualizarFechaLimite(id, condominioId, fechaVencimiento) {
    const { rows } = await query(
      `UPDATE recibos_servicios
       SET fecha_vencimiento = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND condominio_id = $3
       RETURNING *;`,
      [fechaVencimiento, id, condominioId]
    );
    return rows[0] || null;
  }

  async marcarPagado(id, condominioId) {
    const { rows } = await query(
      `UPDATE recibos_servicios
       SET estado = 'PAGADO', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND condominio_id = $2
       RETURNING *;`,
      [id, condominioId]
    );
    return rows[0] || null;
  }
}

const serviciosRepo = new ServiciosRepository();

class ServiciosService {
  async listar(condominioId, query) {
    return serviciosRepo.listar(condominioId, query);
  }

  async registrarRecibo(condominioId, data, file, registradoPor) {
    if (!file) {
      throw { statusCode: 400, message: 'La fotografía o archivo del recibo es requerida', code: 'FILE_REQUIRED' };
    }

    const imagenUrl = await storageService.saveFile(file, 'recibos');

    const nuevo = await serviciosRepo.create({
      condominio_id: condominioId,
      unidad_id: data.unidad_id || null,
      servicio: data.servicio,
      periodo: data.periodo,
      monto: parseFloat(data.monto || 0),
      fecha_emision: data.fecha_emision || null,
      fecha_vencimiento: data.fecha_vencimiento || null,
      imagen_url: imagenUrl,
      registrado_por: registradoPor
    });

    // Si está asignado a una unidad, notificar a los residentes
    if (data.unidad_id) {
      const { rows: residentes } = await query(
        `SELECT u.id as usuario_id 
         FROM contratos_residencia cr
         JOIN personas p ON cr.persona_id = p.id
         JOIN usuarios u ON u.persona_id = p.id
         WHERE cr.unidad_id = $1 AND cr.estado = 'ACTIVO'`,
        [data.unidad_id]
      );

      for (const res of residentes) {
        await notificationService.notifyUser(res.usuario_id, {
          condominioId,
          titulo: `Nuevo recibo de ${nuevo.servicio}`,
          mensaje: `Conserjería ha registrado un recibo de ${nuevo.servicio} por Bs. ${nuevo.monto} correspondiente al periodo ${nuevo.periodo}.`,
          tipo: 'RECIBO_SERVICIO',
          dataPayload: { reciboId: nuevo.id, servicio: nuevo.servicio }
        });
      }
    }

    return nuevo;
  }

  async actualizarFechaLimite(id, condominioId, fechaVencimiento) {
    if (!fechaVencimiento) {
      throw { statusCode: 400, message: 'fecha_vencimiento es requerida', code: 'VALIDATION_ERROR' };
    }
    const updated = await serviciosRepo.actualizarFechaLimite(id, condominioId, fechaVencimiento);
    if (!updated) {
      throw { statusCode: 404, message: 'Recibo no encontrado', code: 'NOT_FOUND' };
    }
    return updated;
  }

  async marcarPagado(id, condominioId) {
    const updated = await serviciosRepo.marcarPagado(id, condominioId);
    if (!updated) {
      throw { statusCode: 404, message: 'Recibo no encontrado', code: 'NOT_FOUND' };
    }
    return updated;
  }

  /**
   * RF-10: Recordatorios automáticos para recibos próximos a vencer (en los próximos 3 días)
   */
  async ejecutarRecordatoriosVencimientoTodos() {
    const { rows: recibos } = await query(
      `SELECT rs.id, rs.condominio_id, rs.unidad_id, rs.servicio, rs.periodo, rs.monto, rs.fecha_vencimiento,
              u.codigo as unidad_codigo
       FROM recibos_servicios rs
       JOIN unidades u ON rs.unidad_id = u.id
       WHERE rs.estado <> 'PAGADO'
         AND rs.unidad_id IS NOT NULL
         AND rs.fecha_vencimiento IS NOT NULL
         AND rs.fecha_vencimiento >= CURRENT_DATE
         AND rs.fecha_vencimiento <= (CURRENT_DATE + INTERVAL '3 days')`
    );

    let enviados = 0;
    for (const r of recibos) {
      const { rows: residentes } = await query(
        `SELECT DISTINCT usr.id as usuario_id
         FROM contratos_residencia cr
         JOIN personas p ON cr.persona_id = p.id
         JOIN usuarios usr ON usr.persona_id = p.id
         WHERE cr.unidad_id = $1 AND cr.estado = 'ACTIVO'`,
        [r.unidad_id]
      );

      const fechaStr = new Date(r.fecha_vencimiento).toISOString().split('T')[0];
      for (const res of residentes) {
        const n = await notificationService.notifyUser(res.usuario_id, {
          condominioId: r.condominio_id,
          titulo: `⚠️ Recibo de ${r.servicio} por vencer (${r.unidad_codigo})`,
          mensaje: `Tu recibo de ${r.servicio} (${r.periodo}) por Bs. ${r.monto} vence el ${fechaStr}. Evita cortes de servicio.`,
          tipo: 'RECIBO_SERVICIO_VENCIMIENTO',
          dataPayload: { reciboId: r.id, unidadId: r.unidad_id, servicio: r.servicio }
        });
        if (n) enviados++;
      }
    }
    return { recibos_evaluados: recibos.length, recordatorios_enviados: enviados };
  }
}

const serviciosService = new ServiciosService();

// Controller
class ServiciosController {
  async listar(req, res, next) {
    try {
      const page = parseInt(req.query.page, 10) || 1;
      const limit = parseInt(req.query.limit, 10) || 50;
      const { items, total } = await serviciosService.listar(req.condominioId, { ...req.query, page, limit });
      return paginateResponse(res, items, total, page, limit);
    } catch (error) {
      next(error);
    }
  }

  async registrar(req, res, next) {
    try {
      const nuevo = await serviciosService.registrarRecibo(req.condominioId, req.body, req.file, req.user.usuario_id);
      return successResponse(res, nuevo, 'Recibo de servicio registrado exitosamente', 201);
    } catch (error) {
      next(error);
    }
  }

  async actualizarFechaLimite(req, res, next) {
    try {
      const { fecha_vencimiento } = req.body;
      const updated = await serviciosService.actualizarFechaLimite(req.params.id, req.condominioId, fecha_vencimiento);
      return successResponse(res, updated, 'Fecha límite de pago actualizada');
    } catch (error) {
      next(error);
    }
  }

  async marcarPagado(req, res, next) {
    try {
      const updated = await serviciosService.marcarPagado(req.params.id, req.condominioId);
      return successResponse(res, updated, 'Recibo marcado como pagado');
    } catch (error) {
      next(error);
    }
  }
}

const serviciosController = new ServiciosController();

module.exports = {
  serviciosRepo,
  serviciosService,
  serviciosController
};
