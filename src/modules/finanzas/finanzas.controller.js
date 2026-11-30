const finanzasService = require('./finanzas.service');
const transparenciaAlertasService = require('./transparencia_alertas.service');
const { successResponse, paginateResponse } = require('../../utils/response.util');

class FinanzasController {
  async getConceptosGasto(req, res, next) {
    try {
      const conceptos = await finanzasService.getConceptosGasto(req.condominioId);
      return successResponse(res, conceptos);
    } catch (error) {
      next(error);
    }
  }

  async createConceptoGasto(req, res, next) {
    try {
      const nuevo = await finanzasService.createConceptoGasto(req.condominioId, req.body, req.user.usuario_id);
      return successResponse(res, nuevo, 'Concepto de gasto creado exitosamente', 201);
    } catch (error) {
      next(error);
    }
  }

  async listarExpensas(req, res, next) {
    try {
      const page = parseInt(req.query.page, 10) || 1;
      const limit = parseInt(req.query.limit, 10) || 50;
      const { items, total } = await finanzasService.listarExpensas(req.condominioId, { ...req.query, page, limit });
      return paginateResponse(res, items, total, page, limit);
    } catch (error) {
      next(error);
    }
  }

  async getResumenExpensas(req, res, next) {
    try {
      const resumen = await finanzasService.getResumenExpensas(req.condominioId, req.query.periodo);
      return successResponse(res, resumen);
    } catch (error) {
      next(error);
    }
  }

  async getExpensaById(req, res, next) {
    try {
      const exp = await finanzasService.getExpensaById(req.params.id, req.condominioId);
      return successResponse(res, exp);
    } catch (error) {
      next(error);
    }
  }

  async crearExpensaIndividual(req, res, next) {
    try {
      const exp = await finanzasService.crearExpensaIndividual(req.condominioId, req.body, req.user.usuario_id);
      return successResponse(res, exp, 'Expensa emitida exitosamente', 201);
    } catch (error) {
      next(error);
    }
  }

  async anularExpensa(req, res, next) {
    try {
      const exp = await finanzasService.anularExpensa(req.params.id, req.condominioId, req.body?.motivo, req.user.usuario_id);
      return successResponse(res, exp, 'Expensa anulada exitosamente');
    } catch (error) {
      next(error);
    }
  }

  async procesarMora(req, res, next) {
    try {
      const resumen = await finanzasService.procesarMora(req.condominioId, req.user.usuario_id);
      return successResponse(res, resumen, 'Mora procesada exitosamente');
    } catch (error) {
      next(error);
    }
  }

  async generarExpensasMensuales(req, res, next) {
    try {
      const result = await finanzasService.generarExpensasMensuales(req.condominioId, req.body, req.user.usuario_id);
      return successResponse(res, result, 'Expensas generadas exitosamente');
    } catch (error) {
      next(error);
    }
  }

  async getEstadoDeCuenta(req, res, next) {
    try {
      const { unidad_id } = req.params;
      const estado = await finanzasService.getEstadoDeCuenta(req.condominioId, unidad_id);
      return successResponse(res, estado);
    } catch (error) {
      next(error);
    }
  }

  // Alertas de Vencimiento (RF-07)
  async getConfigAlertas(req, res, next) {
    try {
      const config = await transparenciaAlertasService.getConfigAlertas(req.condominioId);
      return successResponse(res, config);
    } catch (error) {
      next(error);
    }
  }

  async updateConfigAlertas(req, res, next) {
    try {
      const config = await transparenciaAlertasService.updateConfigAlertas(req.condominioId, req.body, req.user.usuario_id);
      return successResponse(res, config, 'Configuración de alertas actualizada');
    } catch (error) {
      next(error);
    }
  }

  async ejecutarAlertas(req, res, next) {
    try {
      const resumen = await transparenciaAlertasService.ejecutarAlertasCondominio(req.condominioId);
      return successResponse(res, resumen, 'Alertas ejecutadas exitosamente');
    } catch (error) {
      next(error);
    }
  }

  // Transparencia de Gastos (Rendición de Cuentas)
  async listarTransparencia(req, res, next) {
    try {
      const data = await transparenciaAlertasService.listarEgresos(req.condominioId, req.query);
      return successResponse(res, data);
    } catch (error) {
      next(error);
    }
  }

  async registrarTransparencia(req, res, next) {
    try {
      const egreso = await transparenciaAlertasService.registrarEgreso(req.condominioId, req.body, req.file, req.user.usuario_id);
      return successResponse(res, egreso, 'Gasto registrado en rendición de cuentas', 201);
    } catch (error) {
      next(error);
    }
  }

  async eliminarTransparencia(req, res, next) {
    try {
      await transparenciaAlertasService.eliminarEgreso(req.params.id, req.condominioId, req.user.usuario_id);
      return successResponse(res, null, 'Egreso eliminado');
    } catch (error) {
      next(error);
    }
  }

  // Reporte Financiero para Excel/PDF (RF-08)
  async getReporteFinanciero(req, res, next) {
    try {
      const reporte = await transparenciaAlertasService.getReporteFinanciero(req.condominioId, req.query.periodo);
      return successResponse(res, reporte);
    } catch (error) {
      next(error);
    }
  }
}

module.exports = new FinanzasController();
