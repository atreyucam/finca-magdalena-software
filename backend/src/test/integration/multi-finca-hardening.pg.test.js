const db = require("../../db");
const usuariosService = require("../../modules/usuarios/usuarios.service");
const fincasService = require("../../modules/fincas/fincas.service");
const lotesService = require("../../modules/lotes/lotes.services");
const tareasService = require("../../modules/tareas/tareas.service");
const comprasService = require("../../modules/compras/compras.service");
const ventasService = require("../../modules/ventas/ventas.service");
const { usuarioTieneAccesoAFinca } = require("../../modules/fincas/fincaScope.service");

const shouldRun = process.env.RUN_PG_INTEGRATION === "1";
const describePg = shouldRun ? describe : describe.skip;

jest.setTimeout(90000);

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
  return { owner, actor: { sub: owner.id, role: owner.Role.nombre } };
}

async function createFinca(ownerActor, suffix) {
  return fincasService.crearFinca(ownerActor, {
    nombre: `Finca Hardening ${suffix}`,
    hectareas_totales: "10.00",
    ubicacion: "Zona PG Hardening",
    estado: "Activo",
  });
}

async function createCosechaContext(fincaId, suffix) {
  const cosecha = await db.models.Cosecha.create({
    finca_id: fincaId,
    nombre: `Cosecha Hardening ${suffix}`,
    numero: Number(String(Date.now()).slice(-6)),
    codigo: `COS-HARD-${suffix}`.slice(0, 40),
    anio_agricola: "2026",
    fecha_inicio: "2026-01-01",
    estado: "Activa",
  });

  const periodo = await db.models.PeriodoCosecha.create({
    cosecha_id: cosecha.id,
    nombre: "desarrollo",
  });

  return { cosecha, periodo };
}

describePg("hardening multi-finca postgres integration", () => {
  let owner;
  let ownerActor;
  let fincaA;
  let fincaB;

  beforeAll(async () => {
    await resetAndSeed();
    ({ owner, actor: ownerActor } = await buildOwnerActor());
    fincaA = await createFinca(ownerActor, "A");
    fincaB = await createFinca(ownerActor, "B");
  });

  afterAll(async () => {
    await db.sequelize.close();
  });

  test("usuario_finca asigna acceso, bloquea duplicados e informa acceso permitido/denegado", async () => {
    const suffix = `${Date.now()}-usr`;
    const usuario = await usuariosService.crearUsuario(ownerActor, {
      cedula: `22${String(Date.now()).slice(-8)}`,
      nombres: "Operario",
      apellidos: "Multi Finca",
      email: `operario.${suffix}@pg.test`,
      password: "123456",
      role: "Trabajador",
      tipo: "Fijo",
      finca_ids: [fincaA.id],
    });

    expect(usuario.finca_ids).toEqual([Number(fincaA.id)]);
    await expect(
      db.models.UsuarioFinca.create({
        usuario_id: usuario.id,
        finca_id: fincaA.id,
        estado: "ACTIVA",
      })
    ).rejects.toThrow();

    expect(await usuarioTieneAccesoAFinca({ sub: usuario.id, role: "Trabajador" }, fincaA.id)).toBe(true);
    expect(await usuarioTieneAccesoAFinca({ sub: usuario.id, role: "Trabajador" }, fincaB.id)).toBe(false);
  });

  test("hardening de usuario bloquea ediciones semánticamente inválidas", async () => {
    const suffix = `${Date.now()}-edit`;
    const usuario = await usuariosService.crearUsuario(ownerActor, {
      cedula: `23${String(Date.now()).slice(-8)}`,
      nombres: "Tecnico",
      apellidos: "Editable",
      email: `tecnico.${suffix}@pg.test`,
      password: "123456",
      role: "Tecnico",
      tipo: "Fijo",
      finca_ids: [fincaA.id],
    });

    await expect(
      usuariosService.editarUsuario(ownerActor, usuario.id, {
        email: null,
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    await expect(
      usuariosService.editarUsuario(ownerActor, usuario.id, {
        tipo: "Esporadico",
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  test("lote endurecido bloquea duplicado en misma finca y permite mismo nombre en fincas distintas", async () => {
    const suffix = `${Date.now()}-lote`;
    const loteA = await lotesService.crearLote(ownerActor, {
      nombre: `Lote Base ${suffix}`,
      finca_id: fincaA.id,
      superficie_ha: "1.50",
      numero_plantas: 500,
      estado: "Activo",
    });

    await expect(
      lotesService.crearLote(ownerActor, {
        nombre: loteA.nombre,
        finca_id: fincaA.id,
        superficie_ha: "1.20",
        numero_plantas: 300,
        estado: "Activo",
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const loteB = await lotesService.crearLote(ownerActor, {
      nombre: loteA.nombre,
      finca_id: fincaB.id,
      superficie_ha: "1.20",
      numero_plantas: 300,
      estado: "Activo",
    });

    expect(Number(loteB.finca_id)).toBe(Number(fincaB.id));
  });

  test("lote inactivo bloquea uso operativo en tareas", async () => {
    const suffix = `${Date.now()}-task`;
    const lote = await lotesService.crearLote(ownerActor, {
      nombre: `Lote Inactivo ${suffix}`,
      finca_id: fincaA.id,
      superficie_ha: "1.00",
      numero_plantas: 200,
      estado: "Activo",
    });
    await db.models.Lote.update({ estado: "Inactivo" }, { where: { id: lote.id } });
    const { cosecha, periodo } = await createCosechaContext(fincaA.id, suffix);

    await expect(
      tareasService.crearTarea(ownerActor, {
        titulo: `Tarea ${suffix}`,
        fecha_programada: "2026-04-10T08:00:00.000Z",
        lote_id: lote.id,
        cosecha_id: cosecha.id,
        periodo_id: periodo.id,
        tipo_codigo: "nutricion",
        detalle: { metodo_aplicacion: "manual" },
      })
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  test("scope por finca bloquea compra y venta fuera del alcance del actor", async () => {
    const suffix = `${Date.now()}-scope`;
    const ownerScoped = await usuariosService.crearUsuario(ownerActor, {
      cedula: `24${String(Date.now()).slice(-8)}`,
      nombres: "Propietario",
      apellidos: "Scoped",
      email: `owner.scoped.${suffix}@pg.test`,
      password: "123456",
      role: "Propietario",
      tipo: "Fijo",
      finca_ids: [fincaB.id],
    });
    const scopedActor = { sub: ownerScoped.id, role: "Propietario" };

    const proveedor = await db.models.Proveedor.create({
      nombre: `Proveedor Scope ${suffix}`,
      ruc: `1${String(Date.now()).slice(-12)}`.padEnd(13, "1"),
      activo: true,
    });
    const unidad = await db.models.Unidad.findOne({ where: { codigo: "KG" } });
    const item = await db.models.InventarioItem.create({
      nombre: `Item Scope ${suffix}`,
      categoria: "Insumo",
      unidad_id: unidad.id,
      stock_fisico: "0.000",
      stock_actual: "0.000",
      stock_reservado: "0.000",
      stock_minimo: "0.000",
      costo_promedio: "0.0000",
      activo: true,
      meta: {},
    });
    const cuenta = await db.models.CuentaTesoreria.create({
      nombre: `Banco Scope ${suffix}`,
      tipo: "BANCO",
      saldo_actual: "200.00",
      estado: "ACTIVA",
    });
    const cliente = await db.models.Cliente.create({
      nombre: `Cliente Scope ${suffix}`,
      identificacion: `CLI-SCOPE-${suffix}`.slice(0, 30),
      activo: true,
    });

    await expect(
      comprasService.crearCompra(scopedActor, {
        finca_id: fincaA.id,
        proveedor_id: proveedor.id,
        fecha: "2026-04-10",
        forma_pago: "TRANSFERENCIA",
        cuenta_id: cuenta.id,
        detalles: [{ inventario_item_id: item.id, cantidad: 1, costo_unitario: 5 }],
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      ventasService.crearVentaBorrador(scopedActor, {
        cliente_id: cliente.id,
        finca_id: fincaA.id,
        tipo: "EXPORTACION",
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  test("restricción física PostgreSQL de lote por (finca_id, nombre) queda activa", async () => {
    const suffix = `${Date.now()}-uk`;
    const nombre = `Lote UK ${suffix}`;
    await db.models.Lote.create({
      nombre,
      finca_id: fincaA.id,
      superficie_ha: "1.00",
      numero_plantas: 100,
      estado: "Activo",
    });

    await expect(
      db.models.Lote.create({
        nombre,
        finca_id: fincaA.id,
        superficie_ha: "1.20",
        numero_plantas: 120,
        estado: "Activo",
      })
    ).rejects.toThrow();
  });
});
