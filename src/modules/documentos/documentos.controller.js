const documentosService = require('./documentos.service');
const storageService = require('../../services/storage.service');
const { successResponse } = require('../../utils/response.util');

class DocumentosController {
  async listar(req, res, next) {
    try {
      const docs = await documentosService.listar(req.condominioId, {
        unidad_id: req.query.unidad_id,
        persona_id: req.query.persona_id,
        tipo_documento: req.query.tipo_documento
      });
      return successResponse(res, docs);
    } catch (error) {
      next(error);
    }
  }

  async create(req, res, next) {
    try {
      const nuevo = await documentosService.create(
        req.file,
        req.body,
        req.condominioId,
        req.user.usuario_id
      );
      return successResponse(res, nuevo, 'Documento subido exitosamente', 201);
    } catch (error) {
      next(error);
    }
  }

  async descargarArchivo(req, res, next) {
    try {
      const { doc } = await documentosService.getLocalFile(req.params.id, req.condominioId);
      const decrypted = storageService.readFileDecrypted(doc.archivo_url);
      if (!decrypted) {
        return res.status(404).json({ success: false, message: 'Archivo no encontrado', code: 'FILE_NOT_FOUND' });
      }
      res.setHeader('Content-Type', decrypted.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${decrypted.fileName}"`);
      return res.send(decrypted.buffer);
    } catch (error) {
      next(error);
    }
  }

  async delete(req, res, next) {
    try {
      await documentosService.delete(req.params.id, req.condominioId, req.user.usuario_id);
      return successResponse(res, null, 'Documento eliminado exitosamente');
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new DocumentosController();
