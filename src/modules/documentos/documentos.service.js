const documentosRepo = require('./documentos.repository');
const storageService = require('../../services/storage.service');
const auditoriaService = require('../auditoria/auditoria.service');
const { query } = require('../../config/db');

const TIPOS_VALIDOS = new Set([
  'CI_ANVERSO',
  'CI_REVERSO',
  'FOLIO_REAL',
  'CONTRATO_RESIDENCIA',
  'OTRO'
]);

class DocumentosService {
  async listar(condominioId, filtros) {
    return documentosRepo.listar(condominioId, filtros);
  }

  async create(file, data, condominioId, usuarioId) {
    if (!file) {
      throw { statusCode: 400, message: 'Debes adjuntar un archivo (imagen o PDF)', code: 'VALIDATION_ERROR' };
    }

    const tipo = (data.tipo_documento || 'OTRO').toUpperCase();
    if (!TIPOS_VALIDOS.has(tipo)) {
      throw { statusCode: 400, message: `Tipo de documento no válido: ${tipo}`, code: 'VALIDATION_ERROR' };
    }

    const unidadId = data.unidad_id ? Number(data.unidad_id) : null;
    const personaId = data.persona_id ? Number(data.persona_id) : null;

    if (!unidadId && !personaId) {
      throw { statusCode: 400, message: 'Debe asociar el documento a una unidad o a una persona', code: 'VALIDATION_ERROR' };
    }

    if (unidadId) {
      const uRes = await query(
        'SELECT id FROM unidades WHERE id = $1 AND condominio_id = $2 AND deleted_at IS NULL',
        [unidadId, condominioId]
      );
      if (!uRes.rows[0]) {
        throw { statusCode: 404, message: 'La unidad no existe en este condominio', code: 'NOT_FOUND' };
      }
    }

    if (personaId) {
      const pRes = await query(
        'SELECT id FROM personas WHERE id = $1 AND deleted_at IS NULL',
        [personaId]
      );
      if (!pRes.rows[0]) {
        throw { statusCode: 404, message: 'La persona no existe', code: 'NOT_FOUND' };
      }
    }

    const archivoUrl = await storageService.saveFile(file, 'documentos');
    const titulo = (data.titulo && data.titulo.trim()) || file.originalname || tipo;

    const nuevo = await documentosRepo.create({
      condominio_id: condominioId,
      unidad_id: unidadId,
      persona_id: personaId,
      tipo_documento: tipo,
      titulo,
      archivo_url: archivoUrl,
      privado: data.privado !== 'false' && data.privado !== false,
      subido_por: usuarioId
    });

    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'DOCUMENTO_SUBIDO',
      entidad: 'documentos_legales',
      entidadId: nuevo.id,
      datosNuevos: nuevo
    });

    return nuevo;
  }

  async getLocalFile(id, condominioId) {
    const doc = await documentosRepo.findById(id, condominioId);
    if (!doc) {
      throw { statusCode: 404, message: 'Documento no encontrado', code: 'NOT_FOUND' };
    }
    const filePath = storageService.getLocalFilePath(doc.archivo_url);
    if (!filePath) {
      throw { statusCode: 404, message: 'El archivo físico no existe en el servidor', code: 'FILE_NOT_FOUND' };
    }
    return { doc, filePath };
  }

  async delete(id, condominioId, usuarioId) {
    const doc = await documentosRepo.findById(id, condominioId);
    if (!doc) {
      throw { statusCode: 404, message: 'Documento no encontrado', code: 'NOT_FOUND' };
    }

    await documentosRepo.delete(id, condominioId);
    await storageService.deleteFile(doc.archivo_url);

    await auditoriaService.registrar({
      usuarioId,
      condominioId,
      accion: 'DOCUMENTO_ELIMINADO',
      entidad: 'documentos_legales',
      entidadId: id,
      datosAnteriores: doc
    });

    return true;
  }
}

module.exports = new DocumentosService();
