const QRCode = require('qrcode');
const conserjeriaRepo = require('./conserjeria.repository');
const storageService = require('../../services/storage.service');
const notificationService = require('../../services/notification.service');
const auditoriaService = require('../auditoria/auditoria.service');
const { emitToCondominio, emitToUser } = require('../../services/socket.service');
const { query } = require('../../config/db');

class ConserjeriaService {
  // --- VISITAS ---
  async listarVisitas(condominioId, query) {
    return conserjeriaRepo.listarVisitas(condominioId, query);
  }

  async registrarVisita(condominioId, data, conserjeId) {
    if (!data.unidad_id || !data.visitante_nombre || !data.visitante_documento) {
      throw { statusCode: 400, message: 'unidad_id, visitante_nombre y visitante_documento son requeridos', code: 'VALIDATION_ERROR' };
    }

    const visita = await conserjeriaRepo.registrarVisita({
      ...data,
      condominio_id: condominioId,
      registrado_por: conserjeId
    });

    // Notificar en tiempo real por Socket.IO al condominio
    emitToCondominio(condominioId, 'visita.registrada', visita);

    // Notificar a los residentes de la unidad
    const { rows: residentes } = await query(
      `SELECT u.id as usuario_id 
       FROM contratos_residencia cr
       JOIN personas p ON cr.persona_id = p.id
       JOIN usuarios u ON u.persona_id = p.id
       WHERE cr.unidad_id = $1 AND cr.estado = 'ACTIVO'`,
      [data.unidad_id]
    );

    for (const r of residentes) {
      await notificationService.notifyUser(r.usuario_id, {
        condominioId,
        titulo: 'Visita Registrada en Portería',
        mensaje: `${data.visitante_nombre} (Doc: ${data.visitante_documento}) ha ingresado al condominio con destino a su unidad.`,
        tipo: 'VISITA_REGISTRADA',
        dataPayload: { visitaId: visita.id, unidadId: data.unidad_id }
      });
    }

    return visita;
  }

  async registrarSalidaVisita(id, condominioId) {
    const salida = await conserjeriaRepo.registrarSalidaVisita(id, condominioId);
    if (!salida) {
      throw { statusCode: 404, message: 'Visita no encontrada o ya tiene registrada la salida', code: 'NOT_FOUND' };
    }
    emitToCondominio(condominioId, 'visita.salida', salida);
    return salida;
  }

  async eliminarVisita(id, condominioId) {
    const eliminada = await conserjeriaRepo.eliminarVisita(id, condominioId);
    if (!eliminada) {
      throw { statusCode: 404, message: 'Registro de visita no encontrado', code: 'NOT_FOUND' };
    }
    emitToCondominio(condominioId, 'visita.eliminada', { id });
    return eliminada;
  }

  // --- PAQUETERÍA ---
  async listarPaqueteria(condominioId, query) {
    return conserjeriaRepo.listarPaqueteria(condominioId, query);
  }

  async registrarPaquete(condominioId, data, file, conserjeId) {
    if (!data.unidad_id || !data.destinatario_nombre) {
      throw { statusCode: 400, message: 'unidad_id y destinatario_nombre son requeridos', code: 'VALIDATION_ERROR' };
    }

    let fotoUrl = null;
    if (file) {
      fotoUrl = await storageService.saveFile(file, 'fotografias');
    }

    const paquete = await conserjeriaRepo.registrarPaquete({
      ...data,
      condominio_id: condominioId,
      fotografia_url: fotoUrl,
      recibido_por: conserjeId
    });

    emitToCondominio(condominioId, 'paquete.recibido', paquete);

    // Notificar residentes
    const { rows: residentes } = await query(
      `SELECT u.id as usuario_id 
       FROM contratos_residencia cr
       JOIN personas p ON cr.persona_id = p.id
       JOIN usuarios u ON u.persona_id = p.id
       WHERE cr.unidad_id = $1 AND cr.estado = 'ACTIVO'`,
      [data.unidad_id]
    );

    for (const r of residentes) {
      await notificationService.notifyUser(r.usuario_id, {
        condominioId,
        titulo: 'Paquete recibido en Conserjería',
        mensaje: `Ha llegado un paquete para ${data.destinatario_nombre}. Puede pasar a recogerlo por portería.`,
        tipo: 'PAQUETE_RECIBIDO',
        dataPayload: { paqueteId: paquete.id, unidadId: data.unidad_id }
      });
    }

    return paquete;
  }

  async entregarPaquete(id, condominioId, entregadoA) {
    const entregado = await conserjeriaRepo.entregarPaquete(id, condominioId, entregadoA);
    if (!entregado) {
      throw { statusCode: 404, message: 'Paquete no encontrado', code: 'NOT_FOUND' };
    }
    emitToCondominio(condominioId, 'paquete.entregado', entregado);
    return entregado;
  }

  async eliminarPaquete(id, condominioId) {
    const eliminado = await conserjeriaRepo.eliminarPaquete(id, condominioId);
    if (!eliminado) {
      throw { statusCode: 404, message: 'Paquete no encontrado', code: 'NOT_FOUND' };
    }
    emitToCondominio(condominioId, 'paquete.eliminado', { id });
    return eliminado;
  }

  // --- BITÁCORA ---
  async listarBitacora(condominioId, query) {
    return conserjeriaRepo.listarBitacora(condominioId, query);
  }

  async registrarBitacora(condominioId, data, file, conserjeId) {
    let adjuntoUrl = null;
    if (file) {
      adjuntoUrl = await storageService.saveFile(file, 'documentos');
    }

    const novedad = await conserjeriaRepo.registrarNovedadBitacora({
      ...data,
      condominio_id: condominioId,
      adjunto_url: adjuntoUrl,
      usuario_id: conserjeId
    });

    return novedad;
  }

  // --- PASES QR ---
  async generarPaseQR(condominioId, data, usuarioId) {
    if (!data.unidad_id || !data.nombre_visitante || !data.fecha_expiracion) {
      throw { statusCode: 400, message: 'unidad_id, nombre_visitante y fecha_expiracion son requeridos', code: 'VALIDATION_ERROR' };
    }

    const pase = await conserjeriaRepo.crearPaseQR({
      ...data,
      condominio_id: condominioId,
      creado_por: usuarioId
    });

    // Generar imagen DataURL para renderizar en Angular / Flutter
    const qrData = JSON.stringify({
      code: pase.codigo_seguro,
      condominio_id: condominioId,
      unidad_id: pase.unidad_id
    });
    const qrDataUrl = await QRCode.toDataURL(qrData);

    return {
      ...pase,
      qr_image: qrDataUrl
    };
  }

  async validarEscanearQR(codigoSeguro, condominioId, conserjeId) {
    const pase = await conserjeriaRepo.findPaseByCodigo(codigoSeguro);
    if (!pase) {
      return { valido: false, codigo: 'QR_NO_ENCONTRADO', mensaje: 'El código QR no existe en el sistema.' };
    }

    if (String(pase.condominio_id) !== String(condominioId)) {
      return { valido: false, codigo: 'CONDOMINIO_INCORRECTO', mensaje: 'Este pase pertenece a otro condominio.' };
    }

    if (pase.estado === 'CANCELADO') {
      return { valido: false, codigo: 'QR_CANCELADO', mensaje: 'Este pase fue cancelado por el residente.' };
    }

    if (pase.estado === 'USADO' && !pase.uso_multiple) {
      return { valido: false, codigo: 'QR_USADO', mensaje: 'Este pase QR ya fue utilizado anteriormente.' };
    }

    const now = new Date();
    if (new Date(pase.fecha_expiracion) < now) {
      return { valido: false, codigo: 'QR_EXPIRADO', mensaje: 'El pase QR ha expirado.' };
    }

    if (new Date(pase.fecha_inicio) > now) {
      return { valido: false, codigo: 'QR_NO_INICIADO', mensaje: 'El pase QR aún no está vigente.' };
    }

    // Registrar ingreso automáticamente
    const visita = await this.registrarVisita(condominioId, {
      unidad_id: pase.unidad_id,
      visitante_nombre: pase.nombre_visitante,
      visitante_documento: pase.documento_visitante || 'PASE_QR',
      residente_id: pase.creado_por,
      pase_qr_id: pase.id,
      observaciones: 'Ingreso mediante escaneo de código QR autorizado'
    }, conserjeId);

    // Marcar como usado si corresponde
    await conserjeriaRepo.marcarPaseUsado(pase.id);

    return {
      valido: true,
      mensaje: 'Acceso autorizado exitosamente',
      pase,
      visita
    };
  }

  // --- SINCRONIZACIÓN OFFLINE ---
  async sincronizarLote(condominioId, operaciones, conserjeId) {
    const resultados = [];

    for (const op of operaciones) {
      try {
        const { tipo, payload, sync_uuid } = op;

        if (tipo === 'REGISTRAR_VISITA') {
          // Idempotencia: verificar si ya existe registro con la misma observación o sync_uuid
          const existente = await query(
            `SELECT id FROM visitas WHERE condominio_id = $1 AND visitante_documento = $2 AND fecha_entrada = $3 LIMIT 1`,
            [condominioId, payload.visitante_documento, payload.fecha_entrada]
          );

          if (existente.rows.length === 0) {
            const v = await this.registrarVisita(condominioId, payload, conserjeId);
            resultados.push({ sync_uuid, status: 'SYNCED', id: v.id });
          } else {
            resultados.push({ sync_uuid, status: 'SYNCED', id: existente.rows[0].id, duplicate: true });
          }
        } else if (tipo === 'REGISTRAR_PAQUETE') {
          const existentePaq = await query(
            `SELECT id FROM paqueteria
             WHERE condominio_id = $1 AND unidad_id = $2 AND descripcion = $3
               AND created_at >= (CURRENT_TIMESTAMP - INTERVAL '1 hour')
             LIMIT 1`,
            [condominioId, payload.unidad_id, payload.descripcion || 'Paquete']
          );
          if (existentePaq.rows.length === 0) {
            const p = await conserjeriaRepo.registrarPaquete({
              ...payload,
              condominio_id: condominioId,
              recibido_por: conserjeId
            });
            resultados.push({ sync_uuid, status: 'SYNCED', id: p.id });
          } else {
            resultados.push({ sync_uuid, status: 'SYNCED', id: existentePaq.rows[0].id, duplicate: true });
          }
        } else if (tipo === 'REGISTRAR_BITACORA') {
          const existenteBit = await query(
            `SELECT id FROM bitacora_conserjeria
             WHERE condominio_id = $1 AND usuario_id = $2 AND turno = $3 AND detalle = $4
               AND created_at >= (CURRENT_TIMESTAMP - INTERVAL '1 hour')
             LIMIT 1`,
            [condominioId, conserjeId, payload.turno || 'DIURNO', payload.detalle]
          );
          if (existenteBit.rows.length === 0) {
            const b = await conserjeriaRepo.registrarNovedadBitacora({
              ...payload,
              condominio_id: condominioId,
              usuario_id: conserjeId
            });
            resultados.push({ sync_uuid, status: 'SYNCED', id: b.id });
          } else {
            resultados.push({ sync_uuid, status: 'SYNCED', id: existenteBit.rows[0].id, duplicate: true });
          }
        }
      } catch (err) {
        resultados.push({ sync_uuid: op.sync_uuid, status: 'ERROR', error: err.message });
      }
    }

    return resultados;
  }

  // --- BOTÓN DE PÁNICO / EMERGENCIA ---
  async activarPanico(condominioId, data = {}, usuarioId) {
    const tipoEmergencia = (data.tipo || 'SEGURIDAD').toUpperCase();
    const descripcion = data.descripcion?.trim() || 'Alerta de pánico activada desde la aplicación móvil';

    // Obtener datos del residente y su unidad activa en el condominio
    const { rows: userRows } = await query(
      `SELECT u.id as usuario_id, p.nombres, p.apellidos, p.telefono,
              un.codigo as unidad_codigo
       FROM usuarios u
       JOIN personas p ON u.persona_id = p.id
       LEFT JOIN (
         SELECT unidad_id, persona_id FROM contratos_residencia WHERE estado = 'ACTIVO'
         UNION
         SELECT unidad_id, persona_id FROM unidad_propietarios WHERE estado = 'ACTIVO'
       ) rel ON rel.persona_id = p.id
       LEFT JOIN unidades un ON rel.unidad_id = un.id AND un.condominio_id = $1
       WHERE u.id = $2
       LIMIT 1`,
      [condominioId, usuarioId]
    );

    const user = userRows[0] || {};
    const residenteNombre = [user.nombres, user.apellidos].filter(Boolean).join(' ') || 'Residente';
    const unidadTexto = user.unidad_codigo || 'Unidad no especificada';

    const detalle = `[PÁNICO - ${tipoEmergencia}] ${residenteNombre} (${unidadTexto}): ${descripcion}`;

    // Registrar en bitácora de conserjería para trazabilidad
    const registro = await conserjeriaRepo.registrarNovedadBitacora({
      condominio_id: condominioId,
      usuario_id: usuarioId,
      turno: 'EMERGENCIA',
      tipo_evento: 'INCIDENTE',
      detalle,
      adjunto_url: null
    });

    const alertaPayload = {
      id: registro.id,
      condominio_id: condominioId,
      tipo: tipoEmergencia,
      residente: residenteNombre,
      telefono: user.telefono || null,
      unidad: unidadTexto,
      descripcion,
      fecha: new Date().toISOString()
    };

    // Emitir evento en tiempo real a todo el canal del condominio (portería/admin)
    emitToCondominio(condominioId, 'emergencia.panico', alertaPayload);

    // Notificar con prioridad alta a Conserjes y Administradores del condominio
    const { rows: personal } = await query(
      `SELECT DISTINCT usuario_id
       FROM membresias
       WHERE condominio_id = $1
         AND estado = 'ACTIVO'
         AND rol_id IN ('CONSERJE', 'ADMIN', 'DIRECTORIO')`,
      [condominioId]
    );

    for (const p of personal) {
      await notificationService.notifyUser(p.usuario_id, {
        condominioId,
        titulo: `🚨 EMERGENCIA (${tipoEmergencia}) - ${unidadTexto}`,
        mensaje: `${residenteNombre} activó el botón de pánico: ${descripcion}`,
        tipo: 'EMERGENCIA_PANICO',
        dataPayload: alertaPayload
      });
    }

    await auditoriaService.registrar({
      condominioId,
      usuarioId,
      accion: 'ACTIVAR_PANICO',
      entidad: 'bitacora_conserjeria',
      entidadId: registro.id,
      datosNuevos: alertaPayload
    });

    return alertaPayload;
  }

  // --- NOTIFICACIÓN INSTANTÁNEA DE PORTERÍA (RF-11) ---
  async notificarRapido(condominioId, data, conserjeId) {
    const { unidad_id, tipo = 'VISITA', mensaje } = data;
    if (!unidad_id) {
      throw { statusCode: 400, message: 'unidad_id es requerido', code: 'VALIDATION_ERROR' };
    }

    const titulos = {
      VISITA: '🚪 Llegada de Visita en Portería',
      DELIVERY: '🛵 Delivery / Pedido en Portería',
      CORRESPONDENCIA: '✉️ Correspondencia Recibida',
      EMERGENCIA: '⚠️ Aviso Urgente de Conserjería'
    };

    const mensajesDefault = {
      VISITA: 'Tienes una visita esperando en recepción.',
      DELIVERY: 'Tu pedido / delivery ha llegado a portería.',
      CORRESPONDENCIA: 'Ha llegado correspondencia para tu departamento.',
      EMERGENCIA: 'Por favor comunícate con conserjería de inmediato.'
    };

    const tipoUpper = tipo.toUpperCase();
    const titulo = titulos[tipoUpper] || '📢 Aviso de Portería';
    const texto = mensaje?.trim() || mensajesDefault[tipoUpper] || 'Tienes una notificación de portería.';

    const { rows: residentes } = await query(
      `SELECT DISTINCT u.id as usuario_id
       FROM contratos_residencia cr
       JOIN personas p ON cr.persona_id = p.id
       JOIN usuarios u ON u.persona_id = p.id
       WHERE cr.unidad_id = $1 AND cr.estado = 'ACTIVO'`,
      [unidad_id]
    );

    const enviadas = [];
    for (const r of residentes) {
      const n = await notificationService.notifyUser(r.usuario_id, {
        condominioId,
        titulo,
        mensaje: texto,
        tipo: `PORTERIA_${tipoUpper}`,
        dataPayload: { unidad_id, tipo: tipoUpper, conserje_id: conserjeId }
      });
      if (n) enviadas.push(n);
    }

    return {
      unidad_id,
      tipo: tipoUpper,
      residentes_notificados: enviadas.length
    };
  }
}

module.exports = new ConserjeriaService();
