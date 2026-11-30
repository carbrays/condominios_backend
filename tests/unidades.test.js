const test = require('node:test');
const assert = require('node:assert/strict');

const unidadesService = require('../src/modules/unidades/unidades.service');
const unidadesRepo = require('../src/modules/unidades/unidades.repository');
const auditoriaService = require('../src/modules/auditoria/auditoria.service');

test('UnidadesService.create permite alicuota 0 y rechaza valores fuera de [0, 1]', async () => {
  const origCreate = unidadesRepo.create;
  const origAudit = auditoriaService.registrar;

  let payloadRecibido = null;
  unidadesRepo.create = async (data) => {
    payloadRecibido = data;
    return { id: 10, ...data };
  };
  auditoriaService.registrar = async () => {};

  try {
    const creada = await unidadesService.create(
      { codigo: ' PK-01 ', tipo_unidad_id: 'PARQUEO', alicuota: 0 },
      1,
      99
    );
    assert.equal(creada.codigo, 'PK-01');
    assert.equal(payloadRecibido.alicuota, 0);

    await assert.rejects(
      () => unidadesService.create({ codigo: 'DEP-1', tipo_unidad_id: 'DEPARTAMENTO', alicuota: -0.01 }, 1, 99),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    await assert.rejects(
      () => unidadesService.create({ codigo: 'DEP-2', tipo_unidad_id: 'DEPARTAMENTO', alicuota: 1.5 }, 1, 99),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );
  } finally {
    unidadesRepo.create = origCreate;
    auditoriaService.registrar = origAudit;
  }
});

test('UnidadesService.softDelete bloquea eliminación si hay expensas pendientes o contratos activos', async () => {
  const origFind = unidadesRepo.findById;
  const origDeps = unidadesRepo.tieneDependenciasActivas;
  const origSoftDelete = unidadesRepo.softDelete;
  const origAudit = auditoriaService.registrar;

  unidadesRepo.findById = async (id, condominioId) => ({ id, condominio_id: condominioId, codigo: 'DEP-101' });
  auditoriaService.registrar = async () => {};

  try {
    unidadesRepo.tieneDependenciasActivas = async () => ({ expensasPendientes: 2, contratosActivos: 0 });
    await assert.rejects(
      () => unidadesService.softDelete(5, 1, 99),
      (err) => err.statusCode === 409 && err.code === 'CONFLICT'
    );

    let eliminado = false;
    unidadesRepo.tieneDependenciasActivas = async () => ({ expensasPendientes: 0, contratosActivos: 0 });
    unidadesRepo.softDelete = async () => { eliminado = true; };

    const ok = await unidadesService.softDelete(5, 1, 99);
    assert.equal(ok, true);
    assert.equal(eliminado, true);
  } finally {
    unidadesRepo.findById = origFind;
    unidadesRepo.tieneDependenciasActivas = origDeps;
    unidadesRepo.softDelete = origSoftDelete;
    auditoriaService.registrar = origAudit;
  }
});

test('UnidadesService.crearContratoResidencia valida fechas y acepta alta rápida sin persona_id', async () => {
  const origCrearContrato = unidadesRepo.crearContratoResidencia;
  const origAudit = auditoriaService.registrar;

  let llamadoCon = null;
  unidadesRepo.crearContratoResidencia = async (data, condominioId) => {
    llamadoCon = { data, condominioId };
    return { id: 77, ...data };
  };
  auditoriaService.registrar = async () => {};

  try {
    await assert.rejects(
      () => unidadesService.crearContratoResidencia(
        { unidad_id: 1, persona_id: 2, fecha_inicio: '2026-12-01', fecha_fin: '2026-11-01' },
        10,
        99
      ),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    const res = await unidadesService.crearContratoResidencia(
      { unidad_id: 1, ci: '777888', nombres: 'Ana', apellidos: 'Perez', fecha_inicio: '2026-11-28' },
      10,
      99
    );
    assert.equal(res.id, 77);
    assert.equal(llamadoCon.condominioId, 10);
  } finally {
    unidadesRepo.crearContratoResidencia = origCrearContrato;
    auditoriaService.registrar = origAudit;
  }
});

test('UnidadesService.createLote valida lote vacío y normaliza datos', async () => {
  const origLote = unidadesRepo.createLote;
  const origAudit = auditoriaService.registrar;

  let itemsRecibidos = null;
  unidadesRepo.createLote = async (items) => {
    itemsRecibidos = items;
    return items.map((it, i) => ({ id: i + 1, ...it }));
  };
  auditoriaService.registrar = async () => {};

  try {
    await assert.rejects(
      () => unidadesService.createLote([], 1, 99),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );

    const creadas = await unidadesService.createLote(
      [{ codigo: ' DEP-201 ', tipo_unidad_id: 'departamento', alicuota: 0.045, metros_cuadrados: '90' }],
      1,
      99
    );
    assert.equal(creadas.length, 1);
    assert.equal(itemsRecibidos[0].codigo, 'DEP-201');
    assert.equal(itemsRecibidos[0].tipo_unidad_id, 'DEPARTAMENTO');
    assert.equal(itemsRecibidos[0].metros_cuadrados, 90);

    // Soporta alicuota_porcentaje (0-100), normaliza espacios a guiones y detecta duplicados
    const creadasPct = await unidadesService.createLote(
      [{ codigo: 'torre a 101', tipo_unidad_id: 'departamento', alicuota_porcentaje: 4.85, piso_numero: 1 }],
      1,
      99
    );
    assert.equal(creadasPct.length, 1);
    assert.equal(itemsRecibidos[0].codigo, 'TORRE-A-101');
    assert.equal(itemsRecibidos[0].alicuota, 0.0485);
    assert.equal(itemsRecibidos[0].piso_numero, 1);

    await assert.rejects(
      () => unidadesService.createLote(
        [
          { codigo: 'A-101', tipo_unidad_id: 'DEPARTAMENTO', alicuota_porcentaje: 5 },
          { codigo: 'a 101', tipo_unidad_id: 'DEPARTAMENTO', alicuota_porcentaje: 5 }
        ],
        1,
        99
      ),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );
  } finally {
    unidadesRepo.createLote = origLote;
    auditoriaService.registrar = origAudit;
  }
});
