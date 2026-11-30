const finanzasRepo = require('./finanzas.repository');
const { query } = require('../../config/db');
const auditoriaService = require('../auditoria/auditoria.service');
const { emitToCondominio } = require('../../services/socket.service');
const notificationService = require('../../services/notification.service');

class FinanzasService {
  async getConceptosGasto(condominioId) {
    return finanzasRepo.getConceptosGasto(condominioId);
  }

  async createConceptoGasto(condominioId, data, usuarioId) {
    if (!data.nombre || !data.nombre.trim()) {
      throw { statusCode: 400, message: 'El nombre del concepto de gasto es requerido', code: 'VALIDATION_ERROR' };
    }
    const nuevo = await finanzasRepo.createConceptoGasto(condominioId, {
      ...data,
      nombre: data.nombre.trim()
    });
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'CONCEPTO_GASTO_CREADO',
      entidad: 'conceptos_gasto',
      entidadId: nuevo.id,
      datosNuevos: nuevo
    });
    return nuevo;
  }

  async listarExpensas(condominioId, queryParams) {
    return finanzasRepo.listarExpensas(condominioId, queryParams);
  }

  async getResumenExpensas(condominioId, periodo) {
    return finanzasRepo.getResumenExpensas(condominioId, periodo);
  }

  async getExpensaById(id, condominioId) {
    const exp = await finanzasRepo.findExpensaById(id, condominioId);
    if (!exp) {
      throw { statusCode: 404, message: 'Expensa no encontrada', code: 'NOT_FOUND' };
    }
    return exp;
  }

  async generarExpensasMensuales(condominioId, data, usuarioId) {
    const { periodo, concepto_id, tipo_calculo, monto_base, presupuesto_total, fecha_vencimiento, notas } = data;

    if (!periodo || !tipo_calculo || !fecha_vencimiento) {
      throw { statusCode: 400, message: 'Periodo (YYYY-MM), tipo_calculo y fecha_vencimiento son requeridos', code: 'VALIDATION_ERROR' };
    }

    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)) {
      throw { statusCode: 400, message: 'El periodo debe tener el formato YYYY-MM (ej. 2026-11)', code: 'VALIDATION_ERROR' };
    }

    if ((tipo_calculo === 'ALICUOTA' || tipo_calculo === 'METROS_CUADRADOS') && (!presupuesto_total || parseFloat(presupuesto_total) <= 0)) {
      throw { statusCode: 400, message: 'El presupuesto total debe ser mayor a 0 para prorrateo por alícuota o m²', code: 'VALIDATION_ERROR' };
    }

    if (tipo_calculo === 'MONTO_FIJO' && (!monto_base || parseFloat(monto_base) <= 0)) {
      throw { statusCode: 400, message: 'El monto base debe ser mayor a 0 para monto fijo', code: 'VALIDATION_ERROR' };
    }

    // Obtener todas las unidades del condominio
    const { rows: unidades } = await query(
      `SELECT id, codigo, alicuota, metros_cuadrados FROM unidades WHERE condominio_id = $1 AND deleted_at IS NULL ORDER BY codigo ASC`,
      [condominioId]
    );

    if (unidades.length === 0) {
      throw { statusCode: 400, message: 'El condominio no tiene unidades registradas', code: 'NO_UNITS' };
    }

    const totalM2 = unidades.reduce((acc, u) => acc + parseFloat(u.metros_cuadrados || 0), 0);
    if (tipo_calculo === 'METROS_CUADRADOS' && totalM2 <= 0) {
      throw { statusCode: 400, message: 'Las unidades no tienen metros cuadrados registrados para prorratear', code: 'VALIDATION_ERROR' };
    }

    const fechaEmision = new Date().toISOString().substring(0, 10);
    const generadas = [];
    let omitidasDuplicadas = 0;
    let omitidasSinMonto = 0;
    const conceptoIdNorm = concepto_id ? parseInt(concepto_id, 10) : null;

    for (const u of unidades) {
      const yaExiste = await finanzasRepo.existeExpensa(condominioId, u.id, periodo, conceptoIdNorm);
      if (yaExiste) {
        omitidasDuplicadas++;
        continue;
      }

      let montoCalculado = 0;

      if (tipo_calculo === 'ALICUOTA') {
        const base = parseFloat(presupuesto_total || 0);
        const alicuota = parseFloat(u.alicuota || 0);
        montoCalculado = Math.round(base * alicuota * 100) / 100;
      } else if (tipo_calculo === 'METROS_CUADRADOS') {
        const base = parseFloat(presupuesto_total || 0);
        const m2 = parseFloat(u.metros_cuadrados || 0);
        montoCalculado = Math.round(base * (m2 / totalM2) * 100) / 100;
      } else {
        montoCalculado = Math.round(parseFloat(monto_base || 0) * 100) / 100;
      }

      if (montoCalculado <= 0) {
        omitidasSinMonto++;
        continue;
      }

      try {
        const exp = await finanzasRepo.crearExpensa({
          condominio_id: condominioId,
          unidad_id: u.id,
          concepto_id: conceptoIdNorm,
          periodo,
          monto_base: montoCalculado,
          monto_mora: 0.00,
          monto_descuento: 0.00,
          monto_total: montoCalculado,
          saldo_pendiente: montoCalculado,
          fecha_emision: fechaEmision,
          fecha_vencimiento,
          estado: 'PENDIENTE',
          notas: notas || null
        });
        generadas.push(exp);
      } catch (err) {
        omitidasDuplicadas++;
        console.warn(`[FINANZAS] Unidad ${u.codigo} ya contaba con expensa para periodo ${periodo}:`, err.message);
      }
    }

    if (generadas.length > 0) {
      emitToCondominio(condominioId, 'expensa.creada', {
        periodo,
        total_generadas: generadas.length
      });

      await notificationService.notifyCondominio(condominioId, {
        titulo: `Expensa generada para el periodo ${periodo}`,
        mensaje: `Se han generado ${generadas.length} expensas correspondientes al periodo ${periodo}. Vencimiento: ${fecha_vencimiento}.`,
        tipo: 'EXPENSA_GENERADA',
        dataPayload: { periodo }
      });

      await auditoriaService.registrar({
        usuarioId,
        condominioId,
        accion: 'EXPENSAS_MASIVAS_GENERADAS',
        entidad: 'expensas',
        entidadId: periodo,
        datosNuevos: { periodo, total: generadas.length, omitidas_duplicadas: omitidasDuplicadas }
      });
    }

    return {
      periodo,
      total_generadas: generadas.length,
      omitidas_duplicadas: omitidasDuplicadas,
      omitidas_sin_monto: omitidasSinMonto,
      expensas: generadas
    };
  }

  async crearExpensaIndividual(condominioId, data, usuarioId) {
    const { unidad_id, concepto_id, periodo, monto_base, monto_descuento, fecha_vencimiento, notas } = data;

    if (!unidad_id || !periodo || !monto_base || !fecha_vencimiento) {
      throw { statusCode: 400, message: 'Unidad, periodo (YYYY-MM), monto_base y fecha_vencimiento son requeridos', code: 'VALIDATION_ERROR' };
    }

    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)) {
      throw { statusCode: 400, message: 'El periodo debe tener el formato YYYY-MM', code: 'VALIDATION_ERROR' };
    }

    const base = Math.round(parseFloat(monto_base) * 100) / 100;
    const descuento = Math.max(0, Math.round(parseFloat(monto_descuento || 0) * 100) / 100);
    if (base <= 0) {
      throw { statusCode: 400, message: 'El monto base debe ser mayor a 0', code: 'VALIDATION_ERROR' };
    }
    if (descuento >= base) {
      throw { statusCode: 400, message: 'El descuento no puede ser mayor o igual al monto base', code: 'VALIDATION_ERROR' };
    }

    const { rows: unitRows } = await query(
      `SELECT id, codigo FROM unidades WHERE id = $1 AND condominio_id = $2 AND deleted_at IS NULL`,
      [unidad_id, condominioId]
    );
    if (!unitRows[0]) {
      throw { statusCode: 404, message: 'Unidad no encontrada en este condominio', code: 'NOT_FOUND' };
    }

    const conceptoIdNorm = concepto_id ? parseInt(concepto_id, 10) : null;
    const yaExiste = await finanzasRepo.existeExpensa(condominioId, unidad_id, periodo, conceptoIdNorm);
    if (yaExiste) {
      throw { statusCode: 409, message: `La unidad ${unitRows[0].codigo} ya tiene una expensa activa para ese periodo y concepto`, code: 'DUPLICATE_EXPENSA' };
    }

    const total = Math.round((base - descuento) * 100) / 100;
    const fechaEmision = new Date().toISOString().substring(0, 10);

    const exp = await finanzasRepo.crearExpensa({
      condominio_id: condominioId,
      unidad_id,
      concepto_id: conceptoIdNorm,
      periodo,
      monto_base: base,
      monto_mora: 0.00,
      monto_descuento: descuento,
      monto_total: total,
      saldo_pendiente: total,
      fecha_emision: fechaEmision,
      fecha_vencimiento,
      estado: 'PENDIENTE',
      notas: notas || null
    });

    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'EXPENSA_INDIVIDUAL_CREADA',
      entidad: 'expensas',
      entidadId: exp.id,
      datosNuevos: exp
    });

    return exp;
  }

  async anularExpensa(id, condominioId, motivo, usuarioId) {
    const exp = await finanzasRepo.findExpensaById(id, condominioId);
    if (!exp) {
      throw { statusCode: 404, message: 'Expensa no encontrada', code: 'NOT_FOUND' };
    }
    if (exp.estado === 'ANULADO') {
      throw { statusCode: 400, message: 'La expensa ya se encuentra anulada', code: 'ALREADY_ANNULLED' };
    }
    if (exp.estado === 'PAGADO' || parseFloat(exp.saldo_pendiente) < parseFloat(exp.monto_total)) {
      throw { statusCode: 400, message: 'No se puede anular una expensa que ya tiene pagos aplicados', code: 'HAS_PAYMENTS' };
    }

    const anulada = await finanzasRepo.anularExpensa(id, condominioId, motivo);

    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'EXPENSA_ANULADA',
      entidad: 'expensas',
      entidadId: id,
      datosAnteriores: exp,
      datosNuevos: anulada
    });

    return anulada;
  }

  async procesarMora(condominioId, usuarioId) {
    const resumen = await finanzasRepo.procesarMoraCondominio(condominioId);

    if (resumen.actualizadas > 0) {
      emitToCondominio(condominioId, 'expensa.mora_procesada', resumen);
      await auditoriaService.registrar({
        usuarioId,
        condominioId,
        accion: 'PROCESAR_MORA_EXPENSAS',
        entidad: 'expensas',
        entidadId: condominioId,
        datosNuevos: resumen
      });
    }

    return resumen;
  }

  async getEstadoDeCuenta(condominioId, unidadId) {
    const estado = await finanzasRepo.getEstadoDeCuenta(condominioId, unidadId);
    if (!estado) {
      throw { statusCode: 404, message: 'Unidad no encontrada o sin datos financieros', code: 'NOT_FOUND' };
    }
    return estado;
  }

  /**
   * RF-05: Generación automática mensual de expensas ordinarias para condominios activos
   * que tengan configurado un concepto ORDINARIA con monto_defecto > 0.
   */
  async ejecutarGeneracionAutomaticaMensual() {
    const hoy = new Date();
    if (hoy.getDate() !== 1) return [];

    const periodo = hoy.toISOString().slice(0, 7);
    const { rows: condos } = await query(
      `SELECT c.id, c.dia_limite_pago, cg.id as concepto_id, cg.monto_defecto, cg.es_prorrateable
       FROM condominios c
       JOIN conceptos_gasto cg ON cg.condominio_id = c.id
       WHERE c.estado = 'ACTIVO'
         AND c.deleted_at IS NULL
         AND cg.tipo = 'ORDINARIA'
         AND cg.activo = TRUE
         AND cg.monto_defecto > 0`
    );

    const resultados = [];
    for (const row of condos) {
      try {
        const diaLimite = Math.min(28, Math.max(1, parseInt(row.dia_limite_pago || 10, 10)));
        const fechaVenc = `${periodo}-${String(diaLimite).padStart(2, '0')}`;
        const tipoCalculo = row.es_prorrateable ? 'ALICUOTA' : 'MONTO_FIJO';
        const r = await this.generarExpensasMensuales(
          row.id,
          {
            periodo,
            concepto_id: row.concepto_id,
            tipo_calculo: tipoCalculo,
            presupuesto_total: row.es_prorrateable ? row.monto_defecto : undefined,
            monto_base: !row.es_prorrateable ? row.monto_defecto : undefined,
            fecha_vencimiento: fechaVenc,
            notas: 'Generación automática mensual'
          },
          null
        );
        resultados.push({ condominio_id: row.id, ...r });
      } catch (err) {
        console.error(`[FINANZAS CRON] Error generando expensas en condominio ${row.id}:`, err.message);
      }
    }
    return resultados;
  }
}

module.exports = new FinanzasService();
