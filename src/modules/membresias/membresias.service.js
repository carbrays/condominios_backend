const bcrypt = require('bcryptjs');
const membresiasRepo = require('./membresias.repository');
const auditoriaService = require('../auditoria/auditoria.service');
const { query } = require('../../config/db');

class MembresiasService {
  async listarPorCondominio(condominioId, filters) {
    return membresiasRepo.listarPorCondominio(condominioId, filters);
  }

  async create(data, usuarioOperadorId, operadorRol = null) {
    const rawUsuarioId = data.usuario_id || data.persona_id;
    if (!rawUsuarioId || !data.condominio_id || !data.rol_id) {
      throw { statusCode: 400, message: 'usuario_id (o persona_id), condominio_id y rol_id son requeridos', code: 'VALIDATION_ERROR' };
    }

    if (data.rol_id === 'SUPER_ADMIN' && operadorRol !== 'SUPER_ADMIN') {
      throw { statusCode: 403, message: 'Solo un SUPER_ADMIN puede asignar el rol SUPER_ADMIN', code: 'FORBIDDEN_ROLE' };
    }

    let finalUsuarioId = null;

    // 1. Verificar si el ID provisto es directamente un usuario existente
    const { rows: userExists } = await query(
      `SELECT id FROM usuarios WHERE id = $1 AND deleted_at IS NULL`,
      [rawUsuarioId]
    );

    if (userExists.length > 0) {
      finalUsuarioId = userExists[0].id;
    } else {
      // 2. Si no es usuario_id, verificar si corresponde al persona_id
      const { rows: personaRows } = await query(
        `SELECT p.id, p.ci, u.id as usuario_id
         FROM personas p
         LEFT JOIN usuarios u ON u.persona_id = p.id AND u.deleted_at IS NULL
         WHERE p.id = $1 AND p.deleted_at IS NULL`,
        [rawUsuarioId]
      );

      if (personaRows.length === 0) {
        throw { statusCode: 404, message: `No se encontró usuario ni persona con ID ${rawUsuarioId}`, code: 'USER_NOT_FOUND' };
      }

      if (personaRows[0].usuario_id) {
        finalUsuarioId = personaRows[0].usuario_id;
      } else {
        // 3. La persona existe pero no tiene usuario creado aún: crearlo automáticamente
        const defaultPassword = personaRows[0].ci ? `ci${personaRows[0].ci}` : 'password123';
        const hash = await bcrypt.hash(defaultPassword, 10);
        const { rows: newUsuario } = await query(
          `INSERT INTO usuarios (persona_id, password_hash, activo)
           VALUES ($1, $2, TRUE)
           RETURNING id;`,
          [personaRows[0].id, hash]
        );
        finalUsuarioId = newUsuario[0].id;
      }
    }

    const payload = {
      ...data,
      usuario_id: finalUsuarioId
    };

    const nueva = await membresiasRepo.create(payload);

    await auditoriaService.registrar({
      usuarioId: usuarioOperadorId,
      condominioId: data.condominio_id,
      accion: 'MEMBRESIA_ASIGNADA',
      entidad: 'membresias',
      entidadId: nueva.id,
      datosNuevos: nueva
    });

    return nueva;
  }

  async updateEstado(id, estado, condominioId, usuarioOperadorId) {
    const membresiaId = parseInt(id, 10);
    if (isNaN(membresiaId)) {
      throw { statusCode: 400, message: 'ID de membresía inválido', code: 'INVALID_ID' };
    }

    if (!['ACTIVO', 'SUSPENDIDO', 'INACTIVO', 'REVOCADO'].includes(estado)) {
      throw { statusCode: 400, message: 'Estado no válido', code: 'INVALID_STATUS' };
    }

    const membresiaActual = await membresiasRepo.findById(membresiaId);
    if (!membresiaActual || String(membresiaActual.condominio_id) !== String(condominioId)) {
      throw { statusCode: 404, message: 'Membresía no encontrada en este condominio', code: 'NOT_FOUND' };
    }

    if (String(membresiaActual.usuario_id) === String(usuarioOperadorId) && estado !== 'ACTIVO') {
      throw { statusCode: 400, message: 'No puedes suspender, inactivar o revocar tu propia membresía activa', code: 'CANNOT_SUSPEND_SELF' };
    }

    const actualizada = await membresiasRepo.updateEstado(membresiaId, estado, condominioId, usuarioOperadorId);
    if (!actualizada) {
      throw { statusCode: 404, message: 'Membresía no encontrada en este condominio', code: 'NOT_FOUND' };
    }

    await auditoriaService.registrar({
      usuarioId: usuarioOperadorId,
      condominioId,
      accion: 'MEMBRESIA_ESTADO_CAMBIADO',
      entidad: 'membresias',
      entidadId: membresiaId,
      datosNuevos: { estado }
    });

    return actualizada;
  }

  async getRoles() {
    return membresiasRepo.getRoles();
  }
}

module.exports = new MembresiasService();
