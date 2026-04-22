jest.mock("../../db", () => ({
  sequelize: {
    transaction: jest.fn(async (fn) => fn({ LOCK: { UPDATE: "UPDATE" } })),
  },
  models: {
    Tarea: { findByPk: jest.fn() },
    TareaItem: { findOne: jest.fn(), findAll: jest.fn() },
    TareaEstado: { create: jest.fn() },
    TareaAsignacion: { findAll: jest.fn() },
    ReservaInventario: { findAll: jest.fn() },
    Usuario: { findByPk: jest.fn(), findAll: jest.fn() },
    TipoActividad: { findByPk: jest.fn() },
    Lote: { findByPk: jest.fn() },
    Cosecha: { findByPk: jest.fn() },
    Role: {},
  },
}));

jest.mock("../../modules/inventario/inventario.service", () => ({
  registrarConsumoObservado: jest.fn(),
  confirmarConsumoTarea: jest.fn(),
  cancelarReservasDeTarea: jest.fn(),
}));

jest.mock("../../modules/produccion/produccion.service", () => ({
  listarProduccionPorTarea: jest.fn(async (tareaId) => ({ tarea_id: tareaId, producciones: [] })),
  crearProduccionDesdeTarea: jest.fn(async (tareaId) => ({ tarea_id: tareaId, producciones: [], creada: false })),
}));

jest.mock("../../modules/notificaciones/notificaciones.service", () => ({
  crearYEmitir: jest.fn(),
}));

jest.mock("../../modules/tareas/tareas.access", () => ({
  assertTaskResourceAccess: jest.fn(async () => {}),
}));

jest.mock("../../utils/fechas", () => ({
  formatoFechaHoraCorta: jest.fn(() => "2026-04-03 10:00"),
}));

jest.mock("../../utils/units", () => ({
  convertir: jest.fn((value) => value),
}));

const { models } = require("../../db");
const inventarioService = require("../../modules/inventario/inventario.service");
const tareasService = require("../../modules/tareas/tareas.service");

function buildTask(overrides = {}) {
  const task = {
    id: 500,
    titulo: "Aplicación nutricional",
    estado: "En progreso",
    creador_id: 20,
    lote_id: 30,
    cosecha_id: 40,
    fecha_inicio_real: new Date("2026-04-03T10:00:00Z"),
    fecha_fin_real: null,
    duracion_real_min: null,
    detalles: {},
    TipoActividad: { codigo: "nutricion", nombre: "Nutrición" },
    Lote: { id: 30, nombre: "Lote Norte" },
    save: jest.fn(async function save() { return this; }),
    TareaAsignacions: [],
    TareaItems: [],
    TareaEstados: [],
    Novedads: [],
    ...overrides,
  };
  task.toJSON = () => ({
    ...task,
    TipoActividad: task.TipoActividad,
    Lote: task.Lote,
    Cosecha: task.Cosecha || null,
    PeriodoCosecha: task.PeriodoCosecha || null,
    Creador: task.Creador || null,
    TareaAsignacions: task.TareaAsignacions || [],
    TareaItems: task.TareaItems || [],
    TareaEstados: task.TareaEstados || [],
    Novedads: task.Novedads || [],
  });
  return task;
}

function buildTaskItem(overrides = {}) {
  return {
    id: 700,
    tarea_id: 500,
    item_id: 1,
    categoria: "Insumo",
    unidad_id: 10,
    cantidad_planificada: "5.000",
    cantidad_real: "0.000",
    InventarioItem: { id: 1, nombre: "Urea", categoria: "Insumo" },
    save: jest.fn(async function save() { return this; }),
    ...overrides,
  };
}

describe("tareas.service integración inventario v2", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    models.Usuario.findByPk.mockResolvedValue({ id: 9, nombres: "Alex", apellidos: "Camacho" });
    models.Usuario.findAll.mockResolvedValue([]);
    models.TareaAsignacion.findAll.mockResolvedValue([]);
    models.TipoActividad.findByPk.mockResolvedValue({ id: 1, codigo: "nutricion", nombre: "Nutrición" });
    models.Lote.findByPk.mockResolvedValue({ id: 30, nombre: "Lote Norte" });
    models.Cosecha.findByPk.mockResolvedValue({ id: 40, nombre: "Cosecha Norte" });
  });

  test("completarTarea registra consumo observado cuando existe reserva", async () => {
    const tarea = buildTask();
    const tareaItem = buildTaskItem({ cantidad_real: "3.000" });
    models.Tarea.findByPk.mockResolvedValue(tarea);
    models.ReservaInventario.findAll.mockResolvedValue([{ id: 91, tarea_item_id: 700, item_id: 1 }]);
    models.TareaItem.findOne.mockResolvedValue(tareaItem);

    await tareasService.completarTarea(
      { sub: 9, role: "Trabajador" },
      500,
      {
        comentario: "Completada",
        items: [{ id: 700, cantidad_real: 3 }],
      }
    );

    expect(inventarioService.registrarConsumoObservado).toHaveBeenCalledWith(
      expect.objectContaining({
        tarea_id: 500,
        tarea_item_id: 700,
        reserva_id: 91,
        item_id: 1,
        cantidad_observada: 3,
      }),
      expect.objectContaining({ transaction: expect.any(Object) })
    );
  });

  test("verificarTarea confirma inventario vía Inventario V2", async () => {
    const tarea = buildTask({ estado: "Completada" });
    const tareaItem = buildTaskItem({ cantidad_real: "4.000" });
    models.Tarea.findByPk.mockResolvedValue(tarea);
    models.ReservaInventario.findAll.mockResolvedValue([{ id: 91, tarea_item_id: 700, item_id: 1 }]);
    models.TareaItem.findAll.mockResolvedValue([tareaItem]);
    inventarioService.confirmarConsumoTarea.mockResolvedValue({ resultado_global: "CONFIRMADO" });

    await tareasService.verificarTarea(
      { sub: 9, role: "Tecnico" },
      500,
      { comentario: "Verificada" }
    );

    expect(inventarioService.confirmarConsumoTarea).toHaveBeenCalledWith(
      expect.objectContaining({
        tarea_id: 500,
        items: [{ reserva_id: 91, cantidad_consumida_confirmada: 4 }],
      }),
      expect.objectContaining({ transaction: expect.any(Object) })
    );
  });

  test("cancelarTarea libera reservas en Inventario V2", async () => {
    const tarea = buildTask({ estado: "Pendiente" });
    models.Tarea.findByPk.mockResolvedValue(tarea);

    await tareasService.cancelarTarea(
      { sub: 9, role: "Tecnico" },
      500,
      { motivo: "Lluvia" }
    );

    expect(inventarioService.cancelarReservasDeTarea).toHaveBeenCalledWith(
      expect.objectContaining({ tarea_id: 500, actor: expect.objectContaining({ sub: 9 }) }),
      expect.objectContaining({ transaction: expect.any(Object) })
    );
  });
});
