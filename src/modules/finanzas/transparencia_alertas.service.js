const { query } = require('../../config/db');
const storageService = require('../../services/storage.service');
const notificationService = require('../../services/notification.service');
const emailService = require('../../services/email.service');
const auditoriaService = require('../auditoria/auditoria.service');

class TransparenciaAlertasService {
  // --- CONFIGURACIÓN Y EJECUCIÓN DE ALERTAS (RF-07) ---
  async getConfigAlertas(condominioId) {
    try {
      const { rows } = await query(
        `SELECT * FROM configuracion_alertas WHERE condominio_id = $1`,
        [condominioId]
      );
      if (rows[0]) return rows[0];
    } catch (err) {
      if (err.code !== '42P01') throw err;
    }
    return {
      condominio_id: condominioId,
      dias_aviso_vencimiento: 5,
      notificar_mora: true,
      enviar_email: false,
      ultima_ejecucion: null
    };
  }

  async updateConfigAlertas(condominioId, data, usuarioId) {
    const dias = Math.max(0, Math.min(60, parseInt(data.dias_aviso_vencimiento ?? 5, 10) || 5));
    const notificarMora = data.notificar_mora !== false;
    const enviarEmail = Boolean(data.enviar_email);

    const { rows } = await query(
      `INSERT INTO configuracion_alertas (condominio_id, dias_aviso_vencimiento, notificar_mora, enviar_email, updated_at)
       VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
       ON CONFLICT (condominio_id) DO UPDATE
         SET dias_aviso_vencimiento = EXCLUDED.dias_aviso_vencimiento,
             notificar_mora = EXCLUDED.notificar_mora,
             enviar_email = EXCLUDED.enviar_email,
             updated_at = CURRENT_TIMESTAMP
       RETURNING *;`,
      [condominioId, dias, notificarMora, enviarEmail]
    );

    await auditoriaService.registrar({
      condominioId,
      usuarioId,
      accion: 'CONFIGURAR_ALERTAS_VENCIMIENTO',
      entidad: 'configuracion_alertas',
      entidadId: condominioId,
      datosNuevos: rows[0]
    });

    return rows[0];
  }

  async ejecutarAlertasCondominio(condominioId) {
    const config = await this.getConfigAlertas(condominioId);
    const diasAviso = config.dias_aviso_vencimiento ?? 5;

    // 1. Expensas próximas a vencer (dentro de X días)
    const { rows: porVencer } = await query(
      `SELECT e.id, e.unidad_id, e.periodo, e.saldo_pendiente, e.fecha_vencimiento,
              u.codigo as unidad_codigo
       FROM expensas e
       JOIN unidades u ON e.unidad_id = u.id
       WHERE e.condominio_id = $1
         AND e.estado IN ('PENDIENTE', 'PARCIAL')
         AND e.saldo_pendiente > 0
         AND e.fecha_vencimiento >= CURRENT_DATE
         AND e.fecha_vencimiento <= (CURRENT_DATE + ($2 || ' days')::INTERVAL)`,
      [condominioId, diasAviso]
    );

    // 2. Expensas en mora vencida
    let enMora = [];
    if (config.notificar_mora) {
      const moraRes = await query(
        `SELECT e.id, e.unidad_id, e.periodo, e.saldo_pendiente, e.fecha_vencimiento,
                u.codigo as unidad_codigo
         FROM expensas e
         JOIN unidades u ON e.unidad_id = u.id
         WHERE e.condominio_id = $1
           AND e.estado IN ('PENDIENTE', 'PARCIAL', 'EN_MORA')
           AND e.saldo_pendiente > 0
           AND e.fecha_vencimiento < CURRENT_DATE`,
        [condominioId]
      );
      enMora = moraRes.rows;
    }

    let notificacionesEnviadas = 0;

    const notificarUnidad = async (exp, esMora) => {
      const { rows: residentes } = await query(
        `SELECT DISTINCT usr.id as usuario_id, p.email, p.nombres
         FROM contratos_residencia cr
         JOIN personas p ON cr.persona_id = p.id
         JOIN usuarios usr ON usr.persona_id = p.id
         WHERE cr.unidad_id = $1 AND cr.estado = 'ACTIVO'`,
        [exp.unidad_id]
      );

      const titulo = esMora
        ? `⚠️ Mora Vencida - Unidad ${exp.unidad_codigo}`
        : `⏰ Recordatorio de Vencimiento - Unidad ${exp.unidad_codigo}`;

      const fechaStr = new Date(exp.fecha_vencimiento).toISOString().split('T')[0];
      const mensaje = esMora
        ? `Tu expensa del período ${exp.periodo} por Bs. ${exp.saldo_pendiente} venció el ${fechaStr}. Por favor regulariza tu pago.`
        : `Tu expensa del período ${exp.periodo} por Bs. ${exp.saldo_pendiente} vence el ${fechaStr}.`;

      for (const r of residentes) {
        const resNotif = await notificationService.notifyUser(r.usuario_id, {
          condominioId,
          titulo,
          mensaje,
          tipo: esMora ? 'ALERTA_MORA' : 'RECORDATORIO_VENCIMIENTO',
          dataPayload: { expensaId: exp.id, unidadId: exp.unidad_id, periodo: exp.periodo }
        });
        if (resNotif) notificacionesEnviadas++;

        if (config.enviar_email && r.email) {
          await emailService.sendMail({
            to: r.email,
            subject: titulo,
            text: `Hola ${r.nombres || 'Residente'},\n\n${mensaje}\n\nSaludos,\nAdministración del Condominio`
          });
        }
      }
    };

    for (const exp of porVencer) {
      await notificarUnidad(exp, false);
    }
    for (const exp of enMora) {
      await notificarUnidad(exp, true);
    }

    await query(
      `INSERT INTO configuracion_alertas (condominio_id, dias_aviso_vencimiento, notificar_mora, enviar_email, ultima_ejecucion)
       VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
       ON CONFLICT (condominio_id) DO UPDATE
         SET ultima_ejecucion = CURRENT_TIMESTAMP`,
      [condominioId, diasAviso, config.notificar_mora, config.enviar_email]
    );

    return {
      por_vencer: porVencer.length,
      en_mora: enMora.length,
      notificaciones_enviadas: notificacionesEnviadas
    };
  }

  async ejecutarAlertasTodosCondominios() {
    const { rows: condos } = await query(`SELECT id FROM condominios WHERE estado = 'ACTIVO' AND deleted_at IS NULL`);
    const resumen = [];
    for (const c of condos) {
      try {
        const r = await this.ejecutarAlertasCondominio(c.id);
        resumen.push({ condominio_id: c.id, ...r });
      } catch (err) {
        console.error(`[ALERTAS CRON] Error en condominio ${c.id}:`, err.message);
      }
    }
    return resumen;
  }

  // --- TRANSPARENCIA DE GASTOS / RENDICIÓN DE CUENTAS ---
  async listarEgresos(condominioId, { categoria } = {}) {
    try {
      let sql = `
        SELECT et.*, concat(p.nombres, ' ', p.apellidos) as registrado_por_nombre
        FROM egresos_transparencia et
        LEFT JOIN usuarios usr ON et.registrado_por = usr.id
        LEFT JOIN personas p ON usr.persona_id = p.id
        WHERE et.condominio_id = $1
      `;
      const params = [condominioId];
      if (categoria) {
        sql += ` AND et.categoria = $2`;
        params.push(categoria);
      }
      sql += ` ORDER BY et.fecha_gasto DESC, et.id DESC LIMIT 100`;

      const { rows } = await query(sql, params);
      const totalRes = await query(
        `SELECT COALESCE(SUM(monto), 0) as total_egresos FROM egresos_transparencia WHERE condominio_id = $1`,
        [condominioId]
      );

      return {
        items: rows,
        total_egresos: parseFloat(totalRes.rows[0]?.total_egresos || 0)
      };
    } catch (err) {
      if (err.code === '42P01') {
        return { items: [], total_egresos: 0 };
      }
      throw err;
    }
  }

  async registrarEgreso(condominioId, data, file, usuarioId) {
    if (!data.concepto || data.monto === undefined) {
      throw { statusCode: 400, message: 'concepto y monto son requeridos', code: 'VALIDATION_ERROR' };
    }

    let comprobanteUrl = null;
    if (file) {
      comprobanteUrl = await storageService.saveFile(file, 'egresos');
    }

    const { rows } = await query(
      `INSERT INTO egresos_transparencia
       (condominio_id, concepto, categoria, proveedor, monto, fecha_gasto, comprobante_url, notas, registrado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *;`,
      [
        condominioId,
        data.concepto.trim(),
        (data.categoria || 'MANTENIMIENTO').toUpperCase(),
        data.proveedor?.trim() || null,
        parseFloat(data.monto || 0),
        data.fecha_gasto || new Date().toISOString().split('T')[0],
        comprobanteUrl,
        data.notas?.trim() || null,
        usuarioId
      ]
    );

    await auditoriaService.registrar({
      condominioId,
      usuarioId,
      accion: 'REGISTRAR_EGRESO_TRANSPARENCIA',
      entidad: 'egresos_transparencia',
      entidadId: rows[0].id,
      datosNuevos: rows[0]
    });

    return rows[0];
  }

  async eliminarEgreso(id, condominioId, usuarioId) {
    const { rows } = await query(
      `DELETE FROM egresos_transparencia WHERE id = $1 AND condominio_id = $2 RETURNING *;`,
      [id, condominioId]
    );
    if (!rows[0]) {
      throw { statusCode: 404, message: 'Egreso no encontrado', code: 'NOT_FOUND' };
    }
    await auditoriaService.registrar({
      condominioId,
      usuarioId,
      accion: 'ELIMINAR_EGRESO_TRANSPARENCIA',
      entidad: 'egresos_transparencia',
      entidadId: id,
      datosAnteriores: rows[0]
    });
    return rows[0];
  }

  // --- REPORTE FINANCIERO UNIFICADO (RF-08) ---
  async getReporteFinanciero(condominioId, periodo) {
    const targetPeriodo = periodo || new Date().toISOString().slice(0, 7);

    const { rows: ingresosRows } = await query(
      `SELECT COALESCE(SUM(monto), 0) as total_ingresos
       FROM pagos
       WHERE condominio_id = $1 AND estado = 'APROBADO'`,
      [condominioId]
    );

    let egresosRows = [];
    let egresosDetalle = [];
    try {
      const egRes = await query(
        `SELECT COALESCE(SUM(monto), 0) as total_egresos
         FROM egresos_transparencia
         WHERE condominio_id = $1`,
        [condominioId]
      );
      egresosRows = egRes.rows;

      const egDet = await query(
        `SELECT concepto, categoria, proveedor, monto, fecha_gasto
         FROM egresos_transparencia
         WHERE condominio_id = $1
         ORDER BY fecha_gasto DESC
         LIMIT 100`,
        [condominioId]
      );
      egresosDetalle = egDet.rows;
    } catch (err) {
      if (err.code !== '42P01') throw err;
    }

    const { rows: morososRows } = await query(
      `SELECT u.codigo as unidad_codigo, e.periodo, e.monto_total, e.saldo_pendiente, e.fecha_vencimiento, e.estado
       FROM expensas e
       JOIN unidades u ON e.unidad_id = u.id
       WHERE e.condominio_id = $1 AND e.saldo_pendiente > 0
       ORDER BY e.fecha_vencimiento ASC, u.codigo ASC`,
      [condominioId]
    );

    const ingresos = parseFloat(ingresosRows[0]?.total_ingresos || 0);
    const egresos = parseFloat(egresosRows[0]?.total_egresos || 0);

    return {
      periodo: targetPeriodo,
      generado_en: new Date().toISOString(),
      resumen: {
        ingresos,
        egresos,
        saldo_neto: ingresos - egresos,
        unidades_con_deuda: morososRows.length
      },
      morosos: morososRows,
      egresos_detalle: egresosDetalle
    };
  }
}

module.exports = new TransparenciaAlertasService();
