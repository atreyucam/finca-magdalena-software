const db = require("../../db");
const nominaService = require("../../modules/nomina/nomina.service");
const nominaHelpers = require("../../modules/nomina/nomina.helpers");
const legacyPagosService = require("../../modules/pagos/pagos.service");
const tesoreriaService = require("../../modules/tesoreria/tesoreria.service");

const shouldRun = process.env.RUN_PG_INTEGRATION === "1";
const describePg = shouldRun ? describe : describe.skip;

jest.setTimeout(120000);

let workerSequence = 0;

async function grantFincaAccess(usuarioId, fincaId) {
  await db.models.UsuarioFinca.findOrCreate({
    where: { usuario_id: usuarioId, finca_id: fincaId },
    defaults: { estado: "ACTIVA" },
  });
}

function money(value) {
  return Number(value).toFixed(2);
}

function addDays(dateOnly, days) {
  const date = new Date(`${dateOnly}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function weekRange(index) {
  const base = new Date("2026-01-05T00:00:00.000Z");
  base.setUTCDate(base.getUTCDate() + (index * 7));
  const start = base.toISOString().slice(0, 10);
  return { fecha_inicio: start, fecha_fin: addDays(start, 6) };
}

function flexibleRange(index, totalDias) {
  const base = weekRange(index);
  return {
    fecha_inicio: base.fecha_inicio,
    fecha_fin: addDays(base.fecha_inicio, totalDias - 1),
  };
}

async function resetAndSeed() {
  await db.sync({ force: true });
  await db.seed();
}

async function buildOwnerActor() {
  const owner = await db.models.Usuario.findOne({
    include: [{ model: db.models.Role, where: { nombre: "Propietario" } }],
    order: [["id", "ASC"]],
  });
  if (!owner) throw new Error("No existe propietario base en seed");

  return {
    owner,
    actor: { sub: owner.id, role: owner.Role.nombre },
  };
}

async function createWorker(role, suffix, name = "Trabajador") {
  workerSequence += 1;
  const uniqueDigits = String(100000000 + workerSequence).slice(-8);
  return db.models.Usuario.create({
    cedula: `11${uniqueDigits}`.slice(0, 10),
    nombres: name,
    apellidos: `Nomina ${suffix}`,
    email: `worker.${suffix}@nomina.pg.test`,
    password_hash: null,
    role_id: role.id,
    estado: "Activo",
    tipo: "Fijo",
    protegido: false,
  });
}

async function createTaskContext(suffix) {
  const finca = await db.models.Finca.create({
    nombre: `Finca Nomina ${suffix}`,
    hectareas_totales: "8.00",
    ubicacion: "Zona PG",
    estado: "Activo",
  });

  const lote = await db.models.Lote.create({
    nombre: `Lote Nomina ${suffix}`,
    finca_id: finca.id,
    superficie_ha: "2.50",
    numero_plantas: 900,
    fecha_siembra: "2025-01-10",
    estado: "Activo",
  });

  const cosecha = await db.models.Cosecha.create({
    finca_id: finca.id,
    nombre: `Cosecha Nomina ${suffix}`,
    numero: Number(String(suffix).replace(/\D/g, "").slice(-6)) || 1,
    codigo: `COSECHA-NOM-${suffix}`.slice(0, 40),
    anio_agricola: "2026",
    fecha_inicio: "2026-01-01",
    estado: "Activa",
  });

  const periodo = await db.models.PeriodoCosecha.create({
    cosecha_id: cosecha.id,
    nombre: "desarrollo",
  });

  return { finca, lote, cosecha, periodo };
}

async function createVerifiedActivity({
  owner,
  worker,
  context,
  fecha,
  tipoActividad,
  index,
}) {
  const tarea = await db.models.Tarea.create({
    tipo_id: tipoActividad.id,
    lote_id: context.lote.id,
    cosecha_id: context.cosecha.id,
    periodo_id: context.periodo.id,
    creador_id: owner.id,
    fecha_programada: `${fecha}T08:00:00.000Z`,
    titulo: `${tipoActividad.nombre} ${index}`,
    descripcion: "Actividad verificada para nómina",
    fecha_inicio_real: `${fecha}T08:15:00.000Z`,
    fecha_fin_real: `${fecha}T11:00:00.000Z`,
    duracion_real_min: 165,
    estado: "Verificada",
    detalles: { origen: "nomina-pg-test" },
  });

  await db.models.TareaAsignacion.create({
    tarea_id: tarea.id,
    usuario_id: worker.id,
    rol_en_tarea: "Ejecutor",
    asignado_por_id: owner.id,
    fecha_asignacion: new Date(`${fecha}T07:50:00.000Z`),
  });

  await db.models.TareaEstado.create({
    tarea_id: tarea.id,
    estado: "Verificada",
    usuario_id: owner.id,
    comentario: "Verificada para nómina",
    fecha: new Date(`${fecha}T12:00:00.000Z`),
  });

  return tarea;
}

async function createWeeklyActivities({
  owner,
  workers,
  week,
  countsByWorker,
  suffix,
}) {
  const context = await createTaskContext(suffix);
  await grantFincaAccess(owner.id, context.finca.id);
  for (const worker of workers) {
    await grantFincaAccess(worker.id, context.finca.id);
  }
  const tipoNutricion = await db.models.TipoActividad.findOne({ where: { codigo: "nutricion" } });
  const tipoPoda = await db.models.TipoActividad.findOne({ where: { codigo: "poda" } });
  const tipos = [tipoNutricion, tipoPoda].filter(Boolean);

  let sequence = 0;
  for (const worker of workers) {
    const count = countsByWorker[worker.id] || 0;
    for (let index = 0; index < count; index += 1) {
      const fecha = addDays(week.fecha_inicio, index % 5);
      await createVerifiedActivity({
        owner,
        worker,
        context,
        fecha,
        tipoActividad: tipos[index % tipos.length],
        index: `${suffix}-${sequence}`,
      });
      sequence += 1;
    }
  }

  return context;
}

async function createCuenta({ ownerActor, suffix, tipo, saldoInicial = 0, abrirTurno = false }) {
  const cuenta = await tesoreriaService.crearCuentaTesoreria({
    nombre: `Cuenta ${tipo} ${suffix}`,
    tipo,
    saldo_inicial: saldoInicial,
    observacion_inicial: `Saldo inicial ${suffix}`,
  });

  if (abrirTurno && tipo === "CAJA") {
    await tesoreriaService.abrirTurnoCaja(ownerActor, cuenta.id, { saldo_inicial: saldoInicial });
  }

  return cuenta;
}

function findDetalleByWorker(nomina, workerId) {
  return nomina.detalles.find((detalle) => Number(detalle.trabajador_id) === Number(workerId));
}

describePg("nomina postgres integration", () => {
  let owner;
  let ownerActor;
  let trabajadorRole;

  beforeAll(async () => {
    await resetAndSeed();
    ({ owner, actor: ownerActor } = await buildOwnerActor());
    trabajadorRole = await db.models.Role.findOne({ where: { nombre: "Trabajador" } });
  });

  afterAll(async () => {
    await db.sequelize.close();
  });

  test("1. genera nómina semanal con trabajadores con actividades", async () => {
    const week = weekRange(0);
    const workerA = await createWorker(trabajadorRole, "nom-01-a", "Ana");
    const workerB = await createWorker(trabajadorRole, "nom-01-b", "Beto");

    await createWeeklyActivities({
      owner,
      workers: [workerA, workerB],
      week,
      countsByWorker: { [workerA.id]: 2, [workerB.id]: 3 },
      suffix: "nom-01",
    });

    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);

    expect(nomina.estado).toBe("BORRADOR");
    expect(nomina.detalles).toHaveLength(2);
    expect(findDetalleByWorker(nomina, workerA.id).total_actividades).toBe(2);
    expect(findDetalleByWorker(nomina, workerB.id).total_actividades).toBe(3);
    expect(findDetalleByWorker(nomina, workerA.id).resumen_actividades.actividades[0]).toEqual(
      expect.objectContaining({
        finca_id: expect.any(Number),
        finca_nombre: expect.any(String),
        lote_id: expect.any(Number),
        lote_nombre: expect.any(String),
      })
    );
  });

  test("2. no incluye trabajadores sin actividades", async () => {
    const week = weekRange(1);
    const workerA = await createWorker(trabajadorRole, "nom-02-a", "Carla");
    const workerB = await createWorker(trabajadorRole, "nom-02-b", "Diego");

    await createWeeklyActivities({
      owner,
      workers: [workerA],
      week,
      countsByWorker: { [workerA.id]: 1, [workerB.id]: 0 },
      suffix: "nom-02",
    });

    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);

    expect(nomina.detalles).toHaveLength(1);
    expect(findDetalleByWorker(nomina, workerA.id)).toBeTruthy();
    expect(findDetalleByWorker(nomina, workerB.id)).toBeUndefined();
  });

  test("3. error al intentar generar nómina vacía", async () => {
    const week = weekRange(2);
    await expect(nominaService.generarNominaSemanal(ownerActor, week)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  test("3.1 permite generar nómina con rango válido menor a 7 días y devuelve warning", async () => {
    const range = flexibleRange(20, 3);
    const worker = await createWorker(trabajadorRole, "nom-03-1", "Tamara");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week: range,
      countsByWorker: { [worker.id]: 2 },
      suffix: "nom-03-1",
    });

    const nomina = await nominaService.generarNominaSemanal(ownerActor, range);

    expect(nomina.fecha_inicio).toBe(range.fecha_inicio);
    expect(nomina.fecha_fin).toBe(range.fecha_fin);
    expect(nomina.politica_rango.total_dias).toBe(3);
    expect(nomina.politica_rango.es_semana_calendario_completa).toBe(false);
    expect(nomina.politica_rango.warnings).toHaveLength(1);
  });

  test("3.2 rechaza rango mayor a 7 días", async () => {
    const range = flexibleRange(21, 8);

    await expect(nominaService.generarNominaSemanal(ownerActor, range)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  test("3.3 bloquea duplicado activo por mismo rango", async () => {
    const week = weekRange(22);
    const worker = await createWorker(trabajadorRole, "nom-03-3", "Ulises");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 1 },
      suffix: "nom-03-3",
    });

    await nominaService.generarNominaSemanal(ownerActor, week);

    await expect(nominaService.generarNominaSemanal(ownerActor, week)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  test("3.4 permite regenerar mismo rango cuando la nómina previa está ANULADA", async () => {
    const week = weekRange(23);
    const worker = await createWorker(trabajadorRole, "nom-03-4", "Valeria");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 2 },
      suffix: "nom-03-4",
    });

    const original = await nominaService.generarNominaSemanal(ownerActor, week);
    await nominaService.anularNomina(ownerActor, original.id, {
      motivo_anulacion: "Regeneración controlada",
    });

    const regenerada = await nominaService.generarNominaSemanal(ownerActor, week);

    expect(regenerada.id).not.toBe(original.id);
    expect(regenerada.estado).toBe("BORRADOR");
  });

  test("4. define monto, bonificación y descuento", async () => {
    const week = weekRange(3);
    const worker = await createWorker(trabajadorRole, "nom-04", "Elena");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 2 },
      suffix: "nom-04",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);

    const actualizado = await nominaService.definirMontoNominaDetalle(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto_definido: 80,
      bonificaciones: 10,
      descuentos: 5,
      motivo_descuento: "Anticipo",
      total_neto: 85,
    });

    expect(actualizado.monto_definido).toBe("80.00");
    expect(actualizado.bonificaciones).toBe("10.00");
    expect(actualizado.descuentos).toBe("5.00");
    expect(actualizado.total_neto).toBe("85.00");
  });

  test("5. bloquea edición de evidencia de actividades", async () => {
    const week = weekRange(4);
    const worker = await createWorker(trabajadorRole, "nom-05", "Fabian");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 1 },
      suffix: "nom-05",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);

    await expect(
      nominaService.definirMontoNominaDetalle(ownerActor, {
        nomina_detalle_id: detalle.id,
        monto_definido: 50,
        bonificaciones: 0,
        descuentos: 0,
        total_actividades: 99,
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test("6. bloquea cambios fuera de BORRADOR", async () => {
    const week = weekRange(5);
    const worker = await createWorker(trabajadorRole, "nom-06", "Gloria");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 2 },
      suffix: "nom-06",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);

    await nominaService.definirMontoNominaDetalle(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto_definido: 70,
      bonificaciones: 0,
      descuentos: 0,
      total_neto: 70,
    });
    await nominaService.aprobarNomina(ownerActor, nomina.id);

    await expect(
      nominaService.definirMontoNominaDetalle(ownerActor, {
        nomina_detalle_id: detalle.id,
        monto_definido: 75,
        bonificaciones: 0,
        descuentos: 0,
        total_neto: 75,
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  test("7. aprueba nómina válida", async () => {
    const week = weekRange(6);
    const worker = await createWorker(trabajadorRole, "nom-07", "Hector");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 3 },
      suffix: "nom-07",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);

    await nominaService.definirMontoNominaDetalle(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto_definido: 90,
      bonificaciones: 5,
      descuentos: 0,
      total_neto: 95,
    });

    const aprobada = await nominaService.aprobarNomina(ownerActor, nomina.id);

    expect(aprobada.estado).toBe("APROBADA");
    expect(aprobada.total_nomina).toBe("95.00");
    expect(aprobada.detalles[0].estado).toBe("APROBADO");
  });

  test("8. bloquea aprobación si falta monto definido", async () => {
    const week = weekRange(7);
    const worker = await createWorker(trabajadorRole, "nom-08", "Irma");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 1 },
      suffix: "nom-08",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);

    await expect(nominaService.aprobarNomina(ownerActor, nomina.id)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  test("9. bloquea doble aprobación", async () => {
    const week = weekRange(8);
    const worker = await createWorker(trabajadorRole, "nom-09", "Jorge");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 2 },
      suffix: "nom-09",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);

    await nominaService.definirMontoNominaDetalle(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto_definido: 60,
      bonificaciones: 0,
      descuentos: 0,
      total_neto: 60,
    });
    await nominaService.aprobarNomina(ownerActor, nomina.id);

    await expect(nominaService.aprobarNomina(ownerActor, nomina.id)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  test("10. registra pago parcial de nómina", async () => {
    const week = weekRange(9);
    const worker = await createWorker(trabajadorRole, "nom-10", "Karen");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 3 },
      suffix: "nom-10",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);
    await nominaService.definirMontoNominaDetalle(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto_definido: 100,
      bonificaciones: 0,
      descuentos: 0,
      total_neto: 100,
    });
    await nominaService.aprobarNomina(ownerActor, nomina.id);
    const banco = await createCuenta({ ownerActor, suffix: "nom-10", tipo: "BANCO", saldoInicial: 150 });

    const result = await nominaService.registrarPagoNomina(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto: 40,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: week.fecha_fin,
    });

    expect(result.detalle.pagado_total).toBe("40.00");
    expect(result.detalle.pendiente).toBe("60.00");
    expect(result.detalle.estado).toBe("APROBADO");
    expect(result.nomina.estado).toBe("APROBADA");
  });

  test("11. registra pago total de detalle", async () => {
    const week = weekRange(10);
    const worker = await createWorker(trabajadorRole, "nom-11", "Luis");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 2 },
      suffix: "nom-11",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);
    await nominaService.definirMontoNominaDetalle(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto_definido: 75,
      bonificaciones: 5,
      descuentos: 0,
      total_neto: 80,
    });
    await nominaService.aprobarNomina(ownerActor, nomina.id);
    const banco = await createCuenta({ ownerActor, suffix: "nom-11", tipo: "BANCO", saldoInicial: 120 });

    const result = await nominaService.registrarPagoNomina(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto: 80,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: week.fecha_fin,
    });

    expect(result.detalle.pendiente).toBe("0.00");
    expect(result.detalle.estado).toBe("PAGADO");
    expect(result.nomina.estado).toBe("PAGADA");
  });

  test("12. no permite pagar más del pendiente", async () => {
    const week = weekRange(11);
    const worker = await createWorker(trabajadorRole, "nom-12", "Maria");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 1 },
      suffix: "nom-12",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);
    await nominaService.definirMontoNominaDetalle(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto_definido: 55,
      bonificaciones: 0,
      descuentos: 0,
      total_neto: 55,
    });
    await nominaService.aprobarNomina(ownerActor, nomina.id);
    const banco = await createCuenta({ ownerActor, suffix: "nom-12", tipo: "BANCO", saldoInicial: 200 });

    await expect(
      nominaService.registrarPagoNomina(ownerActor, {
        nomina_detalle_id: detalle.id,
        monto: 60,
        metodo_pago: "TRANSFERENCIA",
        cuenta_id: banco.id,
        fecha: week.fecha_fin,
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test("13. integra correctamente con Tesorería", async () => {
    const week = weekRange(12);
    const worker = await createWorker(trabajadorRole, "nom-13", "Nadia");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 4 },
      suffix: "nom-13",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);
    await nominaService.definirMontoNominaDetalle(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto_definido: 90,
      bonificaciones: 10,
      descuentos: 0,
      total_neto: 100,
    });
    await nominaService.aprobarNomina(ownerActor, nomina.id);
    const banco = await createCuenta({ ownerActor, suffix: "nom-13", tipo: "BANCO", saldoInicial: 140 });

    await nominaService.registrarPagoNomina(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto: 45,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: week.fecha_fin,
      observaciones: "Pago parcial integrado",
    });

    const pagos = await tesoreriaService.obtenerPagosNomina(detalle.id);
    const movimientos = await tesoreriaService.listarMovimientosTesoreria({ origen_tipo: "NOMINA" });
    const cuenta = await tesoreriaService.obtenerCuentaTesoreria(banco.id);

    expect(pagos.pagos).toHaveLength(1);
    expect(pagos.pagos[0].monto).toBe("45.00");
    expect(movimientos.some((mov) => Number(mov.origen_id) === Number(detalle.id) && mov.monto === "45.00")).toBe(true);
    expect(cuenta.saldo_actual).toBe("95.00");
  });

  test("13.1 Tesorería registra dinero sin gobernar estados de Nómina", async () => {
    const week = weekRange(24);
    const worker = await createWorker(trabajadorRole, "nom-13-1", "Walter");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 2 },
      suffix: "nom-13-1",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);
    await nominaService.definirMontoNominaDetalle(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto_definido: 50,
      bonificaciones: 0,
      descuentos: 0,
      total_neto: 50,
    });
    await nominaService.aprobarNomina(ownerActor, nomina.id);
    const banco = await createCuenta({ ownerActor, suffix: "nom-13-1", tipo: "BANCO", saldoInicial: 100 });

    await tesoreriaService.registrarPagoNomina(ownerActor, detalle.id, {
      monto: 50,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: week.fecha_fin,
    });

    const recargada = await nominaService.obtenerNominaPorId(nomina.id);
    const detalleRecargado = findDetalleByWorker(recargada, worker.id);

    expect(detalleRecargado.pagado_total).toBe("50.00");
    expect(detalleRecargado.estado).toBe("APROBADO");
    expect(recargada.estado).toBe("APROBADA");
  });

  test("14. permite anulación válida en BORRADOR", async () => {
    const week = weekRange(13);
    const worker = await createWorker(trabajadorRole, "nom-14", "Oscar");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 2 },
      suffix: "nom-14",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);

    const anulada = await nominaService.anularNomina(ownerActor, nomina.id, {
      motivo_anulacion: "Corrección de consolidación",
    });

    expect(anulada.estado).toBe("ANULADA");
    expect(anulada.motivo_anulacion).toBe("Corrección de consolidación");
  });

  test("15. permite anulación válida en APROBADA sin pagos", async () => {
    const week = weekRange(14);
    const worker = await createWorker(trabajadorRole, "nom-15", "Paola");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 2 },
      suffix: "nom-15",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);
    await nominaService.definirMontoNominaDetalle(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto_definido: 88,
      bonificaciones: 0,
      descuentos: 3,
      motivo_descuento: "Descuento operativo",
      total_neto: 85,
    });
    await nominaService.aprobarNomina(ownerActor, nomina.id);

    const anulada = await nominaService.anularNomina(ownerActor, nomina.id, {
      motivo_anulacion: "Error de aprobación",
    });

    expect(anulada.estado).toBe("ANULADA");
  });

  test("16. bloquea anulación si ya hay pagos registrados", async () => {
    const week = weekRange(15);
    const worker = await createWorker(trabajadorRole, "nom-16", "Quentin");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 2 },
      suffix: "nom-16",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);
    await nominaService.definirMontoNominaDetalle(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto_definido: 65,
      bonificaciones: 5,
      descuentos: 0,
      total_neto: 70,
    });
    await nominaService.aprobarNomina(ownerActor, nomina.id);
    const banco = await createCuenta({ ownerActor, suffix: "nom-16", tipo: "BANCO", saldoInicial: 100 });
    await nominaService.registrarPagoNomina(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto: 20,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: week.fecha_fin,
    });

    await expect(
      nominaService.anularNomina(ownerActor, nomina.id, {
        motivo_anulacion: "No debería anular",
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  test("17. flujo real: generar -> definir -> aprobar -> pagar parcial -> pagar total", async () => {
    const week = weekRange(16);
    const worker = await createWorker(trabajadorRole, "nom-17", "Rocio");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 5 },
      suffix: "nom-17",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);
    await nominaService.definirMontoNominaDetalle(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto_definido: 110,
      bonificaciones: 10,
      descuentos: 5,
      motivo_descuento: "Anticipo",
      total_neto: 115,
    });
    const aprobada = await nominaService.aprobarNomina(ownerActor, nomina.id);
    const banco = await createCuenta({ ownerActor, suffix: "nom-17", tipo: "BANCO", saldoInicial: 200 });

    const parcial = await nominaService.registrarPagoNomina(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto: 40,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: week.fecha_fin,
    });
    const final = await nominaService.registrarPagoNomina(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto: 75,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: addDays(week.fecha_fin, 1),
    });

    expect(aprobada.estado).toBe("APROBADA");
    expect(parcial.detalle.pendiente).toBe("75.00");
    expect(final.detalle.estado).toBe("PAGADO");
    expect(final.nomina.estado).toBe("PAGADA");
  });

  test("18. flujo real PostgreSQL con salida real en Tesorería y métodos válidos", async () => {
    const week = weekRange(17);
    const worker = await createWorker(trabajadorRole, "nom-18", "Sofia");
    await createWeeklyActivities({
      owner,
      workers: [worker],
      week,
      countsByWorker: { [worker.id]: 3 },
      suffix: "nom-18",
    });
    const nomina = await nominaService.generarNominaSemanal(ownerActor, week);
    const detalle = findDetalleByWorker(nomina, worker.id);
    await nominaService.definirMontoNominaDetalle(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto_definido: 90,
      bonificaciones: 0,
      descuentos: 0,
      total_neto: 90,
    });
    await nominaService.aprobarNomina(ownerActor, nomina.id);

    const caja = await createCuenta({ ownerActor, suffix: "nom-18-caja", tipo: "CAJA", saldoInicial: 50, abrirTurno: true });
    const banco = await createCuenta({ ownerActor, suffix: "nom-18-banco", tipo: "BANCO", saldoInicial: 80 });

    await nominaService.registrarPagoNomina(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto: 30,
      metodo_pago: "EFECTIVO",
      cuenta_id: caja.id,
      fecha: week.fecha_fin,
      observaciones: "Pago en caja",
    });
    const cierre = await nominaService.registrarPagoNomina(ownerActor, {
      nomina_detalle_id: detalle.id,
      monto: 60,
      metodo_pago: "TRANSFERENCIA",
      cuenta_id: banco.id,
      fecha: addDays(week.fecha_fin, 1),
      observaciones: "Pago final banco",
    });

    const cuentaCaja = await tesoreriaService.obtenerCuentaTesoreria(caja.id);
    const cuentaBanco = await tesoreriaService.obtenerCuentaTesoreria(banco.id);
    const movimientos = await tesoreriaService.listarMovimientosTesoreria({ origen_tipo: "NOMINA" });

    expect(cierre.nomina.estado).toBe("PAGADA");
    expect(cuentaCaja.saldo_actual).toBe("20.00");
    expect(cuentaBanco.saldo_actual).toBe("20.00");
    expect(movimientos.filter((mov) => Number(mov.origen_id) === Number(detalle.id))).toHaveLength(2);
  });

  test("19. criterio de actividad válida está centralizado en helper semántico", async () => {
    expect(nominaHelpers.CRITERIO_ACTIVIDAD_VALIDA_NOMINA).toMatchObject({
      estado_tarea: "Verificada",
      estado_evento: "Verificada",
      rol_asignacion: "Ejecutor",
    });
    expect(typeof nominaHelpers.esActividadValidaParaNomina).toBe("function");
    expect(typeof nominaHelpers.buildActividadValidaNominaQuery).toBe("function");
  });

  test("20. módulo legacy de pagos queda explícitamente deprecated y delegado a Nómina", async () => {
    expect(legacyPagosService.__deprecated__).toBe(true);
    expect(legacyPagosService.generarNominaSemanal).toBe(nominaService.generarNominaSemanal);
  });
});
