const unidadesService = require('./unidades.service');
const { successResponse, paginateResponse } = require('../../utils/response.util');

class UnidadesController {
  async listar(req, res, next) {
    try {
      const page = parseInt(req.query.page, 10) || 1;
      const limit = parseInt(req.query.limit, 10) || 50;
      const { items, total } = await unidadesService.listar(req.condominioId, { ...req.query, page, limit });
      return paginateResponse(res, items, total, page, limit);
    } catch (error) {
      next(error);
    }
  }

  async getResumen(req, res, next) {
    try {
      const resumen = await unidadesService.getResumen(req.condominioId);
      return successResponse(res, resumen);
    } catch (error) {
      next(error);
    }
  }

  async findById(req, res, next) {
    try {
      const unidad = await unidadesService.findById(req.params.id, req.condominioId);
      return successResponse(res, unidad);
    } catch (error) {
      next(error);
    }
  }

  async create(req, res, next) {
    try {
      const nueva = await unidadesService.create(req.body, req.condominioId, req.user.usuario_id);
      return successResponse(res, nueva, 'Unidad creada exitosamente', 201);
    } catch (error) {
      next(error);
    }
  }

  async update(req, res, next) {
    try {
      const actualizada = await unidadesService.update(req.params.id, req.condominioId, req.body, req.user.usuario_id);
      return successResponse(res, actualizada, 'Unidad actualizada exitosamente');
    } catch (error) {
      next(error);
    }
  }

  async delete(req, res, next) {
    try {
      await unidadesService.softDelete(req.params.id, req.condominioId, req.user.usuario_id);
      return successResponse(res, null, 'Unidad eliminada exitosamente');
    } catch (error) {
      next(error);
    }
  }

  async darBajaPropietario(req, res, next) {
    try {
      const result = await unidadesService.darBajaPropietario(
        req.params.id,
        req.params.propId,
        req.condominioId,
        req.user.usuario_id
      );
      return successResponse(res, result, 'Titularidad pasada a histórico correctamente');
    } catch (error) {
      next(error);
    }
  }

  async actualizarPropietario(req, res, next) {
    try {
      const result = await unidadesService.actualizarPropietario(
        req.params.id,
        req.params.propId,
        req.body,
        req.condominioId,
        req.user.usuario_id
      );
      return successResponse(res, result, 'Participación del copropietario actualizada correctamente');
    } catch (error) {
      next(error);
    }
  }

  async finalizarContratoResidencia(req, res, next) {
    try {
      const result = await unidadesService.finalizarContratoResidencia(
        req.params.id,
        req.params.contratoId,
        req.condominioId,
        req.user.usuario_id,
        req.user,
        req.rol
      );
      return successResponse(res, result, 'Contrato de residencia finalizado correctamente');
    } catch (error) {
      next(error);
    }
  }

  async getMisUnidades(req, res, next) {
    try {
      const unidades = await unidadesService.getMisUnidades(req.condominioId, req.user.persona_id);
      return successResponse(res, unidades);
    } catch (error) {
      next(error);
    }
  }

  async buscarPersonaPorCiParaInquilino(req, res, next) {
    try {
      const persona = await unidadesService.buscarPersonaPorCiParaInquilino(
        req.params.ci,
        req.condominioId,
        req.user,
        req.rol
      );
      return successResponse(res, persona);
    } catch (error) {
      next(error);
    }
  }

  async prorratearAlicuotasPorM2(req, res, next) {
    try {
      const result = await unidadesService.prorratearAlicuotasPorM2(req.condominioId, req.user.usuario_id);
      return successResponse(res, result, 'Alícuotas prorrateadas por m² exitosamente');
    } catch (error) {
      next(error);
    }
  }

  async createLote(req, res, next) {
    try {
      const creadas = await unidadesService.createLote(req.body.unidades, req.condominioId, req.user.usuario_id);
      return successResponse(res, { cantidad: creadas.length, items: creadas }, `Se importaron ${creadas.length} unidades exitosamente`, 201);
    } catch (error) {
      next(error);
    }
  }

  async asignarPropietario(req, res, next) {
    try {
      const result = await unidadesService.asignarPropietario(
        req.body,
        req.files,
        req.condominioId,
        req.user.usuario_id
      );
      return successResponse(res, result, 'Propietario y respaldo legal registrados correctamente');
    } catch (error) {
      next(error);
    }
  }

  async crearContratoResidencia(req, res, next) {
    try {
      const result = await unidadesService.crearContratoResidencia(
        req.body,
        req.files,
        req.condominioId,
        req.user.usuario_id,
        req.user,
        req.rol
      );
      return successResponse(res, result, 'Contrato de residencia registrado correctamente');
    } catch (error) {
      next(error);
    }
  }

  async getTiposUnidad(req, res, next) {
    try {
      const tipos = await unidadesService.getTiposUnidad();
      return successResponse(res, tipos);
    } catch (error) {
      next(error);
    }
  }

  async getBloques(req, res, next) {
    try {
      const bloques = await unidadesService.getBloques(req.condominioId);
      return successResponse(res, bloques);
    } catch (error) {
      next(error);
    }
  }

  async createBloque(req, res, next) {
    try {
      const nuevo = await unidadesService.createBloque(req.body, req.condominioId, req.user.usuario_id);
      return successResponse(res, nuevo, 'Bloque creado exitosamente', 201);
    } catch (error) {
      next(error);
    }
  }

  async updateBloque(req, res, next) {
    try {
      const actualizado = await unidadesService.updateBloque(req.params.id, req.condominioId, req.body, req.user.usuario_id);
      return successResponse(res, actualizado, 'Bloque actualizado exitosamente');
    } catch (error) {
      next(error);
    }
  }

  async deleteBloque(req, res, next) {
    try {
      await unidadesService.deleteBloque(req.params.id, req.condominioId, req.user.usuario_id);
      return successResponse(res, null, 'Bloque eliminado exitosamente');
    } catch (error) {
      next(error);
    }
  }

  async getPisos(req, res, next) {
    try {
      const bloqueId = req.query.bloque_id || null;
      const pisos = await unidadesService.getPisos(req.condominioId, bloqueId);
      return successResponse(res, pisos);
    } catch (error) {
      next(error);
    }
  }

  async createPiso(req, res, next) {
    try {
      const nuevo = await unidadesService.createPiso(req.body, req.condominioId, req.user.usuario_id);
      return successResponse(res, nuevo, 'Piso creado exitosamente', 201);
    } catch (error) {
      next(error);
    }
  }

  async createPisosLote(req, res, next) {
    try {
      const creados = await unidadesService.createPisosLote(req.body, req.condominioId, req.user.usuario_id);
      return successResponse(res, creados, `Se generaron ${creados.length} pisos exitosamente`, 201);
    } catch (error) {
      next(error);
    }
  }

  async updatePiso(req, res, next) {
    try {
      const actualizado = await unidadesService.updatePiso(req.params.id, req.condominioId, req.body, req.user.usuario_id);
      return successResponse(res, actualizado, 'Piso actualizado exitosamente');
    } catch (error) {
      next(error);
    }
  }

  async deletePiso(req, res, next) {
    try {
      await unidadesService.deletePiso(req.params.id, req.condominioId, req.user.usuario_id);
      return successResponse(res, null, 'Piso eliminado exitosamente');
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new UnidadesController();
