const { query, getClient } = require('../../config/db');

class UnidadesRepository {
  async listar(condominioId, { tipo, estado, bloque_id, disponibilidad, search, page = 1, limit = 50 }) {
    const offset = (page - 1) * limit;
    let sql = `
      SELECT u.id, u.condominio_id, u.bloque_id, u.piso_id, u.codigo, u.alicuota, u.metros_cuadrados, u.estado, u.observaciones,
             b.nombre as bloque_nombre,
             p.numero as piso_numero, p.nombre as piso_nombre,
             t.nombre as tipo_nombre, t.id as tipo_id,
             (
               SELECT json_agg(json_build_object(
                 'id', up.id,
                 'persona_id', per.id,
                 'ci', per.ci,
                 'nombres', per.nombres,
                 'apellidos', per.apellidos,
                 'nombre_completo', concat(per.nombres, ' ', per.apellidos),
                 'telefono', per.telefono,
                 'email', per.email,
                 'folio_real', up.folio_real,
                 'porcentaje', up.porcentaje_propiedad,
                 'es_representante_legal', up.es_representante_legal
               ) ORDER BY up.es_representante_legal DESC, up.id ASC)
               FROM unidad_propietarios up
               JOIN personas per ON up.persona_id = per.id
               WHERE up.unidad_id = u.id AND up.estado = 'ACTIVO'
             ) as propietarios,
             (
               SELECT json_build_object(
                 'persona_id', per.id,
                 'ci', per.ci,
                 'nombres', per.nombres,
                 'apellidos', per.apellidos,
                 'nombre_completo', concat(per.nombres, ' ', per.apellidos),
                 'telefono', per.telefono,
                 'tipo', cr.tipo,
                 'fecha_inicio', cr.fecha_inicio,
                 'fecha_fin', cr.fecha_fin
               )
               FROM contratos_residencia cr
               JOIN personas per ON cr.persona_id = per.id
               WHERE cr.unidad_id = u.id AND cr.estado = 'ACTIVO'
               ORDER BY cr.id DESC LIMIT 1
             ) as residente_actual
      FROM unidades u
      LEFT JOIN bloques b ON u.bloque_id = b.id
      LEFT JOIN pisos p ON u.piso_id = p.id
      JOIN tipos_unidad t ON u.tipo_unidad_id = t.id
      WHERE u.condominio_id = $1 AND u.deleted_at IS NULL
    `;
    const params = [condominioId];
    let idx = 2;

    if (tipo) {
      sql += ` AND u.tipo_unidad_id = $${idx++}`;
      params.push(tipo);
    }
    if (estado) {
      sql += ` AND u.estado = $${idx++}`;
      params.push(estado);
    }
    if (bloque_id) {
      sql += ` AND u.bloque_id = $${idx++}`;
      params.push(bloque_id);
    }
    if (disponibilidad === 'DISPONIBLE') {
      sql += ` AND u.estado = 'DISPONIBLE' AND NOT EXISTS (
        SELECT 1 FROM unidad_propietarios up_d WHERE up_d.unidad_id = u.id AND up_d.estado = 'ACTIVO'
      )`;
    } else if (disponibilidad === 'NO_DISPONIBLE') {
      sql += ` AND (u.estado <> 'DISPONIBLE' OR EXISTS (
        SELECT 1 FROM unidad_propietarios up_d WHERE up_d.unidad_id = u.id AND up_d.estado = 'ACTIVO'
      ))`;
    }
    if (search) {
      sql += ` AND (
        u.codigo ILIKE $${idx}
        OR b.nombre ILIKE $${idx}
        OR EXISTS (
          SELECT 1 FROM unidad_propietarios up2
          JOIN personas p2 ON up2.persona_id = p2.id
          WHERE up2.unidad_id = u.id AND up2.estado = 'ACTIVO'
            AND (concat(p2.nombres, ' ', p2.apellidos) ILIKE $${idx} OR p2.ci ILIKE $${idx})
        )
        OR EXISTS (
          SELECT 1 FROM contratos_residencia cr2
          JOIN personas p3 ON cr2.persona_id = p3.id
          WHERE cr2.unidad_id = u.id AND cr2.estado = 'ACTIVO'
            AND (concat(p3.nombres, ' ', p3.apellidos) ILIKE $${idx} OR p3.ci ILIKE $${idx})
        )
      )`;
      params.push(`%${search}%`);
      idx++;
    }

    const countRes = await query(`SELECT COUNT(*) FROM (${sql}) sub`, params);
    const total = parseInt(countRes.rows[0].count, 10);

    sql += ` ORDER BY u.codigo ASC LIMIT $${idx++} OFFSET $${idx++}`;
    params.push(limit, offset);

    const { rows } = await query(sql, params);
    return { items: rows, total, page, limit };
  }

  async getResumen(condominioId) {
    const { rows } = await query(
      `SELECT COUNT(*)::int AS total_unidades,
              COALESCE(SUM(u.alicuota), 0)::numeric(10,4) AS suma_alicuotas,
              COUNT(*) FILTER (WHERE u.estado = 'OCUPADA')::int AS ocupadas,
              COUNT(*) FILTER (WHERE u.estado = 'DISPONIBLE' AND NOT EXISTS (
                SELECT 1 FROM unidad_propietarios up WHERE up.unidad_id = u.id AND up.estado = 'ACTIVO'
              ))::int AS disponibles,
              COUNT(*) FILTER (WHERE EXISTS (
                SELECT 1 FROM unidad_propietarios up WHERE up.unidad_id = u.id AND up.estado = 'ACTIVO'
              ))::int AS con_propietario
       FROM unidades u
       WHERE u.condominio_id = $1 AND u.deleted_at IS NULL`,
      [condominioId]
    );
    const row = rows[0] || { total_unidades: 0, suma_alicuotas: 0, ocupadas: 0, disponibles: 0, con_propietario: 0 };
    return {
      total_unidades: Number(row.total_unidades) || 0,
      suma_alicuotas: Number(row.suma_alicuotas) || 0,
      ocupadas: Number(row.ocupadas) || 0,
      disponibles: Number(row.disponibles) || 0,
      con_propietario: Number(row.con_propietario) || 0
    };
  }

  async getMisUnidades(condominioId, personaId) {
    const { rows } = await query(
      `SELECT u.id, u.condominio_id, u.bloque_id, u.piso_id, u.codigo, u.alicuota, u.metros_cuadrados, u.estado,
              b.nombre as bloque_nombre,
              p.numero as piso_numero, p.nombre as piso_nombre,
              t.nombre as tipo_nombre, t.id as tipo_id,
              up_me.porcentaje_propiedad as mi_porcentaje,
              up_me.folio_real as mi_folio_real,
              (
                SELECT json_agg(json_build_object(
                  'id', cr.id,
                  'persona_id', per.id,
                  'ci', per.ci,
                  'ci_expedicion', per.ci_expedicion,
                  'nombres', per.nombres,
                  'apellidos', per.apellidos,
                  'telefono', per.telefono,
                  'email', per.email,
                  'tipo', cr.tipo,
                  'fecha_inicio', cr.fecha_inicio,
                  'fecha_fin', cr.fecha_fin,
                  'estado', cr.estado,
                  'responsable_pago', cr.responsable_pago,
                  'permisos', cr.permisos
                ) ORDER BY cr.id DESC)
                FROM contratos_residencia cr
                JOIN personas per ON cr.persona_id = per.id
                WHERE cr.unidad_id = u.id
              ) as contratos_residencia
       FROM unidades u
       JOIN unidad_propietarios up_me ON up_me.unidad_id = u.id AND up_me.persona_id = $2 AND up_me.estado = 'ACTIVO'
       LEFT JOIN bloques b ON u.bloque_id = b.id
       LEFT JOIN pisos p ON u.piso_id = p.id
       JOIN tipos_unidad t ON u.tipo_unidad_id = t.id
       WHERE u.condominio_id = $1 AND u.deleted_at IS NULL
       ORDER BY u.codigo ASC`,
      [condominioId, personaId]
    );
    return rows;
  }

  async esPropietarioDeUnidad(unidadId, personaId, condominioId) {
    if (!personaId) return false;
    const { rows } = await query(
      `SELECT 1
       FROM unidad_propietarios up
       JOIN unidades u ON up.unidad_id = u.id
       WHERE up.unidad_id = $1 AND up.persona_id = $2 AND up.estado = 'ACTIVO'
         AND u.condominio_id = $3 AND u.deleted_at IS NULL
       LIMIT 1`,
      [Number(unidadId), Number(personaId), condominioId]
    );
    return rows.length > 0;
  }

  async esPropietarioEnCondominio(personaId, condominioId) {
    if (!personaId) return false;
    const { rows } = await query(
      `SELECT 1
       FROM unidad_propietarios up
       JOIN unidades u ON up.unidad_id = u.id
       WHERE up.persona_id = $1 AND up.estado = 'ACTIVO'
         AND u.condominio_id = $2 AND u.deleted_at IS NULL
       LIMIT 1`,
      [Number(personaId), condominioId]
    );
    return rows.length > 0;
  }

  async buscarPersonaPorCiParaInquilino(ci, condominioId) {
    const { rows } = await query(
      `SELECT p.id, p.ci, p.ci_expedicion, p.nombres, p.apellidos, p.telefono, p.email,
              EXISTS (
                SELECT 1 FROM documentos_legales dl
                WHERE dl.persona_id = p.id AND dl.condominio_id = $2 AND dl.tipo_documento = 'CI_ANVERSO'
              ) as tiene_ci_anverso
       FROM personas p
       WHERE p.ci = $1 AND p.deleted_at IS NULL
       LIMIT 1`,
      [ci.trim(), condominioId]
    );
    return rows[0] || null;
  }

  async findById(id, condominioId) {
    const { rows } = await query(
      `SELECT u.*, 
              b.nombre as bloque_nombre,
              p.numero as piso_numero, p.nombre as piso_nombre,
              t.nombre as tipo_nombre
       FROM unidades u
       LEFT JOIN bloques b ON u.bloque_id = b.id
       LEFT JOIN pisos p ON u.piso_id = p.id
       JOIN tipos_unidad t ON u.tipo_unidad_id = t.id
       WHERE u.id = $1 AND u.condominio_id = $2 AND u.deleted_at IS NULL`,
      [id, condominioId]
    );
    if (!rows[0]) return null;

    // Obtener propietarios
    const propRes = await query(
      `SELECT up.*, p.ci, p.nombres, p.apellidos, p.email, p.telefono
       FROM unidad_propietarios up
       JOIN personas p ON up.persona_id = p.id
       WHERE up.unidad_id = $1
       ORDER BY up.estado ASC, up.id DESC`,
      [id]
    );

    // Obtener contratos de residencia
    const contRes = await query(
      `SELECT cr.*, p.ci, p.nombres, p.apellidos, p.email, p.telefono
       FROM contratos_residencia cr
       JOIN personas p ON cr.persona_id = p.id
       WHERE cr.unidad_id = $1
       ORDER BY cr.estado ASC, cr.id DESC`,
      [id]
    );

    return {
      ...rows[0],
      propietarios: propRes.rows,
      contratos_residencia: contRes.rows
    };
  }

  async create(data) {
    try {
      const { rows } = await query(
        `INSERT INTO unidades (condominio_id, bloque_id, piso_id, tipo_unidad_id, codigo, alicuota, metros_cuadrados, estado, observaciones)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *;`,
        [
          data.condominio_id,
          data.bloque_id || null,
          data.piso_id || null,
          data.tipo_unidad_id,
          data.codigo,
          data.alicuota ?? 0.0000,
          data.metros_cuadrados || null,
          data.estado || 'DISPONIBLE',
          data.observaciones || null
        ]
      );
      return rows[0];
    } catch (error) {
      if (error.code === '23505') {
        throw { statusCode: 409, message: `Ya existe una unidad con el código "${data.codigo}" en este condominio`, code: 'CONFLICT' };
      }
      throw error;
    }
  }

  async update(id, condominioId, data) {
    const hasBloque = Object.prototype.hasOwnProperty.call(data, 'bloque_id');
    const hasPiso = Object.prototype.hasOwnProperty.call(data, 'piso_id');
    try {
      const { rows } = await query(
        `UPDATE unidades
         SET bloque_id = CASE WHEN $11 THEN $1 ELSE bloque_id END,
             piso_id = CASE WHEN $12 THEN $2 ELSE piso_id END,
             tipo_unidad_id = COALESCE($3, tipo_unidad_id),
             codigo = COALESCE($4, codigo),
             alicuota = COALESCE($5, alicuota),
             metros_cuadrados = COALESCE($6, metros_cuadrados),
             estado = COALESCE($7, estado),
             observaciones = COALESCE($8, observaciones),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $9 AND condominio_id = $10 AND deleted_at IS NULL
         RETURNING *;`,
        [
          data.bloque_id ?? null,
          data.piso_id ?? null,
          data.tipo_unidad_id,
          data.codigo,
          data.alicuota,
          data.metros_cuadrados,
          data.estado,
          data.observaciones,
          id,
          condominioId,
          hasBloque,
          hasPiso
        ]
      );
      return rows[0] || null;
    } catch (error) {
      if (error.code === '23505') {
        throw { statusCode: 409, message: `Ya existe otra unidad con el código "${data.codigo}" en este condominio`, code: 'CONFLICT' };
      }
      throw error;
    }
  }

  async tieneDependenciasActivas(id, condominioId) {
    const expRes = await query(
      `SELECT COUNT(*)::int AS total
       FROM expensas
       WHERE unidad_id = $1 AND condominio_id = $2 AND saldo_pendiente > 0`,
      [id, condominioId]
    );
    const contRes = await query(
      `SELECT COUNT(*)::int AS total
       FROM contratos_residencia
       WHERE unidad_id = $1 AND estado = 'ACTIVO'`,
      [id]
    );
    return {
      expensasPendientes: Number(expRes.rows[0]?.total || 0),
      contratosActivos: Number(contRes.rows[0]?.total || 0)
    };
  }

  async softDelete(id, condominioId, deletedBy) {
    await query(
      `UPDATE unidades SET deleted_at = CURRENT_TIMESTAMP, deleted_by = $3 WHERE id = $1 AND condominio_id = $2`,
      [id, condominioId, deletedBy]
    );
  }

  async darBajaPropietario(unidadId, propId, condominioId) {
    const { rows } = await query(
      `UPDATE unidad_propietarios up
       SET estado = 'HISTORICO', updated_at = CURRENT_TIMESTAMP
       FROM unidades u
       WHERE up.id = $1
         AND up.unidad_id = $2
         AND up.unidad_id = u.id
         AND u.condominio_id = $3
         AND u.deleted_at IS NULL
         AND up.estado = 'ACTIVO'
       RETURNING up.*;`,
      [propId, unidadId, condominioId]
    );
    return rows[0] || null;
  }

  async actualizarPropietario(unidadId, propId, data, condominioId) {
    const client = await getClient();
    try {
      await client.query('BEGIN');

      const existingRes = await client.query(
        `SELECT up.*
         FROM unidad_propietarios up
         JOIN unidades u ON up.unidad_id = u.id
         WHERE up.id = $1 AND up.unidad_id = $2 AND u.condominio_id = $3 AND u.deleted_at IS NULL AND up.estado = 'ACTIVO'`,
        [propId, unidadId, condominioId]
      );
      if (!existingRes.rows[0]) {
        await client.query('ROLLBACK');
        return null;
      }

      let porcentaje = existingRes.rows[0].porcentaje_propiedad;
      if (data.porcentaje_propiedad !== undefined && data.porcentaje_propiedad !== null && data.porcentaje_propiedad !== '') {
        porcentaje = Number(data.porcentaje_propiedad);
        if (Number.isNaN(porcentaje) || porcentaje <= 0 || porcentaje > 100) {
          throw { statusCode: 400, message: 'El porcentaje de propiedad debe estar entre 0.01 y 100', code: 'VALIDATION_ERROR' };
        }
        const otrosRes = await client.query(
          `SELECT COALESCE(SUM(porcentaje_propiedad), 0) AS total
           FROM unidad_propietarios
           WHERE unidad_id = $1 AND estado = 'ACTIVO' AND id <> $2`,
          [unidadId, propId]
        );
        const totalOtros = parseFloat(otrosRes.rows[0]?.total || 0);
        if (totalOtros + porcentaje > 100.01) {
          throw {
            statusCode: 409,
            message: `Los demás copropietarios ya suman ${totalOtros}%. El total no puede superar 100%.`,
            code: 'CONFLICT'
          };
        }
      }

      const esTitular = data.es_titular_principal !== undefined
        ? (data.es_titular_principal !== false && data.es_titular_principal !== 'false')
        : existingRes.rows[0].es_representante_legal;

      const { rows } = await client.query(
        `UPDATE unidad_propietarios
         SET porcentaje_propiedad = $1,
             es_representante_legal = $2,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $3
         RETURNING *;`,
        [porcentaje, esTitular, propId]
      );

      await client.query('COMMIT');
      return rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async finalizarContratoResidencia(unidadId, contratoId, condominioId) {
    const client = await getClient();
    try {
      await client.query('BEGIN');

      const { rows } = await client.query(
        `UPDATE contratos_residencia cr
         SET estado = 'FINALIZADO',
             fecha_fin = COALESCE(cr.fecha_fin, CURRENT_DATE),
             updated_at = CURRENT_TIMESTAMP
         FROM unidades u
         WHERE cr.id = $1
           AND cr.unidad_id = $2
           AND cr.unidad_id = u.id
           AND u.condominio_id = $3
           AND u.deleted_at IS NULL
           AND cr.estado = 'ACTIVO'
         RETURNING cr.*;`,
        [contratoId, unidadId, condominioId]
      );

      if (!rows[0]) {
        await client.query('ROLLBACK');
        return null;
      }

      const activosRes = await client.query(
        `SELECT COUNT(*)::int AS total FROM contratos_residencia WHERE unidad_id = $1 AND estado = 'ACTIVO'`,
        [unidadId]
      );
      if (Number(activosRes.rows[0]?.total || 0) === 0) {
        await client.query(
          `UPDATE unidades SET estado = 'DISPONIBLE', updated_at = CURRENT_TIMESTAMP
           WHERE id = $1 AND condominio_id = $2 AND estado = 'OCUPADA'`,
          [unidadId, condominioId]
        );
      }

      await client.query('COMMIT');
      return rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async prorratearAlicuotasPorM2(condominioId) {
    const client = await getClient();
    try {
      await client.query('BEGIN');

      const { rows: unidades } = await client.query(
        `SELECT id, codigo, metros_cuadrados
         FROM unidades
         WHERE condominio_id = $1 AND deleted_at IS NULL AND COALESCE(metros_cuadrados, 0) > 0
         ORDER BY codigo ASC`,
        [condominioId]
      );

      if (unidades.length === 0) {
        throw {
          statusCode: 400,
          message: 'No hay unidades con metros cuadrados mayores a 0 para prorratear',
          code: 'VALIDATION_ERROR'
        };
      }

      const totalM2 = unidades.reduce((acc, u) => acc + parseFloat(u.metros_cuadrados), 0);
      let acumulado = 0;
      const actualizadas = [];

      for (let i = 0; i < unidades.length; i++) {
        const u = unidades[i];
        let alicuota;
        if (i === unidades.length - 1) {
          alicuota = Math.max(0, Math.round((1 - acumulado) * 10000) / 10000);
        } else {
          alicuota = Math.round((parseFloat(u.metros_cuadrados) / totalM2) * 10000) / 10000;
          acumulado = Math.round((acumulado + alicuota) * 10000) / 10000;
        }

        const { rows } = await client.query(
          `UPDATE unidades SET alicuota = $1, updated_at = CURRENT_TIMESTAMP
           WHERE id = $2 AND condominio_id = $3
           RETURNING id, codigo, alicuota, metros_cuadrados`,
          [alicuota, u.id, condominioId]
        );
        actualizadas.push(rows[0]);
      }

      await client.query('COMMIT');
      return { total_m2: Math.round(totalM2 * 100) / 100, unidades_actualizadas: actualizadas.length };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async createLote(items, condominioId) {
    const client = await getClient();
    try {
      await client.query('BEGIN');

      const bloquesRes = await client.query(
        'SELECT id, LOWER(TRIM(nombre)) AS nombre_norm FROM bloques WHERE condominio_id = $1 AND deleted_at IS NULL',
        [condominioId]
      );
      const bloquesMap = new Map(bloquesRes.rows.map(b => [b.nombre_norm, b.id]));

      const pisosRes = await client.query(
        'SELECT id, bloque_id, numero FROM pisos WHERE condominio_id = $1',
        [condominioId]
      );
      const pisosMap = new Map(
        pisosRes.rows.map(p => [`${p.bloque_id || 'null'}:${Number(p.numero)}`, p.id])
      );

      const creadas = [];
      for (const item of items) {
        let bloqueId = item.bloque_id || null;
        if (!bloqueId && item.bloque_nombre) {
          const norm = item.bloque_nombre.trim().toLowerCase();
          if (bloquesMap.has(norm)) {
            bloqueId = bloquesMap.get(norm);
          } else {
            const bRes = await client.query(
              `INSERT INTO bloques (condominio_id, nombre) VALUES ($1, $2) RETURNING id`,
              [condominioId, item.bloque_nombre.trim()]
            );
            bloqueId = bRes.rows[0].id;
            bloquesMap.set(norm, bloqueId);
          }
        }

        let pisoId = item.piso_id || null;
        if (!pisoId && item.piso_numero !== undefined && item.piso_numero !== null) {
          const num = Number(item.piso_numero);
          const pisoKey = `${bloqueId || 'null'}:${num}`;
          if (pisosMap.has(pisoKey)) {
            pisoId = pisosMap.get(pisoKey);
          } else {
            const nombrePiso = item.piso_nombre
              || (num === 0 ? 'Planta Baja (PB)' : num < 0 ? `Subsuelo ${Math.abs(num)}` : `Piso ${num}`);
            const pRes = await client.query(
              `INSERT INTO pisos (condominio_id, bloque_id, numero, nombre) VALUES ($1, $2, $3, $4) RETURNING id`,
              [condominioId, bloqueId, num, nombrePiso]
            );
            pisoId = pRes.rows[0].id;
            pisosMap.set(pisoKey, pisoId);
          }
        }

        const { rows } = await client.query(
          `INSERT INTO unidades (condominio_id, bloque_id, piso_id, tipo_unidad_id, codigo, alicuota, metros_cuadrados, estado, observaciones)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING *;`,
          [
            condominioId,
            bloqueId,
            pisoId,
            item.tipo_unidad_id || 'DEPARTAMENTO',
            item.codigo.trim(),
            item.alicuota ?? 0,
            item.metros_cuadrados || null,
            item.estado || 'DISPONIBLE',
            item.observaciones || null
          ]
        );
        creadas.push(rows[0]);
      }

      await client.query('COMMIT');
      return creadas;
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') {
        throw { statusCode: 409, message: 'El lote contiene un código de unidad duplicado o ya existente en el condominio', code: 'CONFLICT' };
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async asignarPropietario(data) {
    const { rows } = await query(
      `INSERT INTO unidad_propietarios (unidad_id, persona_id, porcentaje_propiedad, es_representante_legal, fecha_adquisicion, folio_real, estado)
       VALUES ($1, $2, $3, $4, COALESCE($5, CURRENT_DATE), $6, 'ACTIVO')
       RETURNING *;`,
      [
        data.unidad_id,
        data.persona_id,
        data.porcentaje_propiedad || 100.00,
        data.es_representante_legal !== false,
        data.fecha_adquisicion || null,
        data.folio_real || null
      ]
    );
    return rows[0];
  }

  async crearContratoResidencia(data, condominioId) {
    const client = await getClient();
    try {
      await client.query('BEGIN');

      const unidadRes = await client.query(
        'SELECT id FROM unidades WHERE id = $1 AND condominio_id = $2 AND deleted_at IS NULL',
        [data.unidad_id, condominioId]
      );
      if (!unidadRes.rows[0]) {
        throw { statusCode: 404, message: 'Unidad no encontrada en este condominio', code: 'NOT_FOUND' };
      }

      let personaId = data.persona_id ? Number(data.persona_id) : null;
      if (personaId) {
        const personaRes = await client.query(
          'SELECT id FROM personas WHERE id = $1 AND deleted_at IS NULL',
          [personaId]
        );
        if (!personaRes.rows[0]) {
          throw { statusCode: 404, message: 'La persona seleccionada no existe', code: 'NOT_FOUND' };
        }
      } else {
        const ci = (data.ci || '').trim();
        const nombres = (data.nombres || '').trim();
        const apellidos = (data.apellidos || '').trim();
        const telefono = (data.telefono || '').trim() || null;
        const email = (data.email || '').trim() || null;

        if (!ci || !nombres || !apellidos) {
          throw { statusCode: 400, message: 'CI, nombres y apellidos son obligatorios para registrar al residente', code: 'VALIDATION_ERROR' };
        }

        const existente = await client.query(
          'SELECT id FROM personas WHERE ci = $1 AND deleted_at IS NULL',
          [ci]
        );
        if (existente.rows[0]) {
          throw { statusCode: 409, message: `Ya existe una persona registrada con el CI ${ci}. Búscala por CI para vincularla.`, code: 'CONFLICT' };
        }

        const nuevaPersona = await client.query(
          `INSERT INTO personas (ci, ci_expedicion, nombres, apellidos, telefono, email)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id;`,
          [ci, (data.ci_expedicion || 'SC').trim(), nombres, apellidos, telefono, email]
        );
        personaId = nuevaPersona.rows[0].id;
      }

      // Finalizar contratos activos previos de la unidad para evitar múltiples residentes principales solapados
      await client.query(
        `UPDATE contratos_residencia
         SET estado = 'FINALIZADO', updated_at = CURRENT_TIMESTAMP
         WHERE unidad_id = $1 AND estado = 'ACTIVO'`,
        [data.unidad_id]
      );

      const { rows } = await client.query(
        `INSERT INTO contratos_residencia (unidad_id, persona_id, tipo, fecha_inicio, fecha_fin, responsable_pago, observaciones, estado)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVO')
         RETURNING *;`,
        [
          data.unidad_id,
          personaId,
          data.tipo || 'INQUILINO',
          data.fecha_inicio,
          data.fecha_fin || null,
          data.responsable_pago !== false,
          data.observaciones || null
        ]
      );

      await client.query(
        `UPDATE unidades SET estado = 'OCUPADA', updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND condominio_id = $2`,
        [data.unidad_id, condominioId]
      );

      await client.query('COMMIT');
      return rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async getTiposUnidad() {
    const { rows } = await query('SELECT * FROM tipos_unidad ORDER BY id ASC');
    return rows;
  }

  async getBloques(condominioId) {
    const { rows } = await query(
      'SELECT * FROM bloques WHERE condominio_id = $1 AND deleted_at IS NULL ORDER BY nombre ASC',
      [condominioId]
    );
    return rows;
  }

  async findBloqueById(id, condominioId) {
    const { rows } = await query(
      'SELECT * FROM bloques WHERE id = $1 AND condominio_id = $2 AND deleted_at IS NULL',
      [id, condominioId]
    );
    return rows[0] || null;
  }

  async createBloque({ condominio_id, nombre, descripcion }) {
    const { rows } = await query(
      `INSERT INTO bloques (condominio_id, nombre, descripcion)
       VALUES ($1, $2, $3)
       RETURNING *;`,
      [condominio_id, nombre, descripcion || null]
    );
    return rows[0];
  }

  async updateBloque(id, condominioId, { nombre, descripcion }) {
    const { rows } = await query(
      `UPDATE bloques
       SET nombre = COALESCE($1, nombre),
           descripcion = COALESCE($2, descripcion),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $3 AND condominio_id = $4 AND deleted_at IS NULL
       RETURNING *;`,
      [nombre, descripcion, id, condominioId]
    );
    return rows[0] || null;
  }

  async softDeleteBloque(id, condominioId, deletedBy) {
    await query(
      `UPDATE bloques SET deleted_at = CURRENT_TIMESTAMP, deleted_by = $3 WHERE id = $1 AND condominio_id = $2`,
      [id, condominioId, deletedBy]
    );
  }

  async getPisos(condominioId, bloqueId = null) {
    let sql = `
      SELECT p.*, b.nombre as bloque_nombre
      FROM pisos p
      LEFT JOIN bloques b ON p.bloque_id = b.id AND b.deleted_at IS NULL
      WHERE p.condominio_id = $1
    `;
    const params = [condominioId];
    if (bloqueId) {
      sql += ` AND p.bloque_id = $2`;
      params.push(bloqueId);
    }
    sql += ` ORDER BY COALESCE(b.nombre, ''), p.numero ASC, p.id ASC`;
    const { rows } = await query(sql, params);
    return rows;
  }

  async findPisoById(id, condominioId) {
    const { rows } = await query(
      'SELECT * FROM pisos WHERE id = $1 AND condominio_id = $2',
      [id, condominioId]
    );
    return rows[0] || null;
  }

  async createPiso({ condominio_id, bloque_id, numero, nombre }) {
    const { rows } = await query(
      `INSERT INTO pisos (condominio_id, bloque_id, numero, nombre)
       VALUES ($1, $2, $3, $4)
       RETURNING *;`,
      [condominio_id, bloque_id || null, numero, nombre || null]
    );
    return rows[0];
  }

  async updatePiso(id, condominioId, data) {
    const hasBloque = Object.prototype.hasOwnProperty.call(data, 'bloque_id');
    const { rows } = await query(
      `UPDATE pisos
       SET bloque_id = CASE WHEN $5 THEN $1 ELSE bloque_id END,
           numero = COALESCE($2, numero),
           nombre = COALESCE($3, nombre)
       WHERE id = $4 AND condominio_id = $6
       RETURNING *;`,
      [data.bloque_id ?? null, data.numero, data.nombre, id, hasBloque, condominioId]
    );
    return rows[0] || null;
  }

  async deletePiso(id, condominioId) {
    await query(
      'DELETE FROM pisos WHERE id = $1 AND condominio_id = $2',
      [id, condominioId]
    );
  }
}

module.exports = new UnidadesRepository();
