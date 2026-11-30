const unidadesRepo = require('./unidades.repository');
const auditoriaService = require('../auditoria/auditoria.service');
const storageService = require('../../services/storage.service');
const { getClient } = require('../../config/db');

const ESTADOS_VALIDOS = new Set(['DISPONIBLE', 'OCUPADA', 'EN_MANTENIMIENTO', 'RESERVADA']);

class UnidadesService {
  async listar(condominioId, query) {
    return unidadesRepo.listar(condominioId, query);
  }

  async getResumen(condominioId) {
    return unidadesRepo.getResumen(condominioId);
  }

  async findById(id, condominioId) {
    const unidad = await unidadesRepo.findById(id, condominioId);
    if (!unidad) {
      throw { statusCode: 404, message: 'Unidad no encontrada', code: 'NOT_FOUND' };
    }
    return unidad;
  }

  _normalizarCodigo(codigo) {
    return String(codigo || '')
      .trim()
      .replace(/\s+/g, '-')
      .toUpperCase();
  }

  _validarAlicuota(alicuota) {
    const num = Number(alicuota);
    if (Number.isNaN(num) || num < 0 || num > 1) {
      throw { statusCode: 400, message: 'La alícuota debe estar entre 0% y 100%', code: 'VALIDATION_ERROR' };
    }
    return Math.round(num * 10000) / 10000;
  }

  _resolverAlicuota(data) {
    if (data.alicuota_porcentaje !== undefined && data.alicuota_porcentaje !== null && data.alicuota_porcentaje !== '') {
      const pct = Number(data.alicuota_porcentaje);
      if (Number.isNaN(pct) || pct < 0 || pct > 100) {
        throw { statusCode: 400, message: 'La alícuota en porcentaje debe estar entre 0% y 100%', code: 'VALIDATION_ERROR' };
      }
      return Math.round((pct / 100) * 10000) / 10000;
    }
    if (data.alicuota !== undefined && data.alicuota !== null && data.alicuota !== '') {
      return this._validarAlicuota(data.alicuota);
    }
    return 0;
  }

  async create(data, condominioId, usuarioId) {
    const codigo = this._normalizarCodigo(data.codigo);
    if (!codigo || !data.tipo_unidad_id) {
      throw { statusCode: 400, message: 'Código y tipo de unidad son requeridos', code: 'VALIDATION_ERROR' };
    }

    const alicuota = this._resolverAlicuota(data);

    if (data.estado && !ESTADOS_VALIDOS.has(data.estado)) {
      throw { statusCode: 400, message: 'Estado de unidad inválido', code: 'VALIDATION_ERROR' };
    }

    if (data.bloque_id) {
      const bloque = await unidadesRepo.findBloqueById(data.bloque_id, condominioId);
      if (!bloque) throw { statusCode: 400, message: 'El bloque seleccionado no pertenece al condominio', code: 'VALIDATION_ERROR' };
    }
    if (data.piso_id) {
      const piso = await unidadesRepo.findPisoById(data.piso_id, condominioId);
      if (!piso) throw { statusCode: 400, message: 'El piso seleccionado no pertenece al condominio', code: 'VALIDATION_ERROR' };
    }

    const payload = { ...data, codigo, alicuota, condominio_id: condominioId };
    const nueva = await unidadesRepo.create(payload);

    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'UNIDAD_CREADA',
      entidad: 'unidades',
      entidadId: nueva.id,
      datosNuevos: nueva
    });

    return nueva;
  }

  async update(id, condominioId, data, usuarioId) {
    const anterior = await this.findById(id, condominioId);
    const payload = { ...data };
    if (payload.codigo !== undefined) {
      const codigoNorm = this._normalizarCodigo(payload.codigo);
      if (!codigoNorm) {
        throw { statusCode: 400, message: 'El código de unidad no puede estar vacío', code: 'VALIDATION_ERROR' };
      }
      payload.codigo = codigoNorm;
    }
    if (
      (payload.alicuota_porcentaje !== undefined && payload.alicuota_porcentaje !== null && payload.alicuota_porcentaje !== '') ||
      (payload.alicuota !== undefined && payload.alicuota !== null && payload.alicuota !== '')
    ) {
      payload.alicuota = this._resolverAlicuota(payload);
    }
    if (payload.estado && !ESTADOS_VALIDOS.has(payload.estado)) {
      throw { statusCode: 400, message: 'Estado de unidad inválido', code: 'VALIDATION_ERROR' };
    }
    if (payload.bloque_id) {
      const bloque = await unidadesRepo.findBloqueById(payload.bloque_id, condominioId);
      if (!bloque) throw { statusCode: 400, message: 'El bloque seleccionado no pertenece al condominio', code: 'VALIDATION_ERROR' };
    }
    if (payload.piso_id) {
      const piso = await unidadesRepo.findPisoById(payload.piso_id, condominioId);
      if (!piso) throw { statusCode: 400, message: 'El piso seleccionado no pertenece al condominio', code: 'VALIDATION_ERROR' };
    }
    const actualizada = await unidadesRepo.update(id, condominioId, payload);

    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'UNIDAD_ACTUALIZADA',
      entidad: 'unidades',
      entidadId: id,
      datosAnteriores: anterior,
      datosNuevos: actualizada
    });

    return actualizada;
  }

  async softDelete(id, condominioId, usuarioId) {
    await this.findById(id, condominioId);

    const deps = await unidadesRepo.tieneDependenciasActivas(id, condominioId);
    if (deps.expensasPendientes > 0 || deps.contratosActivos > 0) {
      const motivos = [];
      if (deps.expensasPendientes > 0) motivos.push(`${deps.expensasPendientes} expensa(s) con saldo pendiente`);
      if (deps.contratosActivos > 0) motivos.push(`${deps.contratosActivos} contrato(s) de residencia activo(s)`);
      throw {
        statusCode: 409,
        message: `No se puede eliminar la unidad porque tiene ${motivos.join(' y ')}.`,
        code: 'CONFLICT'
      };
    }

    await unidadesRepo.softDelete(id, condominioId, usuarioId);

    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'UNIDAD_ELIMINADA',
      entidad: 'unidades',
      entidadId: id
    });

    return true;
  }

  async darBajaPropietario(unidadId, propId, condominioId, usuarioId) {
    const baja = await unidadesRepo.darBajaPropietario(unidadId, propId, condominioId);
    if (!baja) {
      throw { statusCode: 404, message: 'Registro de propietario activo no encontrado en esta unidad', code: 'NOT_FOUND' };
    }
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'PROPIETARIO_BAJA_HISTORICA',
      entidad: 'unidad_propietarios',
      entidadId: propId,
      datosNuevos: baja
    });
    return baja;
  }

  async actualizarPropietario(unidadId, propId, data, condominioId, usuarioId) {
    const actualizado = await unidadesRepo.actualizarPropietario(unidadId, propId, data, condominioId);
    if (!actualizado) {
      throw { statusCode: 404, message: 'Registro de propietario activo no encontrado en esta unidad', code: 'NOT_FOUND' };
    }
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'PROPIETARIO_ACTUALIZADO',
      entidad: 'unidad_propietarios',
      entidadId: propId,
      datosNuevos: actualizado
    });
    return actualizado;
  }

  async finalizarContratoResidencia(unidadId, contratoId, condominioId, usuarioId, user, rolId) {
    const esAdmin = await this._tienePermisoAdminUnidad(rolId, usuarioId);
    const esPropUnidad = await unidadesRepo.esPropietarioDeUnidad(unidadId, user?.persona_id, condominioId);
    if (!esAdmin && !esPropUnidad) {
      throw { statusCode: 403, message: 'Solo el administrador o el copropietario de la unidad pueden finalizar contratos.', code: 'FORBIDDEN' };
    }
    const finalizado = await unidadesRepo.finalizarContratoResidencia(unidadId, contratoId, condominioId);
    if (!finalizado) {
      throw { statusCode: 404, message: 'Contrato de residencia activo no encontrado en esta unidad', code: 'NOT_FOUND' };
    }
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'CONTRATO_RESIDENCIA_FINALIZADO',
      entidad: 'contratos_residencia',
      entidadId: contratoId,
      datosNuevos: finalizado
    });
    return finalizado;
  }

  async prorratearAlicuotasPorM2(condominioId, usuarioId) {
    const resultado = await unidadesRepo.prorratearAlicuotasPorM2(condominioId);
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'ALICUOTAS_PRORRATEADAS_M2',
      entidad: 'unidades',
      datosNuevos: resultado
    });
    return resultado;
  }

  async createLote(items, condominioId, usuarioId) {
    if (!Array.isArray(items) || items.length === 0) {
      throw { statusCode: 400, message: 'Debe enviar un arreglo de unidades para importar', code: 'VALIDATION_ERROR' };
    }
    if (items.length > 500) {
      throw { statusCode: 400, message: 'No se pueden importar más de 500 unidades por lote', code: 'VALIDATION_ERROR' };
    }

    const codigosVistos = new Set();
    const normalizados = items.map((item, idx) => {
      const codigo = this._normalizarCodigo(item.codigo);
      if (!codigo) {
        throw { statusCode: 400, message: `Fila ${idx + 1}: el código de unidad es requerido`, code: 'VALIDATION_ERROR' };
      }
      if (codigosVistos.has(codigo)) {
        throw { statusCode: 400, message: `Código duplicado en el lote: "${codigo}" (fila ${idx + 1})`, code: 'VALIDATION_ERROR' };
      }
      codigosVistos.add(codigo);

      const alicuota = this._resolverAlicuota(item);
      const tipo = (item.tipo_unidad_id || 'DEPARTAMENTO').trim().toUpperCase();
      const pisoNumero = item.piso_numero !== undefined && item.piso_numero !== null && item.piso_numero !== ''
        ? Number(item.piso_numero)
        : null;
      if (pisoNumero !== null && Number.isNaN(pisoNumero)) {
        throw { statusCode: 400, message: `Fila ${idx + 1} (${codigo}): el número de piso debe ser numérico`, code: 'VALIDATION_ERROR' };
      }

      return {
        ...item,
        codigo,
        tipo_unidad_id: tipo,
        alicuota,
        piso_numero: pisoNumero,
        piso_nombre: item.piso_nombre ? String(item.piso_nombre).trim() : null,
        metros_cuadrados: item.metros_cuadrados ? Number(item.metros_cuadrados) : null
      };
    });

    const creadas = await unidadesRepo.createLote(normalizados, condominioId);
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'UNIDADES_LOTE_IMPORTADAS',
      entidad: 'unidades',
      datosNuevos: { cantidad: creadas.length }
    });
    return creadas;
  }

  async asignarPropietario(data, files, condominioId, usuarioId) {
    if (!data.unidad_id) {
      throw { statusCode: 400, message: 'La unidad es requerida', code: 'VALIDATION_ERROR' };
    }

    const folioReal = (data.folio_real || '').trim();
    if (!folioReal) {
      throw { statusCode: 400, message: 'El número/matrícula de Folio Real es obligatorio (RF-02)', code: 'VALIDATION_ERROR' };
    }

    const folioFile = files?.folio_archivo?.[0] || null;
    const reutilizarFolio = data.reutilizar_folio === 'true' || data.reutilizar_folio === true;

    const unidad = await unidadesRepo.findById(data.unidad_id, condominioId);
    if (!unidad) {
      throw { statusCode: 404, message: 'Unidad no encontrada en este condominio', code: 'NOT_FOUND' };
    }

    const client = await getClient();
    const archivosGuardados = [];

    try {
      await client.query('BEGIN');

      if (!folioFile) {
        if (!reutilizarFolio) {
          throw { statusCode: 400, message: 'Debe adjuntar obligatoriamente la foto o PDF del Folio Real (RF-02)', code: 'VALIDATION_ERROR' };
        }
        const folioExistente = await client.query(
          `SELECT id FROM documentos_legales
           WHERE unidad_id = $1 AND condominio_id = $2 AND tipo_documento = 'FOLIO_REAL'
           LIMIT 1`,
          [Number(data.unidad_id), condominioId]
        );
        if (!folioExistente.rows[0]) {
          throw { statusCode: 400, message: 'La unidad no tiene un Folio Real previo. Debe adjuntar el archivo del Folio Real.', code: 'VALIDATION_ERROR' };
        }
      }

      let personaId = data.persona_id ? Number(data.persona_id) : null;

      if (personaId) {
        const pRes = await client.query(
          'SELECT * FROM personas WHERE id = $1 AND deleted_at IS NULL',
          [personaId]
        );
        const persona = pRes.rows[0];
        if (!persona) {
          throw { statusCode: 404, message: 'La persona seleccionada no existe', code: 'NOT_FOUND' };
        }

        const telefonoFinal = (data.telefono !== undefined ? data.telefono : persona.telefono)?.trim() || null;
        const emailFinal = (data.email !== undefined ? data.email : persona.email)?.trim() || null;

        if (!persona.ci) {
          throw { statusCode: 400, message: 'El copropietario debe tener Carnet de Identidad (CI)', code: 'VALIDATION_ERROR' };
        }
        if (!telefonoFinal && !emailFinal) {
          throw { statusCode: 400, message: 'Debe registrar al menos un dato de contacto (teléfono o correo)', code: 'VALIDATION_ERROR' };
        }

        if (data.telefono !== undefined || data.email !== undefined) {
          await client.query(
            `UPDATE personas SET telefono = $1, email = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
            [telefonoFinal, emailFinal, personaId]
          );
        }
      } else {
        const ci = (data.ci || '').trim();
        const nombres = (data.nombres || '').trim();
        const apellidos = (data.apellidos || '').trim();
        const telefono = (data.telefono || '').trim() || null;
        const email = (data.email || '').trim() || null;

        if (!ci || !nombres || !apellidos) {
          throw { statusCode: 400, message: 'CI, nombres y apellidos son obligatorios para registrar al copropietario', code: 'VALIDATION_ERROR' };
        }
        if (!telefono && !email) {
          throw { statusCode: 400, message: 'Debe proporcionar al menos un dato de contacto (teléfono o email)', code: 'VALIDATION_ERROR' };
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

      const ciAnverso = files?.ci_anverso?.[0] || null;
      if (!ciAnverso) {
        const ciExistente = await client.query(
          `SELECT id FROM documentos_legales
           WHERE persona_id = $1 AND condominio_id = $2 AND tipo_documento = 'CI_ANVERSO'
           LIMIT 1`,
          [personaId, condominioId]
        );
        if (!ciExistente.rows[0]) {
          throw { statusCode: 400, message: 'Debe adjuntar obligatoriamente la foto o PDF del Carnet de Identidad (Anverso).', code: 'VALIDATION_ERROR' };
        }
      }

      const porcentajePropiedad = data.porcentaje_propiedad !== undefined && data.porcentaje_propiedad !== ''
        ? Number(data.porcentaje_propiedad)
        : 100.00;
      if (Number.isNaN(porcentajePropiedad) || porcentajePropiedad <= 0 || porcentajePropiedad > 100) {
        throw { statusCode: 400, message: 'El porcentaje de propiedad debe estar entre 0.01 y 100', code: 'VALIDATION_ERROR' };
      }

      const sumaPropRes = await client.query(
        `SELECT COALESCE(SUM(porcentaje_propiedad), 0) AS total
         FROM unidad_propietarios
         WHERE unidad_id = $1 AND estado = 'ACTIVO'`,
        [Number(data.unidad_id)]
      );
      const totalActual = parseFloat(sumaPropRes.rows[0]?.total || 0);
      if (totalActual + porcentajePropiedad > 100.01) {
        throw {
          statusCode: 409,
          message: `La unidad ya tiene ${totalActual}% asignado a propietarios activos. No puede superar el 100%.`,
          code: 'CONFLICT'
        };
      }

      const propRes = await client.query(
        `INSERT INTO unidad_propietarios (unidad_id, persona_id, porcentaje_propiedad, es_representante_legal, fecha_adquisicion, folio_real, estado)
         VALUES ($1, $2, $3, $4, COALESCE($5, CURRENT_DATE), $6, 'ACTIVO')
         RETURNING *;`,
        [
          Number(data.unidad_id),
          personaId,
          porcentajePropiedad,
          data.es_titular_principal !== 'false' && data.es_titular_principal !== false,
          data.fecha_adquisicion || null,
          folioReal
        ]
      );
      const propiedad = propRes.rows[0];

      // Guardar archivo de Folio Real si fue adjuntado
      let folioUrl = null;
      if (folioFile) {
        folioUrl = await storageService.saveFile(folioFile, 'documentos');
        archivosGuardados.push(folioUrl);
        await client.query(
          `INSERT INTO documentos_legales (condominio_id, unidad_id, persona_id, tipo_documento, titulo, archivo_url, privado, subido_por)
           VALUES ($1, $2, $3, 'FOLIO_REAL', $4, $5, TRUE, $6)`,
          [
            condominioId,
            Number(data.unidad_id),
            personaId,
            `Folio Real ${folioReal}`,
            folioUrl,
            usuarioId
          ]
        );
      }

      // Guardar foto de CI Anverso si fue adjuntada
      if (ciAnverso) {
        const ciAnvUrl = await storageService.saveFile(ciAnverso, 'documentos');
        archivosGuardados.push(ciAnvUrl);
        await client.query(
          `INSERT INTO documentos_legales (condominio_id, unidad_id, persona_id, tipo_documento, titulo, archivo_url, privado, subido_por)
           VALUES ($1, $2, $3, 'CI_ANVERSO', $4, $5, TRUE, $6)`,
          [condominioId, Number(data.unidad_id), personaId, 'CI Anverso', ciAnvUrl, usuarioId]
        );
      }

      const ciReverso = files?.ci_reverso?.[0];
      if (ciReverso) {
        const ciRevUrl = await storageService.saveFile(ciReverso, 'documentos');
        archivosGuardados.push(ciRevUrl);
        await client.query(
          `INSERT INTO documentos_legales (condominio_id, unidad_id, persona_id, tipo_documento, titulo, archivo_url, privado, subido_por)
           VALUES ($1, $2, $3, 'CI_REVERSO', $4, $5, TRUE, $6)`,
          [condominioId, Number(data.unidad_id), personaId, 'CI Reverso', ciRevUrl, usuarioId]
        );
      }

      await client.query('COMMIT');

      await auditoriaService.registrar({
        usuarioId,
        condominioId,
        accion: 'PROPIETARIO_ASIGNADO',
        entidad: 'unidad_propietarios',
        entidadId: propiedad.id,
        datosNuevos: { ...propiedad, folio_url: folioUrl }
      });

      return propiedad;
    } catch (error) {
      await client.query('ROLLBACK');
      for (const url of archivosGuardados) {
        await storageService.deleteFile(url).catch(() => {});
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async _tienePermisoAdminUnidad(rolId, usuarioId) {
    if (rolId === 'SUPER_ADMIN') return true;
    const { rows: saRows } = await require('../../config/db').query(
      `SELECT id FROM membresias WHERE usuario_id = $1 AND rol_id = 'SUPER_ADMIN' AND estado = 'ACTIVO'`,
      [usuarioId]
    );
    if (saRows.length > 0) return true;
    if (!rolId) return false;
    const { rows } = await require('../../config/db').query(
      `SELECT 1 FROM rol_permisos WHERE rol_id = $1 AND permiso_id = 'UNIDAD_EDITAR' LIMIT 1`,
      [rolId]
    );
    return rows.length > 0;
  }

  async getMisUnidades(condominioId, personaId) {
    if (!personaId) return [];
    return unidadesRepo.getMisUnidades(condominioId, personaId);
  }

  async buscarPersonaPorCiParaInquilino(ci, condominioId, user, rolId) {
    const esAdmin = await this._tienePermisoAdminUnidad(rolId, user.usuario_id);
    const esProp = await unidadesRepo.esPropietarioEnCondominio(user.persona_id, condominioId);
    if (!esAdmin && !esProp) {
      throw { statusCode: 403, message: 'No tienes permiso para buscar personas en este condominio', code: 'FORBIDDEN' };
    }
    const persona = await unidadesRepo.buscarPersonaPorCiParaInquilino(ci, condominioId);
    if (!persona) {
      throw { statusCode: 404, message: 'No se encontró ninguna persona con ese CI', code: 'NOT_FOUND' };
    }
    return persona;
  }

  async crearContratoResidencia(data, files, condominioId, usuarioId, user, rolId) {
    const esAdmin = await this._tienePermisoAdminUnidad(rolId, user.usuario_id);
    const esPropUnidad = data.unidad_id
      ? await unidadesRepo.esPropietarioDeUnidad(data.unidad_id, user.persona_id, condominioId)
      : false;
    if (!esAdmin && !esPropUnidad) {
      throw { statusCode: 403, message: 'Solo el administrador o el copropietario de la unidad pueden registrar inquilinos.', code: 'FORBIDDEN' };
    }

    const tienePersonaExistente = !!data.persona_id;
    const tienePersonaNueva = !!(data.ci?.trim() && data.nombres?.trim() && data.apellidos?.trim());
    if (!data.unidad_id || !data.fecha_inicio || (!tienePersonaExistente && !tienePersonaNueva)) {
      throw {
        statusCode: 400,
        message: 'Unidad, fecha de inicio y datos del inquilino (CI, nombres y apellidos) son obligatorios',
        code: 'VALIDATION_ERROR'
      };
    }
    if (data.fecha_fin && data.fecha_fin < data.fecha_inicio) {
      throw { statusCode: 400, message: 'La fecha fin no puede ser anterior a la fecha de inicio', code: 'VALIDATION_ERROR' };
    }

    let permisos = { reservar_areas: true, autorizar_visitas: true, reportar_incidencias: true };
    if (data.permisos) {
      try {
        const parsed = typeof data.permisos === 'string' ? JSON.parse(data.permisos) : data.permisos;
        permisos = {
          reservar_areas: parsed.reservar_areas !== false,
          autorizar_visitas: parsed.autorizar_visitas !== false,
          reportar_incidencias: parsed.reportar_incidencias !== false
        };
      } catch {
        // mantener defaults
      }
    }
    const responsablePago = data.responsable_pago === undefined
      ? true
      : (data.responsable_pago === true || data.responsable_pago === 'true');

    const client = await getClient();
    const archivosGuardados = [];

    try {
      await client.query('BEGIN');

      const unidadRes = await client.query(
        'SELECT id FROM unidades WHERE id = $1 AND condominio_id = $2 AND deleted_at IS NULL',
        [Number(data.unidad_id), condominioId]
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

      const ciAnverso = files?.ci_anverso?.[0] || null;
      if (!ciAnverso) {
        const ciExistente = await client.query(
          `SELECT id FROM documentos_legales
           WHERE persona_id = $1 AND condominio_id = $2 AND tipo_documento = 'CI_ANVERSO'
           LIMIT 1`,
          [personaId, condominioId]
        );
        if (!ciExistente.rows[0]) {
          throw { statusCode: 400, message: 'Debe adjuntar obligatoriamente la foto o PDF del Carnet de Identidad (Anverso) del inquilino.', code: 'VALIDATION_ERROR' };
        }
      }

      await client.query(
        `UPDATE contratos_residencia
         SET estado = 'FINALIZADO', updated_at = CURRENT_TIMESTAMP
         WHERE unidad_id = $1 AND estado = 'ACTIVO'`,
        [Number(data.unidad_id)]
      );

      const { rows } = await client.query(
        `INSERT INTO contratos_residencia (unidad_id, persona_id, tipo, fecha_inicio, fecha_fin, responsable_pago, permisos, observaciones, estado)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, 'ACTIVO')
         RETURNING *;`,
        [
          Number(data.unidad_id),
          personaId,
          data.tipo || 'INQUILINO',
          data.fecha_inicio,
          data.fecha_fin || null,
          responsablePago,
          JSON.stringify(permisos),
          data.observaciones || null
        ]
      );
      const contrato = rows[0];

      await client.query(
        `UPDATE unidades SET estado = 'OCUPADA', updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND condominio_id = $2`,
        [Number(data.unidad_id), condominioId]
      );

      if (ciAnverso) {
        const url = await storageService.saveFile(ciAnverso, 'documentos');
        archivosGuardados.push(url);
        await client.query(
          `INSERT INTO documentos_legales (condominio_id, unidad_id, persona_id, tipo_documento, titulo, archivo_url, privado, subido_por)
           VALUES ($1, $2, $3, 'CI_ANVERSO', 'CI Anverso (Inquilino)', $4, TRUE, $5)`,
          [condominioId, Number(data.unidad_id), personaId, url, usuarioId]
        );
      }

      const ciReverso = files?.ci_reverso?.[0] || null;
      if (ciReverso) {
        const url = await storageService.saveFile(ciReverso, 'documentos');
        archivosGuardados.push(url);
        await client.query(
          `INSERT INTO documentos_legales (condominio_id, unidad_id, persona_id, tipo_documento, titulo, archivo_url, privado, subido_por)
           VALUES ($1, $2, $3, 'CI_REVERSO', 'CI Reverso (Inquilino)', $4, TRUE, $5)`,
          [condominioId, Number(data.unidad_id), personaId, url, usuarioId]
        );
      }

      const contratoArchivo = files?.contrato_archivo?.[0] || null;
      if (contratoArchivo) {
        const url = await storageService.saveFile(contratoArchivo, 'documentos');
        archivosGuardados.push(url);
        await client.query(
          `INSERT INTO documentos_legales (condominio_id, unidad_id, persona_id, tipo_documento, titulo, archivo_url, privado, subido_por)
           VALUES ($1, $2, $3, 'CONTRATO_RESIDENCIA', 'Contrato de Alquiler / Residencia', $4, TRUE, $5)`,
          [condominioId, Number(data.unidad_id), personaId, url, usuarioId]
        );
      }

      await client.query('COMMIT');

      await auditoriaService.registrar({
        usuarioId,
        condominioId,
        accion: 'CONTRATO_RESIDENCIA_CREADO',
        entidad: 'contratos_residencia',
        entidadId: contrato.id,
        datosNuevos: contrato
      });

      return contrato;
    } catch (error) {
      await client.query('ROLLBACK');
      for (const url of archivosGuardados) {
        await storageService.deleteFile(url).catch(() => {});
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async getTiposUnidad() {
    return unidadesRepo.getTiposUnidad();
  }

  async getBloques(condominioId) {
    return unidadesRepo.getBloques(condominioId);
  }

  async createBloque(data, condominioId, usuarioId) {
    if (!data.nombre || !data.nombre.trim()) {
      throw { statusCode: 400, message: 'El nombre del bloque es requerido', code: 'VALIDATION_ERROR' };
    }
    const nuevo = await unidadesRepo.createBloque({
      condominio_id: condominioId,
      nombre: data.nombre.trim(),
      descripcion: data.descripcion?.trim() || null
    });
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'BLOQUE_CREADO',
      entidad: 'bloques',
      entidadId: nuevo.id,
      datosNuevos: nuevo
    });
    return nuevo;
  }

  async updateBloque(id, condominioId, data, usuarioId) {
    const anterior = await unidadesRepo.findBloqueById(id, condominioId);
    if (!anterior) {
      throw { statusCode: 404, message: 'Bloque no encontrado', code: 'NOT_FOUND' };
    }
    if (data.nombre !== undefined && !data.nombre.trim()) {
      throw { statusCode: 400, message: 'El nombre del bloque no puede estar vacío', code: 'VALIDATION_ERROR' };
    }
    const actualizado = await unidadesRepo.updateBloque(id, condominioId, {
      nombre: data.nombre?.trim(),
      descripcion: data.descripcion !== undefined ? (data.descripcion?.trim() || null) : undefined
    });
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'BLOQUE_ACTUALIZADO',
      entidad: 'bloques',
      entidadId: id,
      datosAnteriores: anterior,
      datosNuevos: actualizado
    });
    return actualizado;
  }

  async deleteBloque(id, condominioId, usuarioId) {
    const anterior = await unidadesRepo.findBloqueById(id, condominioId);
    if (!anterior) {
      throw { statusCode: 404, message: 'Bloque no encontrado', code: 'NOT_FOUND' };
    }
    await unidadesRepo.softDeleteBloque(id, condominioId, usuarioId);
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'BLOQUE_ELIMINADO',
      entidad: 'bloques',
      entidadId: id,
      datosAnteriores: anterior
    });
    return true;
  }

  async getPisos(condominioId, bloqueId = null) {
    return unidadesRepo.getPisos(condominioId, bloqueId);
  }

  _formatearNombrePiso(numero, nombrePersonalizado) {
    if (nombrePersonalizado && nombrePersonalizado.trim()) return nombrePersonalizado.trim();
    if (numero === 0) return 'Planta Baja (PB)';
    if (numero < 0) return `Subsuelo ${Math.abs(numero)}`;
    return `Piso ${numero}`;
  }

  async createPiso(data, condominioId, usuarioId) {
    const numero = Number(data.numero);
    if (data.numero === undefined || data.numero === null || Number.isNaN(numero)) {
      throw { statusCode: 400, message: 'El número de piso es requerido', code: 'VALIDATION_ERROR' };
    }
    if (data.bloque_id) {
      const bloque = await unidadesRepo.findBloqueById(data.bloque_id, condominioId);
      if (!bloque) {
        throw { statusCode: 400, message: 'El bloque seleccionado no existe en este condominio', code: 'VALIDATION_ERROR' };
      }
    }
    const nuevo = await unidadesRepo.createPiso({
      condominio_id: condominioId,
      bloque_id: data.bloque_id || null,
      numero,
      nombre: this._formatearNombrePiso(numero, data.nombre)
    });
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'PISO_CREADO',
      entidad: 'pisos',
      entidadId: nuevo.id,
      datosNuevos: nuevo
    });
    return nuevo;
  }

  async createPisosLote(data, condominioId, usuarioId) {
    const desde = parseInt(data.desde, 10);
    const hasta = parseInt(data.hasta, 10);
    if (Number.isNaN(desde) || Number.isNaN(hasta) || desde > hasta) {
      throw { statusCode: 400, message: 'Rango de pisos inválido (desde <= hasta)', code: 'VALIDATION_ERROR' };
    }
    if (hasta - desde > 100) {
      throw { statusCode: 400, message: 'No se pueden generar más de 100 pisos por lote', code: 'VALIDATION_ERROR' };
    }
    if (data.bloque_id) {
      const bloque = await unidadesRepo.findBloqueById(data.bloque_id, condominioId);
      if (!bloque) {
        throw { statusCode: 400, message: 'El bloque seleccionado no existe en este condominio', code: 'VALIDATION_ERROR' };
      }
    }

    const existentes = await unidadesRepo.getPisos(condominioId, data.bloque_id || null);
    const numerosExistentes = new Set(
      existentes
        .filter(p => (data.bloque_id ? String(p.bloque_id) === String(data.bloque_id) : !p.bloque_id))
        .map(p => Number(p.numero))
    );

    const creados = [];
    for (let n = desde; n <= hasta; n++) {
      if (numerosExistentes.has(n)) continue;
      const creado = await unidadesRepo.createPiso({
        condominio_id: condominioId,
        bloque_id: data.bloque_id || null,
        numero: n,
        nombre: this._formatearNombrePiso(n, null)
      });
      creados.push(creado);
    }

    if (creados.length > 0) {
      await auditoriaService.registrar({
        usuarioId,
        condominioId,
        accion: 'PISOS_LOTE_CREADOS',
        entidad: 'pisos',
        datosNuevos: { bloque_id: data.bloque_id || null, desde, hasta, cantidad: creados.length }
      });
    }
    return creados;
  }

  async updatePiso(id, condominioId, data, usuarioId) {
    const anterior = await unidadesRepo.findPisoById(id, condominioId);
    if (!anterior) {
      throw { statusCode: 404, message: 'Piso no encontrado', code: 'NOT_FOUND' };
    }
    if (data.bloque_id) {
      const bloque = await unidadesRepo.findBloqueById(data.bloque_id, condominioId);
      if (!bloque) {
        throw { statusCode: 400, message: 'El bloque seleccionado no existe en este condominio', code: 'VALIDATION_ERROR' };
      }
    }
    const payload = { ...data };
    if (payload.nombre !== undefined) {
      payload.nombre = payload.nombre.trim() || this._formatearNombrePiso(payload.numero ?? anterior.numero, null);
    }
    const actualizado = await unidadesRepo.updatePiso(id, condominioId, payload);
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'PISO_ACTUALIZADO',
      entidad: 'pisos',
      entidadId: id,
      datosAnteriores: anterior,
      datosNuevos: actualizado
    });
    return actualizado;
  }

  async deletePiso(id, condominioId, usuarioId) {
    const anterior = await unidadesRepo.findPisoById(id, condominioId);
    if (!anterior) {
      throw { statusCode: 404, message: 'Piso no encontrado', code: 'NOT_FOUND' };
    }
    await unidadesRepo.deletePiso(id, condominioId);
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'PISO_ELIMINADO',
      entidad: 'pisos',
      entidadId: id,
      datosAnteriores: anterior
    });
    return true;
  }
}

module.exports = new UnidadesService();
