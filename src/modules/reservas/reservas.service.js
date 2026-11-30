const { query } = require('../../config/db');
const { emitToCondominio, emitToUser } = require('../../services/socket.service');
const notificationService = require('../../services/notification.service');
const auditoriaService = require('../auditoria/auditoria.service');
const storageService = require('../../services/storage.service');
const { successResponse, paginateResponse } = require('../../utils/response.util');

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);

class ReservasRepository {
  async getAreasComunes(condominioId) {
    const { rows } = await query(
      `SELECT * FROM areas_comunes WHERE condominio_id = $1 AND activo = TRUE ORDER BY nombre ASC`,
      [condominioId]
    );
    return rows;
  }

  async getAreaComunById(condominioId, areaId) {
    const { rows } = await query(
      `SELECT * FROM areas_comunes WHERE id = $1 AND condominio_id = $2 AND activo = TRUE`,
      [areaId, condominioId]
    );
    return rows[0] || null;
  }

  async createAreaComun(condominioId, data) {
    const { rows } = await query(
      `INSERT INTO areas_comunes
       (condominio_id, nombre, descripcion, capacidad_maxima, costo_reserva, garantia, hora_inicio, hora_fin, duracion_maxima_horas, reglas, foto_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING *;`,
      [
        condominioId,
        data.nombre,
        data.descripcion || null,
        data.capacidad_maxima || 10,
        data.costo_reserva || 0.00,
        data.garantia || 0.00,
        data.hora_inicio || '08:00',
        data.hora_fin || '23:00',
        data.duracion_maxima_horas || 4,
        data.reglas || null,
        data.foto_url || null
      ]
    );
    return rows[0];
  }

  async updateAreaComun(condominioId, areaId, data) {
    const hasFotoField = Object.prototype.hasOwnProperty.call(data, 'foto_url');
    const { rows } = await query(
      `UPDATE areas_comunes
       SET nombre = COALESCE($1, nombre),
           descripcion = COALESCE($2, descripcion),
           capacidad_maxima = COALESCE($3, capacidad_maxima),
           costo_reserva = COALESCE($4, costo_reserva),
           garantia = COALESCE($5, garantia),
           hora_inicio = COALESCE($6, hora_inicio),
           hora_fin = COALESCE($7, hora_fin),
           duracion_maxima_horas = COALESCE($8, duracion_maxima_horas),
           reglas = COALESCE($9, reglas),
           foto_url = CASE WHEN $10::boolean THEN $11 ELSE foto_url END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $12 AND condominio_id = $13 AND activo = TRUE
       RETURNING *;`,
      [
        data.nombre ?? null,
        data.descripcion ?? null,
        data.capacidad_maxima ?? null,
        data.costo_reserva ?? null,
        data.garantia ?? null,
        data.hora_inicio ?? null,
        data.hora_fin ?? null,
        data.duracion_maxima_horas ?? null,
        data.reglas ?? null,
        hasFotoField,
        hasFotoField ? (data.foto_url || null) : null,
        areaId,
        condominioId
      ]
    );
    return rows[0] || null;
  }

  async deleteAreaComun(condominioId, areaId) {
    const { rows } = await query(
      `UPDATE areas_comunes SET activo = FALSE, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND condominio_id = $2 RETURNING id;`,
      [areaId, condominioId]
    );
    return rows[0] || null;
  }

  async listarReservas(condominioId, { areaId, fecha, estado, page = 1, limit = 50 }) {
    const offset = (page - 1) * limit;
    let sql = `
      SELECT r.*, ac.nombre as area_nombre, u.codigo as unidad_codigo,
             concat(p.nombres, ' ', p.apellidos) as solicitante_nombre
      FROM reservas r
      JOIN areas_comunes ac ON r.area_comun_id = ac.id
      JOIN unidades u ON r.unidad_id = u.id
      JOIN usuarios usr ON r.usuario_id = usr.id
      JOIN personas p ON usr.persona_id = p.id
      WHERE r.condominio_id = $1
    `;
    const params = [condominioId];
    let idx = 2;

    if (areaId) {
      sql += ` AND r.area_comun_id = $${idx++}`;
      params.push(areaId);
    }
    if (fecha) {
      sql += ` AND r.fecha_reserva = $${idx++}`;
      params.push(fecha);
    }
    if (estado) {
      sql += ` AND r.estado = $${idx++}`;
      params.push(estado);
    }

    const countRes = await query(`SELECT COUNT(*) FROM (${sql}) sub`, params);
    const total = parseInt(countRes.rows[0].count, 10);

    sql += ` ORDER BY r.fecha_reserva DESC, r.hora_inicio DESC LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, offset);

    const { rows } = await query(sql, params);
    return { items: rows, total, page, limit };
  }

  async checkSolapamiento(areaId, fecha, horaInicio, horaFin, excludeReservaId = null) {
    let sql = `
      SELECT id FROM reservas
      WHERE area_comun_id = $1
        AND fecha_reserva = $2
        AND estado IN ('CONFIRMADA', 'PENDIENTE')
        AND NOT (hora_fin <= $3 OR hora_inicio >= $4)
    `;
    const params = [areaId, fecha, horaInicio, horaFin];

    if (excludeReservaId) {
      sql += ` AND id != $5`;
      params.push(excludeReservaId);
    }

    const { rows } = await query(sql, params);
    return rows.length > 0;
  }

  async checkUsuarioEnMora(condominioId, unidadId, diasTolerancia = 0) {
    const tol = Math.max(0, parseInt(diasTolerancia, 10) || 0);
    const { rows } = await query(
      `SELECT id, periodo, saldo_pendiente, fecha_vencimiento
       FROM expensas
       WHERE condominio_id = $1 
         AND unidad_id = $2
         AND saldo_pendiente > 0
         AND (
           estado = 'EN_MORA' 
           OR fecha_vencimiento < (CURRENT_DATE - ($3 * INTERVAL '1 day'))
         )
       LIMIT 1;`,
      [condominioId, unidadId, tol]
    );
    return rows.length > 0;
  }

  async getReglas(condominioId) {
    const { rows } = await query(
      `SELECT * FROM reglas_reservas_condominio WHERE condominio_id = $1`,
      [condominioId]
    );
    if (rows[0]) return rows[0];
    return {
      condominio_id: condominioId,
      bloquear_morosos: true,
      dias_tolerancia_mora: 0,
      max_reservas_activas_por_unidad: 2,
      criterio_limite_activas: 'UNIDAD',
      anticipacion_minima_horas: 0,
      anticipacion_maxima_dias: 30,
      permitir_cancelacion_horas: 12,
      mensaje_personalizado_bloqueo: null
    };
  }

  async updateReglas(condominioId, data) {
    const { rows } = await query(
      `INSERT INTO reglas_reservas_condominio
       (condominio_id, bloquear_morosos, dias_tolerancia_mora, max_reservas_activas_por_unidad, criterio_limite_activas, anticipacion_minima_horas, anticipacion_maxima_dias, permitir_cancelacion_horas, mensaje_personalizado_bloqueo, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP)
       ON CONFLICT (condominio_id)
       DO UPDATE SET
         bloquear_morosos = EXCLUDED.bloquear_morosos,
         dias_tolerancia_mora = EXCLUDED.dias_tolerancia_mora,
         max_reservas_activas_por_unidad = EXCLUDED.max_reservas_activas_por_unidad,
         criterio_limite_activas = EXCLUDED.criterio_limite_activas,
         anticipacion_minima_horas = EXCLUDED.anticipacion_minima_horas,
         anticipacion_maxima_dias = EXCLUDED.anticipacion_maxima_dias,
         permitir_cancelacion_horas = EXCLUDED.permitir_cancelacion_horas,
         mensaje_personalizado_bloqueo = EXCLUDED.mensaje_personalizado_bloqueo,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *;`,
      [
        condominioId,
        data.bloquear_morosos !== undefined ? Boolean(data.bloquear_morosos) : true,
        data.dias_tolerancia_mora !== undefined ? parseInt(data.dias_tolerancia_mora, 10) : 0,
        data.max_reservas_activas_por_unidad !== undefined ? parseInt(data.max_reservas_activas_por_unidad, 10) : 2,
        data.criterio_limite_activas || 'UNIDAD',
        data.anticipacion_minima_horas !== undefined ? parseInt(data.anticipacion_minima_horas, 10) : 0,
        data.anticipacion_maxima_dias !== undefined ? parseInt(data.anticipacion_maxima_dias, 10) : 30,
        data.permitir_cancelacion_horas !== undefined ? parseInt(data.permitir_cancelacion_horas, 10) : 12,
        data.mensaje_personalizado_bloqueo ? String(data.mensaje_personalizado_bloqueo).trim() : null
      ]
    );
    return rows[0];
  }

  async countReservasActivasPorUnidad(condominioId, unidadId) {
    const { rows } = await query(
      `SELECT COUNT(*)::int as total
       FROM reservas
       WHERE condominio_id = $1
         AND unidad_id = $2
         AND estado IN ('CONFIRMADA', 'PENDIENTE')
         AND (fecha_reserva > CURRENT_DATE OR (fecha_reserva = CURRENT_DATE AND hora_fin >= CURRENT_TIME))`,
      [condominioId, unidadId]
    );
    return rows[0]?.total || 0;
  }

  async countReservasActivasPorUsuario(condominioId, usuarioId) {
    const { rows } = await query(
      `SELECT COUNT(*)::int as total
       FROM reservas
       WHERE condominio_id = $1
         AND usuario_id = $2
         AND estado IN ('CONFIRMADA', 'PENDIENTE')
         AND (fecha_reserva > CURRENT_DATE OR (fecha_reserva = CURRENT_DATE AND hora_fin >= CURRENT_TIME))`,
      [condominioId, usuarioId]
    );
    return rows[0]?.total || 0;
  }

  async getUnidadById(unidadId) {
    const { rows } = await query(`SELECT id, codigo, tipo_unidad_id as tipo_unidad FROM unidades WHERE id = $1`, [unidadId]);
    return rows[0] || null;
  }

  async getUnidadesUsuario(condominioId, usuarioId) {
    const { rows } = await query(
      `SELECT DISTINCT u.id, u.codigo, u.tipo_unidad_id as tipo_unidad,
         COALESCE((
           SELECT COUNT(*)::int FROM reservas r
           WHERE r.condominio_id = u.condominio_id
             AND r.unidad_id = u.id
             AND r.estado IN ('PENDIENTE', 'CONFIRMADA')
             AND (r.fecha_reserva > CURRENT_DATE OR (r.fecha_reserva = CURRENT_DATE AND r.hora_fin >= CURRENT_TIME))
         ), 0) as reservas_activas
       FROM unidades u
       JOIN usuarios usr ON usr.id = $2
       LEFT JOIN contratos_residencia cr ON cr.unidad_id = u.id AND cr.persona_id = usr.persona_id AND cr.estado = 'ACTIVO'
       LEFT JOIN unidad_propietarios up ON up.unidad_id = u.id AND up.persona_id = usr.persona_id AND up.estado = 'ACTIVO'
       WHERE u.condominio_id = $1
         AND (cr.id IS NOT NULL OR up.id IS NOT NULL)
       ORDER BY u.codigo ASC`,
      [condominioId, usuarioId]
    );
    return rows;
  }

  async crearReserva(data) {
    const { rows } = await query(
      `INSERT INTO reservas 
       (area_comun_id, condominio_id, unidad_id, usuario_id, fecha_reserva, hora_inicio, hora_fin, estado, costo_total, metodo_pago, comprobante_url, referencia_pago, monto_garantia, cargo_adicional_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING *;`,
      [
        data.area_comun_id,
        data.condominio_id,
        data.unidad_id,
        data.usuario_id,
        data.fecha_reserva,
        data.hora_inicio,
        data.hora_fin,
        data.estado || 'CONFIRMADA',
        data.costo_total || 0.00,
        data.metodo_pago || 'GRATIS',
        data.comprobante_url || null,
        data.referencia_pago || null,
        data.monto_garantia || 0.00,
        data.cargo_adicional_id || null
      ]
    );
    return rows[0];
  }

  async getReservaById(id, condominioId) {
    const { rows } = await query(
      `SELECT r.*, ac.nombre as area_nombre, ac.garantia as area_garantia, u.codigo as unidad_codigo,
              concat(p.nombres, ' ', p.apellidos) as solicitante_nombre
       FROM reservas r
       JOIN areas_comunes ac ON r.area_comun_id = ac.id
       JOIN unidades u ON r.unidad_id = u.id
       JOIN usuarios usr ON r.usuario_id = usr.id
       JOIN personas p ON usr.persona_id = p.id
       WHERE r.id = $1 AND r.condominio_id = $2`,
      [id, condominioId]
    );
    return rows[0] || null;
  }

  async validarPagoReserva(id, condominioId, { accion, motivoRechazo, usuarioId }) {
    const nuevoEstado = accion === 'APROBAR' ? 'CONFIRMADA' : 'RECHAZADA';
    const motivoFinal = nuevoEstado === 'RECHAZADA' ? (motivoRechazo || null) : null;
    const { rows } = await query(
      `UPDATE reservas
       SET estado = $1,
           motivo_rechazo = $2,
           validado_por = $3,
           fecha_validacion = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4 AND condominio_id = $5
       RETURNING *;`,
      [nuevoEstado, motivoFinal, usuarioId, id, condominioId]
    );
    return rows[0] || null;
  }

  async actualizarComprobante(id, condominioId, comprobanteUrl, referenciaPago) {
    const { rows } = await query(
      `UPDATE reservas
       SET comprobante_url = COALESCE($1, comprobante_url),
           referencia_pago = COALESCE($2, referencia_pago),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $3 AND condominio_id = $4
       RETURNING *;`,
      [comprobanteUrl, referenciaPago, id, condominioId]
    );
    return rows[0] || null;
  }

  async crearCargoAdicional(condominioId, unidadId, descripcion, monto) {
    const { rows } = await query(
      `INSERT INTO cargos_adicionales (condominio_id, unidad_id, descripcion, monto, fecha)
       VALUES ($1, $2, $3, $4, CURRENT_DATE)
       RETURNING *;`,
      [condominioId, unidadId, descripcion, monto]
    );
    return rows[0];
  }

  async cancelarReserva(id, condominioId, motivoCancelacion) {
    const { rows } = await query(
      `UPDATE reservas
       SET estado = 'CANCELADA',
           motivo_cancelacion = $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND condominio_id = $3
       RETURNING *;`,
      [motivoCancelacion, id, condominioId]
    );
    return rows[0] || null;
  }
}

const reservasRepo = new ReservasRepository();

class ReservasService {
  async saveComprobante(file) {
    if (!file) return undefined;
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype) && file.mimetype !== 'application/pdf') {
      throw { statusCode: 400, message: 'Formato de comprobante no válido. Use JPG, PNG, WEBP o PDF.', code: 'INVALID_RECEIPT_TYPE' };
    }
    return storageService.saveFile(file, 'comprobantes');
  }

  async saveAreaFoto(file) {
    if (!file) return undefined;
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      throw { statusCode: 400, message: 'Formato de imagen no válido. Use JPG, PNG, WEBP o HEIC.', code: 'INVALID_IMAGE_TYPE' };
    }
    return storageService.saveFile(file, 'areas_comunes');
  }

  async getAreasComunes(condominioId) {
    return reservasRepo.getAreasComunes(condominioId);
  }

  async createAreaComun(condominioId, data, usuarioId, file = null) {
    if (!data.nombre || !String(data.nombre).trim()) {
      throw { statusCode: 400, message: 'El nombre del área común es obligatorio', code: 'VALIDATION_ERROR' };
    }
    const payload = { ...data, nombre: String(data.nombre).trim() };
    if (file) {
      payload.foto_url = await this.saveAreaFoto(file);
    }

    const nueva = await reservasRepo.createAreaComun(condominioId, payload);
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'AREA_COMUN_CREADA',
      entidad: 'areas_comunes',
      entidadId: nueva.id,
      datosNuevos: nueva
    });
    return nueva;
  }

  async updateAreaComun(condominioId, areaId, data, usuarioId, file = null) {
    const anterior = await reservasRepo.getAreaComunById(condominioId, areaId);
    if (!anterior) {
      throw { statusCode: 404, message: 'Área común no encontrada', code: 'NOT_FOUND' };
    }

    const payload = { ...data };
    if (payload.nombre !== undefined) {
      const trimmed = String(payload.nombre).trim();
      if (!trimmed) {
        throw { statusCode: 400, message: 'El nombre del área común es obligatorio', code: 'VALIDATION_ERROR' };
      }
      payload.nombre = trimmed;
    }

    const removeFoto = payload.eliminar_foto === 'true' || payload.eliminar_foto === true;
    if (file) {
      payload.foto_url = await this.saveAreaFoto(file);
    } else if (removeFoto) {
      payload.foto_url = null;
    }

    const actualizada = await reservasRepo.updateAreaComun(condominioId, areaId, payload);

    if ((file || removeFoto) && anterior.foto_url && anterior.foto_url.startsWith('/uploads/')) {
      await storageService.deleteFile(anterior.foto_url);
    }

    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'AREA_COMUN_ACTUALIZADA',
      entidad: 'areas_comunes',
      entidadId: areaId,
      datosAnteriores: anterior,
      datosNuevos: actualizada
    });

    return actualizada;
  }

  async listarReservas(condominioId, query) {
    return reservasRepo.listarReservas(condominioId, query);
  }

  async getMisUnidades(condominioId, usuarioId) {
    return reservasRepo.getUnidadesUsuario(condominioId, usuarioId);
  }

  async crearReserva(condominioId, data, usuarioId, file = null, userRole = null) {
    const area_comun_id = parseInt(data.area_comun_id, 10);
    let unidad_id = data.unidad_id ? parseInt(data.unidad_id, 10) : null;
    const { fecha_reserva, hora_inicio, hora_fin } = data;

    // Auto-resolución inteligente de unidad si el usuario tiene unidades asignadas (ej. residentes/inquilinos)
    const unidadesUsuario = await reservasRepo.getUnidadesUsuario(condominioId, usuarioId);
    if (!unidad_id && unidadesUsuario.length > 0) {
      unidad_id = unidadesUsuario[0].id;
    } else if (unidad_id && unidadesUsuario.length > 0 && userRole !== 'SUPER_ADMIN' && userRole !== 'ADMIN') {
      const pertenece = unidadesUsuario.some(u => u.id === unidad_id);
      if (!pertenece) {
        unidad_id = unidadesUsuario[0].id;
      }
    }

    if (!area_comun_id || !unidad_id || !fecha_reserva || !hora_inicio || !hora_fin) {
      throw { statusCode: 400, message: 'Todos los campos de horario, área y unidad son requeridos', code: 'VALIDATION_ERROR' };
    }

    // Obtener reglas de reserva vigentes del condominio
    const reglas = await reservasRepo.getReglas(condominioId);

    // 1. REGLA DE NEGOCIO: Validar que el usuario o unidad NO esté en mora (si está habilitado)
    if (reglas.bloquear_morosos) {
      const enMora = await reservasRepo.checkUsuarioEnMora(condominioId, unidad_id, reglas.dias_tolerancia_mora || 0);
      if (enMora) {
        const mensajeBloqueo = reglas.mensaje_personalizado_bloqueo ||
          'No es posible realizar reservas: la unidad registra expensas pendientes o en mora según las reglas del condominio.';
        throw {
          statusCode: 403,
          message: mensajeBloqueo,
          code: 'RESIDENT_IN_ARREARS'
        };
      }
    }

    // 2. REGLA DE NEGOCIO: Límite de reservas simultáneas activas (UNIDAD vs USUARIO vs AMBOS)
    const ignorarLimite = data.ignorar_limite_activas === 'true' || data.ignorar_limite_activas === true;
    const maxLimite = reglas.max_reservas_activas_por_unidad;
    const criterio = (reglas.criterio_limite_activas || 'UNIDAD').toUpperCase();

    if (maxLimite && maxLimite > 0 && !ignorarLimite) {
      if (criterio === 'USUARIO' || criterio === 'AMBOS') {
        const activasUser = await reservasRepo.countReservasActivasPorUsuario(condominioId, usuarioId);
        if (activasUser >= maxLimite) {
          throw {
            statusCode: 403,
            message: `El usuario ya cuenta con ${activasUser} reserva(s) activa(s). El límite configurado es de ${maxLimite} reserva(s) simultáneas por persona (puede modificarlo en Reglas de Reserva).`,
            code: 'MAX_RESERVAS_EXCEEDED'
          };
        }
      }

      if (criterio === 'UNIDAD' || criterio === 'AMBOS') {
        const activasUnidad = await reservasRepo.countReservasActivasPorUnidad(condominioId, unidad_id);
        if (activasUnidad >= maxLimite) {
          const unidadInfo = await reservasRepo.getUnidadById(unidad_id);
          const nom = unidadInfo ? ` (${unidadInfo.codigo})` : ` #${unidad_id}`;
          throw {
            statusCode: 403,
            message: `El departamento seleccionado${nom} ya cuenta con ${activasUnidad} reserva(s) activa(s). El límite configurado es de ${maxLimite} reserva(s) simultáneas por departamento.`,
            code: 'MAX_RESERVAS_EXCEEDED'
          };
        }
      }
    }

    // 3. REGLA DE NEGOCIO: Anticipación mínima y máxima de reserva
    const fechaHoraInicioStr = `${fecha_reserva}T${hora_inicio.length === 5 ? hora_inicio + ':00' : hora_inicio}`;
    const inicioDate = new Date(fechaHoraInicioStr);
    const ahora = new Date();

    if (!isNaN(inicioDate.getTime())) {
      const diffMs = inicioDate.getTime() - ahora.getTime();
      const diffHoras = diffMs / (1000 * 60 * 60);

      if (reglas.anticipacion_minima_horas && reglas.anticipacion_minima_horas > 0) {
        if (diffHoras < reglas.anticipacion_minima_horas) {
          throw {
            statusCode: 400,
            message: `Las reservas requieren un mínimo de ${reglas.anticipacion_minima_horas} hora(s) de anticipación.`,
            code: 'MIN_ADVANCE_TIME_ERROR'
          };
        }
      }

      if (reglas.anticipacion_maxima_dias && reglas.anticipacion_maxima_dias > 0) {
        const diffDias = diffMs / (1000 * 60 * 60 * 24);
        if (diffDias > reglas.anticipacion_maxima_dias) {
          throw {
            statusCode: 400,
            message: `No se permite reservar con más de ${reglas.anticipacion_maxima_dias} días de anticipación.`,
            code: 'MAX_ADVANCE_TIME_ERROR'
          };
        }
      }
    }

    // 4. REGLA DE NEGOCIO: Evitar reservas solapadas
    const haySolapamiento = await reservasRepo.checkSolapamiento(area_comun_id, fecha_reserva, hora_inicio, hora_fin);
    if (haySolapamiento) {
      throw {
        statusCode: 409,
        message: 'El área común seleccionada ya se encuentra reservada en el horario solicitado.',
        code: 'OVERLAPPING_RESERVATION'
      };
    }

    // Obtener detalles del área común (nombre, costo y garantía)
    const { rows: areaRows } = await query('SELECT nombre, costo_reserva, garantia FROM areas_comunes WHERE id = $1', [area_comun_id]);
    const area = areaRows[0] || {};
    const costo = parseFloat(area.costo_reserva || 0);
    const garantia = parseFloat(area.garantia || 0);
    const costoTotal = costo;

    let metodo_pago = data.metodo_pago || 'QR_TRANSFERENCIA';
    const referencia_pago = data.referencia_pago ? String(data.referencia_pago).trim() : null;
    let comprobante_url = null;
    let cargo_adicional_id = null;
    let estado = 'CONFIRMADA';

    // Manejo de modalidad flexible según costo
    if (costoTotal <= 0 && garantia <= 0) {
      metodo_pago = 'GRATIS';
      estado = 'CONFIRMADA';
    } else {
      // Costo > 0: Modalidad Flexible
      if (metodo_pago === 'CARGO_EXPENSA') {
        const desc = `Reserva ${area.nombre || 'Área Común'} (${fecha_reserva} ${hora_inicio}-${hora_fin})`;
        const cargo = await reservasRepo.crearCargoAdicional(condominioId, unidad_id, desc, costoTotal);
        cargo_adicional_id = cargo.id;
        estado = 'CONFIRMADA';
      } else {
        // QR_TRANSFERENCIA
        metodo_pago = 'QR_TRANSFERENCIA';
        if (file) {
          comprobante_url = await this.saveComprobante(file);
        } else if (data.comprobante_url) {
          comprobante_url = data.comprobante_url;
        }
        estado = data.confirmar_inmediato === 'true' || data.confirmar_inmediato === true ? 'CONFIRMADA' : 'PENDIENTE';
      }
    }

    const reserva = await reservasRepo.crearReserva({
      area_comun_id,
      condominio_id: condominioId,
      unidad_id,
      usuario_id: usuarioId,
      fecha_reserva,
      hora_inicio,
      hora_fin,
      estado,
      costo_total: costoTotal,
      metodo_pago,
      comprobante_url,
      referencia_pago,
      monto_garantia: garantia,
      cargo_adicional_id
    });

    emitToCondominio(condominioId, 'reserva.creada', reserva);

    await notificationService.notifyUser(usuarioId, {
      condominioId,
      titulo: estado === 'CONFIRMADA' ? 'Reserva Confirmada' : 'Reserva Registrada (Pendiente de Validación)',
      mensaje: estado === 'CONFIRMADA'
        ? `Su reserva para ${area.nombre || 'el espacio'} el ${fecha_reserva} ha sido confirmada exitosamente.`
        : `Su reserva para ${area.nombre || 'el espacio'} está registrada. Pendiente de validación de pago.`,
      tipo: 'RESERVA_CONFIRMADA',
      dataPayload: { reservaId: reserva.id }
    });

    return reserva;
  }

  async validarPagoReserva(id, condominioId, { accion, motivoRechazo }, usuarioId) {
    if (!['APROBAR', 'RECHAZAR'].includes(accion)) {
      throw { statusCode: 400, message: 'Acción no válida. Use APROBAR o RECHAZAR.', code: 'INVALID_ACTION' };
    }

    const reserva = await reservasRepo.getReservaById(id, condominioId);
    if (!reserva) {
      throw { statusCode: 404, message: 'Reserva no encontrada', code: 'NOT_FOUND' };
    }

    const actualizada = await reservasRepo.validarPagoReserva(id, condominioId, { accion, motivoRechazo, usuarioId });

    if (accion === 'APROBAR') {
      emitToCondominio(condominioId, 'reserva.aprobada', actualizada);
      await notificationService.notifyUser(reserva.usuario_id, {
        condominioId,
        titulo: 'Comprobante de Reserva Aprobado',
        mensaje: `Su comprobante para ${reserva.area_nombre} el día ${reserva.fecha_reserva} ha sido aprobado. ¡Turno confirmado!`,
        tipo: 'RESERVA_CONFIRMADA',
        dataPayload: { reservaId: id }
      });
    } else {
      if (reserva.cargo_adicional_id) {
        await query('DELETE FROM cargos_adicionales WHERE id = $1 AND aplicado_en_expensa_id IS NULL', [reserva.cargo_adicional_id]);
      }
      emitToCondominio(condominioId, 'reserva.rechazada', actualizada);
      await notificationService.notifyUser(reserva.usuario_id, {
        condominioId,
        titulo: 'Comprobante de Reserva Observado',
        mensaje: `Su comprobante para ${reserva.area_nombre} fue rechazado: ${motivoRechazo || 'Comprobante no válido o ilegible'}.`,
        tipo: 'RESERVA_RECHAZADA',
        dataPayload: { reservaId: id }
      });
    }

    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: accion === 'APROBAR' ? 'PAGO_RESERVA_APROBADO' : 'PAGO_RESERVA_RECHAZADO',
      entidad: 'reservas',
      entidadId: id,
      datosAnteriores: reserva,
      datosNuevos: actualizada
    });

    return actualizada;
  }

  async subirComprobante(id, condominioId, file, referenciaPago, usuarioId) {
    const reserva = await reservasRepo.getReservaById(id, condominioId);
    if (!reserva) {
      throw { statusCode: 404, message: 'Reserva no encontrada', code: 'NOT_FOUND' };
    }
    if (!file && !referenciaPago) {
      throw { statusCode: 400, message: 'Debe adjuntar una imagen o número de referencia.', code: 'FILE_REQUIRED' };
    }
    const comprobanteUrl = file ? await this.saveComprobante(file) : null;
    const actualizada = await reservasRepo.actualizarComprobante(id, condominioId, comprobanteUrl, referenciaPago);

    emitToCondominio(condominioId, 'reserva.comprobante_subido', actualizada);
    return actualizada;
  }

  async cancelarReserva(id, condominioId, motivo, usuarioId) {
    const reserva = await reservasRepo.cancelarReserva(id, condominioId, motivo);
    if (!reserva) {
      throw { statusCode: 404, message: 'Reserva no encontrada', code: 'NOT_FOUND' };
    }

    emitToCondominio(condominioId, 'reserva.cancelada', reserva);
    return reserva;
  }

  async deleteAreaComun(condominioId, areaId, usuarioId) {
    const res = await reservasRepo.deleteAreaComun(condominioId, areaId);
    if (!res) throw { statusCode: 404, message: 'Área común no encontrada', code: 'NOT_FOUND' };
    await auditoriaService.registrar({
      usuarioId,
      accion: 'AREA_COMUN_ELIMINADA',
      entidad: 'areas_comunes',
      entidadId: areaId
    });
    return true;
  }

  async getReglas(condominioId) {
    return reservasRepo.getReglas(condominioId);
  }

  async updateReglas(condominioId, data, usuarioId) {
    const anterior = await reservasRepo.getReglas(condominioId);
    const actualizadas = await reservasRepo.updateReglas(condominioId, data);
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'REGLAS_RESERVAS_ACTUALIZADAS',
      entidad: 'reglas_reservas_condominio',
      entidadId: actualizadas.id,
      datosAnteriores: anterior,
      datosNuevos: actualizadas
    });
    return actualizadas;
  }
}

const reservasService = new ReservasService();

// Controller
class ReservasController {
  async getAreasComunes(req, res, next) {
    try {
      const areas = await reservasService.getAreasComunes(req.condominioId);
      return successResponse(res, areas);
    } catch (error) {
      next(error);
    }
  }

  async createAreaComun(req, res, next) {
    try {
      const area = await reservasService.createAreaComun(req.condominioId, req.body, req.user.usuario_id, req.file);
      return successResponse(res, area, 'Área común registrada con éxito', 201);
    } catch (error) {
      next(error);
    }
  }

  async updateAreaComun(req, res, next) {
    try {
      const area = await reservasService.updateAreaComun(req.condominioId, req.params.id, req.body, req.user.usuario_id, req.file);
      return successResponse(res, area, 'Área común actualizada con éxito');
    } catch (error) {
      next(error);
    }
  }

  async deleteAreaComun(req, res, next) {
    try {
      await reservasService.deleteAreaComun(req.condominioId, req.params.id, req.user.usuario_id);
      return successResponse(res, null, 'Área común dada de baja correctamente');
    } catch (error) {
      next(error);
    }
  }

  async listar(req, res, next) {
    try {
      const page = parseInt(req.query.page, 10) || 1;
      const limit = parseInt(req.query.limit, 10) || 50;
      const { items, total } = await reservasService.listarReservas(req.condominioId, { ...req.query, page, limit });
      return paginateResponse(res, items, total, page, limit);
    } catch (error) {
      next(error);
    }
  }

  async crear(req, res, next) {
    try {
      const userRole = req.rol || req.user.rol_id;
      const nueva = await reservasService.crearReserva(req.condominioId, req.body, req.user.usuario_id, req.file, userRole);
      const msg = nueva.estado === 'CONFIRMADA' ? 'Reserva confirmada exitosamente' : 'Reserva registrada. Pendiente de validación de comprobante.';
      return successResponse(res, nueva, msg, 201);
    } catch (error) {
      next(error);
    }
  }

  async getMisUnidades(req, res, next) {
    try {
      const unidades = await reservasService.getMisUnidades(req.condominioId, req.user.usuario_id);
      return successResponse(res, unidades, 'Unidades asignadas obtenidas con éxito');
    } catch (error) {
      next(error);
    }
  }

  async validarPagoReserva(req, res, next) {
    try {
      const { accion, motivo } = req.body;
      const resValidada = await reservasService.validarPagoReserva(
        req.params.id,
        req.condominioId,
        { accion, motivoRechazo: motivo },
        req.user.usuario_id
      );
      return successResponse(res, resValidada, `Pago de reserva ${accion === 'APROBAR' ? 'aprobado' : 'rechazado'} con éxito`);
    } catch (error) {
      next(error);
    }
  }

  async subirComprobante(req, res, next) {
    try {
      const { referencia } = req.body;
      const actualizada = await reservasService.subirComprobante(
        req.params.id,
        req.condominioId,
        req.file,
        referencia,
        req.user.usuario_id
      );
      return successResponse(res, actualizada, 'Comprobante registrado exitosamente');
    } catch (error) {
      next(error);
    }
  }

  async cancelar(req, res, next) {
    try {
      const { motivo } = req.body;
      const cancelada = await reservasService.cancelarReserva(req.params.id, req.condominioId, motivo, req.user.usuario_id);
      return successResponse(res, cancelada, 'Reserva cancelada correctamente');
    } catch (error) {
      next(error);
    }
  }

  async getReglas(req, res, next) {
    try {
      const reglas = await reservasService.getReglas(req.condominioId);
      return successResponse(res, reglas);
    } catch (error) {
      next(error);
    }
  }

  async updateReglas(req, res, next) {
    try {
      const reglas = await reservasService.updateReglas(req.condominioId, req.body, req.user.usuario_id);
      return successResponse(res, reglas, 'Políticas y reglas de reservas actualizadas correctamente');
    } catch (error) {
      next(error);
    }
  }
}

const reservasController = new ReservasController();

module.exports = {
  reservasRepo,
  reservasService,
  reservasController
};
