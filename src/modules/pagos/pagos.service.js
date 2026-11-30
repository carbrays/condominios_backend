const QRCode = require('qrcode');
const { query } = require('../../config/db');
const pagosRepo = require('./pagos.repository');
const storageService = require('../../services/storage.service');
const auditoriaService = require('../auditoria/auditoria.service');
const { emitToCondominio, emitToUser } = require('../../services/socket.service');
const notificationService = require('../../services/notification.service');

class PagosService {
  async getCuentasBancarias(condominioId) {
    return pagosRepo.getCuentasBancarias(condominioId);
  }

  async createCuentaBancaria(condominioId, data, file, usuarioId) {
    let qrUrl = data.qr_imagen_url || null;
    if (file) {
      qrUrl = await storageService.saveFile(file, 'qrs');
    }
    const nueva = await pagosRepo.createCuentaBancaria(condominioId, { ...data, qr_imagen_url: qrUrl });
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'CUENTA_BANCARIA_QR_CREADA',
      entidad: 'cuentas_bancarias_qr',
      entidadId: nueva.id,
      datosNuevos: nueva
    });
    return nueva;
  }

  async updateCuentaBancaria(id, condominioId, data, file, usuarioId) {
    const existente = await pagosRepo.findCuentaById(id, condominioId);
    if (!existente) {
      throw { statusCode: 404, message: 'Cuenta bancaria no encontrada', code: 'NOT_FOUND' };
    }

    let qrUrl = data.qr_imagen_url || existente.qr_imagen_url;
    if (file) {
      qrUrl = await storageService.saveFile(file, 'qrs');
      if (existente.qr_imagen_url && existente.qr_imagen_url !== qrUrl) {
        await storageService.deleteFile(existente.qr_imagen_url).catch(() => {});
      }
    }

    const actualizada = await pagosRepo.updateCuentaBancaria(id, condominioId, {
      banco: data.banco?.trim() || existente.banco,
      tipo_cuenta: data.tipo_cuenta?.trim() || existente.tipo_cuenta,
      numero_cuenta: data.numero_cuenta?.trim() || existente.numero_cuenta,
      titular: data.titular?.trim() || existente.titular,
      qr_imagen_url: qrUrl
    });

    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'CUENTA_BANCARIA_QR_ACTUALIZADA',
      entidad: 'cuentas_bancarias_qr',
      entidadId: actualizada.id,
      datosAnteriores: existente,
      datosNuevos: actualizada
    });

    return actualizada;
  }

  async deactivateCuentaBancaria(id, condominioId, usuarioId) {
    const desactivada = await pagosRepo.deactivateCuentaBancaria(id, condominioId);
    if (!desactivada) {
      throw { statusCode: 404, message: 'Cuenta bancaria no encontrada', code: 'NOT_FOUND' };
    }
    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'CUENTA_BANCARIA_QR_DESACTIVADA',
      entidad: 'cuentas_bancarias_qr',
      entidadId: desactivada.id,
      datosAnteriores: desactivada
    });
    return desactivada;
  }

  async listarPagos(condominioId, query) {
    return pagosRepo.listarPagos(condominioId, query);
  }

  async findById(id, condominioId) {
    const pago = await pagosRepo.findById(id, condominioId);
    if (!pago) {
      throw { statusCode: 404, message: 'Pago no encontrado', code: 'NOT_FOUND' };
    }
    return pago;
  }

  async registrarPago(condominioId, data, file, usuarioId) {
    if (!data.unidad_id || !data.monto || !data.fecha_pago) {
      throw { statusCode: 400, message: 'unidad_id, monto y fecha_pago son requeridos', code: 'VALIDATION_ERROR' };
    }

    const montoNum = parseFloat(data.monto);
    if (isNaN(montoNum) || montoNum <= 0) {
      throw { statusCode: 400, message: 'El monto del pago debe ser mayor a cero', code: 'VALIDATION_ERROR' };
    }

    const metodoRaw = (data.metodo_pago || 'QR_TRANSFERENCIA').toString().trim().toUpperCase();
    const metodoNormalizado = (metodoRaw === 'QR_SIMPLE' || metodoRaw === 'TRANSFERENCIA')
      ? 'QR_TRANSFERENCIA'
      : metodoRaw;
    const METODOS_VALIDOS = new Set(['QR_TRANSFERENCIA', 'EFECTIVO', 'DEPOSITO', 'OTRO']);
    if (!METODOS_VALIDOS.has(metodoNormalizado)) {
      throw { statusCode: 400, message: `Método de pago inválido: ${data.metodo_pago}`, code: 'VALIDATION_ERROR' };
    }

    let comprobanteUrl = null;
    if (file) {
      comprobanteUrl = await storageService.saveFile(file, 'comprobantes');
    }

    const nuevoPago = await pagosRepo.registrarPago({
      condominio_id: condominioId,
      unidad_id: data.unidad_id,
      expensa_id: data.expensa_id || null,
      usuario_id: usuarioId,
      monto: montoNum,
      fecha_pago: data.fecha_pago,
      metodo_pago: metodoNormalizado,
      referencia_transaccion: data.referencia_transaccion || null,
      comprobante_url: comprobanteUrl
    });

    // Notificar al canal del condominio (para el panel de administración)
    emitToCondominio(condominioId, 'pago.registrado', nuevoPago);

    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'PAGO_REGISTRADO',
      entidad: 'pagos',
      entidadId: nuevoPago.id,
      datosNuevos: nuevoPago
    });

    return nuevoPago;
  }

  async validarPago(id, condominioId, { accion, motivo_rechazo }, validadorId) {
    if (accion !== 'APROBAR' && accion !== 'RECHAZAR') {
      throw { statusCode: 400, message: 'Acción inválida. Debe ser APROBAR o RECHAZAR', code: 'VALIDATION_ERROR' };
    }
    const pago = await this.findById(id, condominioId);
    if (pago.estado !== 'PENDIENTE') {
      throw { statusCode: 400, message: `El pago ya fue procesado previamente con estado ${pago.estado}`, code: 'ALREADY_PROCESSED' };
    }

    const estadoFinal = accion === 'APROBAR' ? 'APROBADO' : 'RECHAZADO';
    const pagoActualizado = await pagosRepo.actualizarEstadoPago(id, estadoFinal, validadorId, motivo_rechazo || null);

    if (estadoFinal === 'APROBADO' && pago.expensa_id) {
      // Descontar saldo de la expensa
      await pagosRepo.aplicarPagoAExpensa(pago.expensa_id, pago.monto);
    }

    // Emitir eventos en tiempo real
    emitToCondominio(condominioId, estadoFinal === 'APROBADO' ? 'pago.aprobado' : 'pago.rechazado', pagoActualizado);
    emitToUser(pago.usuario_id, estadoFinal === 'APROBADO' ? 'pago.aprobado' : 'pago.rechazado', pagoActualizado);

    // Enviar notificación al residente
    await notificationService.notifyUser(pago.usuario_id, {
      condominioId,
      titulo: estadoFinal === 'APROBADO' ? 'Pago Aprobado' : 'Pago Rechazado',
      mensaje: estadoFinal === 'APROBADO'
        ? `Su pago de Bs. ${pago.monto} ha sido verificado y aprobado exitosamente.`
        : `Su pago de Bs. ${pago.monto} fue rechazado. Motivo: ${motivo_rechazo || 'Comprobante no válido'}.`,
      tipo: estadoFinal === 'APROBADO' ? 'PAGO_APROBADO' : 'PAGO_RECHAZADO',
      dataPayload: { pagoId: id, estado: estadoFinal }
    });

    await auditoriaService.registrar({
      usuarioId: validadorId,
      condominioId,
      accion: estadoFinal === 'APROBADO' ? 'PAGO_APROBADO' : 'PAGO_RECHAZADO',
      entidad: 'pagos',
      entidadId: id,
      datosAnteriores: pago,
      datosNuevos: pagoActualizado
    });

    return pagoActualizado;
  }

  /**
   * RF-06: Genera un código QR dinámico interoperable para pagar una expensa o monto específico
   */
  async generarQrDinamico(condominioId, { expensa_id, monto, concepto }) {
    let expensa = null;
    if (expensa_id) {
      const { rows } = await query(
        `SELECT e.id, e.unidad_id, e.periodo, e.saldo_pendiente, e.monto_total, e.fecha_vencimiento,
                u.codigo as unidad_codigo, c.nombre as condominio_nombre
         FROM expensas e
         JOIN unidades u ON e.unidad_id = u.id
         JOIN condominios c ON e.condominio_id = c.id
         WHERE e.id = $1 AND e.condominio_id = $2`,
        [expensa_id, condominioId]
      );
      if (!rows[0]) {
        throw { statusCode: 404, message: 'Expensa no encontrada', code: 'NOT_FOUND' };
      }
      expensa = rows[0];
    }

    const montoFinal = parseFloat(monto || expensa?.saldo_pendiente || expensa?.monto_total || 0);
    if (isNaN(montoFinal) || montoFinal <= 0) {
      throw { statusCode: 400, message: 'El monto para el QR debe ser mayor a cero', code: 'VALIDATION_ERROR' };
    }

    const cuentas = await pagosRepo.getCuentasBancarias(condominioId);
    const cuentaPrincipal = cuentas[0] || null;
    const referencia = `COND-${condominioId}-EXP-${expensa?.id || 'VAR'}-${Date.now().toString(36).toUpperCase()}`;
    const expiraEn = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const payloadQR = {
      estandar: 'QR_SIMPLE_BOB_V1',
      referencia,
      condominio_id: condominioId,
      condominio: expensa?.condominio_nombre || 'Condominio',
      expensa_id: expensa?.id || null,
      unidad: expensa?.unidad_codigo || null,
      periodo: expensa?.periodo || null,
      concepto: concepto || (expensa ? `Expensa ${expensa.periodo} - ${expensa.unidad_codigo}` : 'Pago condominio'),
      moneda: 'BOB',
      monto: Number(montoFinal.toFixed(2)),
      banco: cuentaPrincipal?.banco || null,
      numero_cuenta: cuentaPrincipal?.numero_cuenta || null,
      titular: cuentaPrincipal?.titular || null,
      expira_en: expiraEn
    };

    const qrString = JSON.stringify(payloadQR);
    const qrDataUrl = await QRCode.toDataURL(qrString, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M'
    });

    return {
      ...payloadQR,
      qr_payload: qrString,
      qr_imagen_data_url: qrDataUrl,
      cuenta_bancaria: cuentaPrincipal
    };
  }
}

module.exports = new PagosService();
