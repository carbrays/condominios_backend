const condominiosRepo = require('./condominios.repository');
const auditoriaService = require('../auditoria/auditoria.service');
const storageService = require('../../services/storage.service');
const { emitToCondominio } = require('../../services/socket.service');

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);

class CondominiosService {
  async saveCondominioImage(file) {
    if (!file) return undefined;
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      throw { statusCode: 400, message: 'Formato de imagen no válido. Use JPG, PNG, WEBP o HEIC.', code: 'INVALID_IMAGE_TYPE' };
    }
    return storageService.saveFile(file, 'condominios');
  }

  async listar(query) {
    return condominiosRepo.listar(query);
  }

  async findById(id) {
    const condominio = await condominiosRepo.findById(id);
    if (!condominio) {
      throw { statusCode: 404, message: 'Condominio no encontrado', code: 'NOT_FOUND' };
    }
    return condominio;
  }

  async create(data, usuarioId, file = null) {
    if (!data.nombre || !data.direccion || !data.ciudad) {
      throw { statusCode: 400, message: 'Nombre, dirección y ciudad son requeridos', code: 'VALIDATION_ERROR' };
    }

    const payload = { ...data };
    if (file) {
      payload.logo_url = await this.saveCondominioImage(file);
    }

    const nuevo = await condominiosRepo.create(payload);

    await auditoriaService.registrar({
      usuarioId,
      condominioId: nuevo.id,
      accion: 'CONDOMINIO_CREADO',
      entidad: 'condominios',
      entidadId: nuevo.id,
      datosNuevos: nuevo
    });

    return nuevo;
  }

  async update(id, data, usuarioId, file = null) {
    const anterior = await this.findById(id);
    const payload = { ...data };

    if (file) {
      payload.logo_url = await this.saveCondominioImage(file);
    }

    const actualizado = await condominiosRepo.update(id, payload);

    if (file && anterior.logo_url && anterior.logo_url.startsWith('/uploads/')) {
      await storageService.deleteFile(anterior.logo_url);
    }

    await auditoriaService.registrar({
      usuarioId,
      condominioId: id,
      accion: 'CONDOMINIO_ACTUALIZADO',
      entidad: 'condominios',
      entidadId: id,
      datosAnteriores: anterior,
      datosNuevos: actualizado
    });

    return actualizado;
  }

  async softDelete(id, usuarioId) {
    await this.findById(id);
    await condominiosRepo.softDelete(id, usuarioId);

    await auditoriaService.registrar({
      usuarioId,
      condominioId: id,
      accion: 'CONDOMINIO_ELIMINADO',
      entidad: 'condominios',
      entidadId: id
    });

    return true;
  }

  async getDashboard(condominioId) {
    const stats = await condominiosRepo.getDashboardStats(condominioId);
    return stats;
  }
}

module.exports = new CondominiosService();
