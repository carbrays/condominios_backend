const { query } = require('../../config/db');

class FinanzasRepository {
  async getConceptosGasto(condominioId) {
    const { rows } = await query(
      `SELECT * FROM conceptos_gasto WHERE condominio_id = $1 AND activo = TRUE ORDER BY nombre ASC`,
      [condominioId]
    );
    return rows;
  }

  async createConceptoGasto(condominioId, data) {
    const { rows } = await query(
      `INSERT INTO conceptos_gasto (condominio_id, nombre, tipo, descripcion, activo)
       VALUES ($1, $2, $3, $4, TRUE)
       RETURNING *;`,
      [condominioId, data.nombre, data.tipo || 'ORDINARIA', data.descripcion || null]
    );
    return rows[0];
  }

  async listarExpensas(condominioId, { periodo, unidadId, unidad_id, estado, search, page = 1, limit = 50 }) {
    const offset = (page - 1) * limit;
    const targetUnidadId = unidadId || unidad_id;
    let sql = `
      SELECT e.*, 
             u.codigo as unidad_codigo, u.alicuota,
             cg.nombre as concepto_nombre, cg.tipo as concepto_tipo,
             (e.estado != 'ANULADO' AND e.saldo_pendiente > 0 AND e.fecha_vencimiento < CURRENT_DATE) as esta_vencida
      FROM expensas e
      JOIN unidades u ON e.unidad_id = u.id
      LEFT JOIN conceptos_gasto cg ON e.concepto_id = cg.id
      WHERE e.condominio_id = $1
    `;
    const params = [condominioId];
    let idx = 2;

    if (periodo && periodo !== 'TODOS') {
      sql += ` AND e.periodo = $${idx++}`;
      params.push(periodo);
    }
    if (targetUnidadId) {
      sql += ` AND e.unidad_id = $${idx++}`;
      params.push(targetUnidadId);
    }
    if (estado && estado !== 'TODOS') {
      sql += ` AND e.estado = $${idx++}`;
      params.push(estado);
    }
    if (search && search.trim()) {
      sql += ` AND (u.codigo ILIKE $${idx} OR COALESCE(cg.nombre, 'Expensa Ordinaria Mensual') ILIKE $${idx} OR e.periodo ILIKE $${idx} OR COALESCE(e.notas, '') ILIKE $${idx})`;
      params.push(`%${search.trim()}%`);
      idx++;
    }

    const countRes = await query(`SELECT COUNT(*) FROM (${sql}) sub`, params);
    const total = parseInt(countRes.rows[0].count, 10);

    sql += ` ORDER BY e.periodo DESC, u.codigo ASC, e.id DESC LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, offset);

    const { rows } = await query(sql, params);
    return { items: rows, total, page, limit };
  }

  async getResumenExpensas(condominioId, periodo) {
    const params = [condominioId];
    let periodoFilter = '';
    if (periodo && periodo !== 'TODOS') {
      periodoFilter = ' AND e.periodo = $2';
      params.push(periodo);
    }

    const { rows } = await query(
      `SELECT
         COUNT(*) FILTER (WHERE e.estado != 'ANULADO') AS total_expensas,
         COALESCE(SUM(e.monto_total) FILTER (WHERE e.estado != 'ANULADO'), 0) AS total_facturado,
         COALESCE(SUM(e.saldo_pendiente) FILTER (WHERE e.estado != 'ANULADO'), 0) AS total_pendiente,
         COALESCE(SUM(GREATEST(0, e.monto_total - e.saldo_pendiente)) FILTER (WHERE e.estado != 'ANULADO'), 0) AS total_cobrado,
         COALESCE(SUM(e.saldo_pendiente) FILTER (WHERE e.estado != 'ANULADO' AND e.saldo_pendiente > 0 AND (e.estado = 'EN_MORA' OR e.fecha_vencimiento < CURRENT_DATE)), 0) AS monto_en_mora,
         COUNT(DISTINCT e.unidad_id) FILTER (WHERE e.estado != 'ANULADO' AND e.saldo_pendiente > 0 AND (e.estado = 'EN_MORA' OR e.fecha_vencimiento < CURRENT_DATE)) AS unidades_en_mora,
         COUNT(DISTINCT e.unidad_id) FILTER (WHERE e.estado != 'ANULADO' AND e.saldo_pendiente > 0) AS unidades_con_deuda
       FROM expensas e
       WHERE e.condominio_id = $1 ${periodoFilter}`,
      params
    );

    const { rows: periodosRows } = await query(
      `SELECT DISTINCT periodo FROM expensas WHERE condominio_id = $1 ORDER BY periodo DESC`,
      [condominioId]
    );

    const { rows: condoRows } = await query(
      `SELECT porcentaje_mora_mensual FROM condominios WHERE id = $1`,
      [condominioId]
    );

    const r = rows[0] || {};
    const totalFacturado = parseFloat(r.total_facturado || 0);
    const totalCobrado = parseFloat(r.total_cobrado || 0);
    const porcentajeCumplimiento = totalFacturado > 0 ? Math.round((totalCobrado / totalFacturado) * 100) : 100;

    return {
      total_expensas: parseInt(r.total_expensas || 0, 10),
      total_facturado: totalFacturado,
      total_cobrado: totalCobrado,
      total_pendiente: parseFloat(r.total_pendiente || 0),
      monto_en_mora: parseFloat(r.monto_en_mora || 0),
      unidades_en_mora: parseInt(r.unidades_en_mora || 0, 10),
      unidades_con_deuda: parseInt(r.unidades_con_deuda || 0, 10),
      porcentaje_cumplimiento: porcentajeCumplimiento,
      porcentaje_mora_mensual: parseFloat(condoRows[0]?.porcentaje_mora_mensual || 0),
      periodos: periodosRows.map(p => p.periodo)
    };
  }

  async existeExpensa(condominioId, unidadId, periodo, conceptoId) {
    if (conceptoId) {
      const { rows } = await query(
        `SELECT id FROM expensas WHERE condominio_id = $1 AND unidad_id = $2 AND periodo = $3 AND concepto_id = $4 AND estado != 'ANULADO' LIMIT 1`,
        [condominioId, unidadId, periodo, conceptoId]
      );
      return rows.length > 0;
    }
    const { rows } = await query(
      `SELECT id FROM expensas WHERE condominio_id = $1 AND unidad_id = $2 AND periodo = $3 AND concepto_id IS NULL AND estado != 'ANULADO' LIMIT 1`,
      [condominioId, unidadId, periodo]
    );
    return rows.length > 0;
  }

  async anularExpensa(id, condominioId, motivo) {
    const { rows } = await query(
      `UPDATE expensas
       SET estado = 'ANULADO',
           saldo_pendiente = 0.00,
           notas = CASE WHEN $3::text IS NOT NULL AND $3::text != '' THEN COALESCE(notas || ' | ', '') || 'ANULADA: ' || $3::text ELSE notas END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND condominio_id = $2
       RETURNING *;`,
      [id, condominioId, motivo || null]
    );
    return rows[0] || null;
  }

  async procesarMoraCondominio(condominioId) {
    const { rows: condoRows } = await query(
      `SELECT porcentaje_mora_mensual FROM condominios WHERE id = $1`,
      [condominioId]
    );
    const porcentajeMora = parseFloat(condoRows[0]?.porcentaje_mora_mensual || 0);

    const { rows: vencidas } = await query(
      `SELECT id, monto_base, monto_mora, monto_total, saldo_pendiente, estado
       FROM expensas
       WHERE condominio_id = $1
         AND estado IN ('PENDIENTE', 'PARCIAL', 'EN_MORA')
         AND saldo_pendiente > 0
         AND fecha_vencimiento < CURRENT_DATE`,
      [condominioId]
    );

    let marcadasMora = 0;
    let conRecargo = 0;

    for (const exp of vencidas) {
      const yaTieneMora = parseFloat(exp.monto_mora || 0) > 0;
      let nuevoMora = parseFloat(exp.monto_mora || 0);
      let nuevoTotal = parseFloat(exp.monto_total);
      let nuevoSaldo = parseFloat(exp.saldo_pendiente);

      if (porcentajeMora > 0 && !yaTieneMora) {
        const recargo = Math.round(parseFloat(exp.monto_base) * (porcentajeMora / 100) * 100) / 100;
        if (recargo > 0) {
          nuevoMora = recargo;
          nuevoTotal = Math.round((nuevoTotal + recargo) * 100) / 100;
          nuevoSaldo = Math.round((nuevoSaldo + recargo) * 100) / 100;
          conRecargo++;
        }
      }

      if (exp.estado !== 'EN_MORA' || nuevoMora !== parseFloat(exp.monto_mora || 0)) {
        await query(
          `UPDATE expensas
           SET estado = 'EN_MORA',
               monto_mora = $1,
               monto_total = $2,
               saldo_pendiente = $3,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $4 AND condominio_id = $5`,
          [nuevoMora, nuevoTotal, nuevoSaldo, exp.id, condominioId]
        );
        marcadasMora++;
      }
    }

    return {
      total_vencidas: vencidas.length,
      actualizadas: marcadasMora,
      con_recargo_aplicado: conRecargo,
      porcentaje_mora_mensual: porcentajeMora
    };
  }

  async findExpensaById(id, condominioId) {
    const { rows } = await query(
      `SELECT e.*, u.codigo as unidad_codigo, u.alicuota,
              cg.nombre as concepto_nombre
       FROM expensas e
       JOIN unidades u ON e.unidad_id = u.id
       LEFT JOIN conceptos_gasto cg ON e.concepto_id = cg.id
       WHERE e.id = $1 AND e.condominio_id = $2`,
      [id, condominioId]
    );
    return rows[0] || null;
  }

  async crearExpensa(data) {
    const { rows } = await query(
      `INSERT INTO expensas 
       (condominio_id, unidad_id, concepto_id, periodo, monto_base, monto_mora, monto_descuento, monto_total, saldo_pendiente, fecha_emision, fecha_vencimiento, estado, notas)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *;`,
      [
        data.condominio_id,
        data.unidad_id,
        data.concepto_id || null,
        data.periodo,
        data.monto_base,
        data.monto_mora || 0.00,
        data.monto_descuento || 0.00,
        data.monto_total,
        data.saldo_pendiente,
        data.fecha_emision,
        data.fecha_vencimiento,
        data.estado || 'PENDIENTE',
        data.notas || null
      ]
    );
    return rows[0];
  }

  async getEstadoDeCuenta(condominioId, unidadId) {
    // 1. Obtener datos de la unidad
    const { rows: unitRows } = await query(
      `SELECT u.id, u.codigo, u.alicuota, c.nombre as condominio_nombre, c.porcentaje_mora_mensual
       FROM unidades u
       JOIN condominios c ON u.condominio_id = c.id
       WHERE u.id = $1 AND u.condominio_id = $2`,
      [unidadId, condominioId]
    );
    if (!unitRows[0]) return null;

    // 2. Historial de Expensas
    const { rows: expensas } = await query(
      `SELECT e.*, cg.nombre as concepto_nombre
       FROM expensas e
       LEFT JOIN conceptos_gasto cg ON e.concepto_id = cg.id
       WHERE e.unidad_id = $1 AND e.condominio_id = $2
       ORDER BY e.periodo DESC`,
      [unidadId, condominioId]
    );

    // 3. Historial de Pagos
    const { rows: pagos } = await query(
      `SELECT p.*, per.nombres, per.apellidos
       FROM pagos p
       JOIN usuarios u ON p.usuario_id = u.id
       JOIN personas per ON u.persona_id = per.id
       WHERE p.unidad_id = $1 AND p.condominio_id = $2
       ORDER BY p.fecha_pago DESC`,
      [unidadId, condominioId]
    );

    // 4. Calcular saldos
    let saldoTotalPendiente = 0;
    let moraTotal = 0;
    expensas.forEach(exp => {
      saldoTotalPendiente += parseFloat(exp.saldo_pendiente);
      moraTotal += parseFloat(exp.monto_mora || 0);
    });

    return {
      unidad: unitRows[0],
      saldo_actual: saldoTotalPendiente,
      mora_acumulada: moraTotal,
      expensas,
      pagos
    };
  }
}

module.exports = new FinanzasRepository();
