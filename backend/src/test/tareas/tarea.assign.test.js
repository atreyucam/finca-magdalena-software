// src/test/tareas/tarea.assign.test.js
const request = require("supertest");
const jwt = require("jsonwebtoken");
const {app} = require("../../app");
const db = require("../../db");
const { config } = require("../../config/env");
const tareasRouter = require("../../modules/tareas/tareas.routes");

app.use("/api/tareas", tareasRouter);

const {
  Usuario,
  Role,
  TipoActividad,
  Finca,
  Cosecha,
  PeriodoCosecha,
  Lote,
  Tarea,
  TareaAsignacion,
} = db;

let tokenTecnico;
let finca;
let lote;
let cosecha;
let periodoReposo;
let tipoPoda;
let tecnico1;
let trabajadorActivo;
let trabajadorInactivo;



beforeAll(async () => {
  await db.sequelize.sync({ force: true });
    const rolTecnico = await Role.create({ nombre: "Tecnico" });
  const rolTrabajador = await Role.create({ nombre: "Trabajador" });

  // Datos base
  finca = await Finca.create({
    nombre: "Finca Test",
    hectareas_totales: "5.00",
    ubicacion: "Zona Test",
    estado: "Activo",
  });

  lote = await Lote.create({
    nombre: "Lote 1",
    finca_id: finca.id,
    superficie_ha: 1,
    numero_plantas: 100,
    estado: "Activo",
  });

  cosecha = await Cosecha.create({
    finca_id: finca.id,
    numero: 1,
    codigo: "COSECHA-TEST-ASSIGN-001",
    anio_agricola: "2024-2025",
    nombre: "Cosecha 1",
    fecha_inicio: "2024-08-01",
    fecha_fin: "2025-02-15",
    estado: "Activa",
  });

  periodoReposo = await PeriodoCosecha.create({
    cosecha_id: cosecha.id,
    nombre: "desarrollo",
  });

  tipoPoda = await TipoActividad.create({ codigo: "poda", nombre: "Poda" });



  // Usuarios
  tecnico1 = await Usuario.create({
    cedula: "1111111111",
    nombres: "Técnico",
    apellidos: "Principal",
    email: "tecnico@test.com",
    telefono: "0000000000",
    direccion: "Palora",
    role_id: rolTecnico.id,
    password_hash: "$2a$10$abcdefghijklmnopqrstuv",
    estado: "Activo",
  });

  trabajadorActivo = await Usuario.create({
    cedula: "2222222222",
    nombres: "Trabajador",
    apellidos: "Activo",
    email: "trabajador.activo@test.com",
    telefono: "0000000001",
    direccion: "Palora",
    role_id: rolTrabajador.id,
    password_hash: "$2a$10$abcdefghijklmnopqrstuv",
    estado: "Activo",
  });

  trabajadorInactivo = await Usuario.create({
    cedula: "3333333333",
    nombres: "Trabajador",
    apellidos: "Inactivo",
    email: "trabajador.inactivo@test.com",
    telefono: "0000000002",
    direccion: "Palora",
    role_id: rolTrabajador.id,
    password_hash: "$2a$10$abcdefghijklmnopqrstuv",
    estado: "Inactivo",
  });

  tokenTecnico = jwt.sign(
    { sub: tecnico1.id, role: "Tecnico" },
    config.jwt.secret,
    { expiresIn: "1h" }
  );
});

afterAll(async () => {
  await db.sequelize.close();
});

describe("POST /api/tareas - pruebas de asignación inicial", () => {
  const endpoint = "/api/tareas";

  async function crearYObtenerDetalle(payload) {
    const res = await request(app)
      .post(endpoint)
      .set("Authorization", `Bearer ${tokenTecnico}`)
      .send(payload);

    expect(res.statusCode).toBe(201);
    expect(res.body).toHaveProperty("tareaId");

    const detalle = await request(app)
      .get(`${endpoint}/${res.body.tareaId}`)
      .set("Authorization", `Bearer ${tokenTecnico}`);

    expect(detalle.statusCode).toBe(200);
    return { res, detalle };
  }

  test("Asigna usuarios correctamente al crear una tarea", async () => {
    const { res, detalle } = await crearYObtenerDetalle({
        titulo: "Poda con asignaciones",
        tipo_codigo: "poda",
        lote_id: lote.id,
        cosecha_id: cosecha.id,
        periodo_id: periodoReposo.id,
        fecha_programada: "2025-11-14T21:00:00.000Z",
        detalle: {
          tipo: "Formacion",
          numero_plantas_intervenir: 80,
          herramientas_desinfectadas: true,
        },
        asignados: [trabajadorActivo.id],
      });

    expect(res.body.tipo_codigo).toBe("poda");
    expect(detalle.body.estado).toBe("Asignada");
    expect(detalle.body.asignaciones).toHaveLength(1);
    expect(Number(detalle.body.asignaciones[0].usuario.id)).toBe(Number(trabajadorActivo.id));

    const asignacionesDb = await TareaAsignacion.findAll({
      where: { tarea_id: res.body.tareaId },
    });
    expect(asignacionesDb).toHaveLength(1);
  });

  test("Ignora usuarios inactivos al crear la tarea", async () => {
    const { res, detalle } = await crearYObtenerDetalle({
        titulo: "Poda con usuario inactivo",
        tipo_codigo: "poda",
        lote_id: lote.id,
        cosecha_id: cosecha.id,
        periodo_id: periodoReposo.id,
        fecha_programada: "2025-11-14T21:00:00.000Z",
        detalle: {
          tipo: "Formacion",
          numero_plantas_intervenir: 80,
          herramientas_desinfectadas: true,
        },
        asignados: [trabajadorInactivo.id],
      });

    expect(detalle.body.estado).toBe("Asignada");
    expect(detalle.body.asignaciones).toHaveLength(0);

    const asignacionesDb = await TareaAsignacion.findAll({
      where: { tarea_id: res.body.tareaId },
    });
    expect(asignacionesDb).toHaveLength(0);
  });

  test("Ignora usuarios inexistentes al crear la tarea", async () => {
    const idInexistente = 99999;
    const { res, detalle } = await crearYObtenerDetalle({
        titulo: "Poda con usuario inexistente",
        tipo_codigo: "poda",
        lote_id: lote.id,
        cosecha_id: cosecha.id,
        periodo_id: periodoReposo.id,
        fecha_programada: "2025-11-14T21:00:00.000Z",
        detalle: {
          tipo: "Formacion",
          numero_plantas_intervenir: 80,
          herramientas_desinfectadas: true,
        },
        asignados: [idInexistente],
      });

    expect(detalle.body.estado).toBe("Asignada");
    expect(detalle.body.asignaciones).toHaveLength(0);

    const asignacionesDb = await TareaAsignacion.findAll({
      where: { tarea_id: res.body.tareaId },
    });
    expect(asignacionesDb).toHaveLength(0);
  });
});
