jest.mock("../../db", () => ({
  sequelize: {
    transaction: jest.fn(async (fn) => fn({ LOCK: { UPDATE: "UPDATE" } })),
  },
  models: {
    Unidad: {
      findByPk: jest.fn(),
      findOne: jest.fn(),
    },
    InventarioItem: {
      create: jest.fn(),
      findByPk: jest.fn(),
      findAll: jest.fn(),
      findAndCountAll: jest.fn(),
    },
    InventarioMovimiento: {
      create: jest.fn(),
      findOne: jest.fn(),
      findAndCountAll: jest.fn(),
    },
    ReservaInventario: {
      findOne: jest.fn(),
      findByPk: jest.fn(),
      findAll: jest.fn(),
      create: jest.fn(),
    },
    ConsumoInventario: {
      findOne: jest.fn(),
      create: jest.fn(),
    },
    TareaItem: {
      findAll: jest.fn(),
    },
    HerramientaPrestamo: {
      findOne: jest.fn(),
      create: jest.fn(),
    },
    Usuario: {
      findByPk: jest.fn(),
    },
  },
}));

jest.mock("../../modules/notificaciones/notificaciones.service", () => ({
  crearParaRoles: jest.fn(),
  crear: jest.fn(),
}));

jest.mock("../../utils/units", () => ({
  getFactorConversion: jest.fn(() => 1),
}));

const { sequelize, models } = require("../../db");
const service = require("../../modules/inventario/inventario.service");

function buildItem(overrides = {}) {
  return {
    id: 1,
    nombre: "Urea",
    categoria: "Insumo",
    unidad_id: 10,
    stock_fisico: "10.000",
    stock_actual: "10.000",
    stock_reservado: "0.000",
    stock_minimo: "1.000",
    activo: true,
    meta: {},
    Unidad: { id: 10, codigo: "kg", nombre: "Kilogramo" },
    save: jest.fn(async function save() { return this; }),
    update: jest.fn(async function update(patch) { Object.assign(this, patch); return this; }),
    ...overrides,
  };
}

function buildReserva(overrides = {}) {
  return {
    id: 91,
    tarea_id: 500,
    tarea_item_id: 700,
    item_id: 1,
    cantidad_solicitada: "5.000",
    cantidad_reservada: "5.000",
    cantidad_consumida: "0.000",
    cantidad_liberada: "0.000",
    estado: "ACTIVA",
    item: null,
    save: jest.fn(async function save() { return this; }),
    ...overrides,
  };
}

function buildConsumo(overrides = {}) {
  return {
    id: 301,
    tarea_id: 500,
    tarea_item_id: 700,
    reserva_id: 91,
    item_id: 1,
    cantidad_registrada: "0.000",
    cantidad_confirmada: "0.000",
    estado: "REGISTRADO",
    save: jest.fn(async function save() { return this; }),
    ...overrides,
  };
}

describe("inventario.service v2", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    models.Unidad.findByPk.mockResolvedValue({ id: 10, codigo: "kg", nombre: "Kilogramo" });
    models.Unidad.findOne.mockResolvedValue({ id: 10, codigo: "kg", nombre: "Kilogramo" });
    models.InventarioMovimiento.create.mockImplementation(async (payload) => ({ id: 800, ...payload }));
    models.InventarioMovimiento.findOne.mockResolvedValue(null);
  });

  test("reserva exitosa total", async () => {
    const item = buildItem();
    models.TareaItem.findAll.mockResolvedValue([{ id: 700, tarea_id: 500, item_id: 1, unidad_id: 10 }]);
    models.InventarioItem.findAll.mockResolvedValue([item]);
    models.ReservaInventario.findOne.mockResolvedValue(null);
    models.ReservaInventario.create.mockImplementation(async (payload) => buildReserva({ id: 91, ...payload }));

    const out = await service.reservarInventarioParaTarea({
      tarea_id: 500,
      actor: { id: 44 },
      items: [{ tarea_item_id: 700, item_id: 1, cantidad: 5, unidad_id: 10 }],
    });

    expect(out.resultado_global).toBe("EXITOSA");
    expect(out.detalle[0]).toMatchObject({
      reserva_id: 91,
      cantidad_solicitada: "5.000",
      cantidad_reservada: "5.000",
      cantidad_faltante: "0.000",
    });
    expect(item.stock_reservado).toBe("5.000");
  });

  test("reserva parcial", async () => {
    const item = buildItem({ stock_fisico: "10.000", stock_actual: "10.000", stock_reservado: "8.000" });
    models.TareaItem.findAll.mockResolvedValue([{ id: 700, tarea_id: 500, item_id: 1, unidad_id: 10 }]);
    models.InventarioItem.findAll.mockResolvedValue([item]);
    models.ReservaInventario.findOne.mockResolvedValue(null);
    models.ReservaInventario.create.mockImplementation(async (payload) => buildReserva({ id: 92, ...payload }));

    const out = await service.reservarInventarioParaTarea({
      tarea_id: 500,
      items: [{ tarea_item_id: 700, item_id: 1, cantidad: 5, unidad_id: 10 }],
    });

    expect(out.resultado_global).toBe("PARCIAL");
    expect(out.detalle[0]).toMatchObject({
      cantidad_reservada: "2.000",
      cantidad_faltante: "3.000",
    });
    expect(item.stock_reservado).toBe("10.000");
  });

  test("reserva bloqueada", async () => {
    const item = buildItem({ stock_fisico: "10.000", stock_actual: "10.000", stock_reservado: "10.000" });
    models.TareaItem.findAll.mockResolvedValue([{ id: 700, tarea_id: 500, item_id: 1, unidad_id: 10 }]);
    models.InventarioItem.findAll.mockResolvedValue([item]);
    models.ReservaInventario.findOne.mockResolvedValue(null);

    const out = await service.reservarInventarioParaTarea({
      tarea_id: 500,
      items: [{ tarea_item_id: 700, item_id: 1, cantidad: 1, unidad_id: 10 }],
    });

    expect(out.resultado_global).toBe("BLOQUEADA");
    expect(out.detalle[0]).toMatchObject({
      reserva_id: null,
      cantidad_reservada: "0.000",
      stock_disponible: "0.000",
    });
    expect(Number(item.stock_reservado)).toBeLessThanOrEqual(Number(item.stock_fisico));
  });

  test("registra consumo observado sin mover stock físico", async () => {
    const item = buildItem({ stock_fisico: "10.000", stock_actual: "10.000", stock_reservado: "5.000" });
    const reserva = buildReserva({ item, cantidad_reservada: "5.000" });
    const consumo = buildConsumo({ cantidad_registrada: "3.000" });
    models.ReservaInventario.findByPk.mockResolvedValue(reserva);
    models.ConsumoInventario.findOne.mockResolvedValue(null);
    models.ConsumoInventario.create.mockResolvedValue(consumo);

    const out = await service.registrarConsumoObservado({
      tarea_id: 500,
      tarea_item_id: 700,
      reserva_id: 91,
      item_id: 1,
      cantidad_observada: 3,
    });

    expect(out).toMatchObject({
      consumo_id: 301,
      cantidad_registrada: "3.000",
      cantidad_confirmada: "0.000",
      stock_fisico: "10.000",
    });
    expect(models.InventarioMovimiento.create).not.toHaveBeenCalled();
  });

  test("confirmación con consumo menor al reservado libera sobrante", async () => {
    const item = buildItem({ stock_fisico: "10.000", stock_actual: "10.000", stock_reservado: "5.000" });
    const reserva = buildReserva({ item, cantidad_reservada: "5.000" });
    const consumo = buildConsumo({ cantidad_registrada: "3.000" });
    models.ReservaInventario.findByPk.mockResolvedValue(reserva);
    models.ConsumoInventario.findOne.mockResolvedValue(consumo);

    const out = await service.confirmarConsumoTarea({
      tarea_id: 500,
      reserva_id: 91,
      cantidad_consumida_confirmada: 3,
      actor: { id: 44 },
    });

    expect(out.resultado_global).toBe("CONFIRMADO");
    expect(out.cantidad_confirmada).toBe("3.000");
    expect(out.cantidad_liberada).toBe("2.000");
    expect(item.stock_fisico).toBe("7.000");
    expect(item.stock_reservado).toBe("0.000");
    expect(models.InventarioMovimiento.create).toHaveBeenCalledTimes(1);
    expect(reserva.estado).toBe("CONSUMIDA");
  });

  test("confirmación con consumo igual al reservado", async () => {
    const item = buildItem({ stock_fisico: "10.000", stock_actual: "10.000", stock_reservado: "5.000" });
    const reserva = buildReserva({ item, cantidad_reservada: "5.000" });
    const consumo = buildConsumo({ cantidad_registrada: "5.000" });
    models.ReservaInventario.findByPk.mockResolvedValue(reserva);
    models.ConsumoInventario.findOne.mockResolvedValue(consumo);

    const out = await service.confirmarConsumoTarea({
      tarea_id: 500,
      reserva_id: 91,
      cantidad_consumida_confirmada: 5,
      actor: { id: 44 },
    });

    expect(out.resultado_global).toBe("CONFIRMADO");
    expect(out.cantidad_liberada).toBe("0.000");
    expect(item.stock_fisico).toBe("5.000");
    expect(item.stock_reservado).toBe("0.000");
  });

  test("confirmación con consumo mayor al reservado devuelve MANUAL_REQUIRED", async () => {
    const item = buildItem({ stock_fisico: "10.000", stock_actual: "10.000", stock_reservado: "5.000" });
    const reserva = buildReserva({ item, cantidad_reservada: "5.000" });
    const consumo = buildConsumo({ cantidad_registrada: "6.000" });
    models.ReservaInventario.findByPk.mockResolvedValue(reserva);
    models.ConsumoInventario.findOne.mockResolvedValue(consumo);

    const out = await service.confirmarConsumoTarea({
      tarea_id: 500,
      reserva_id: 91,
      cantidad_consumida_confirmada: 6,
      actor: { id: 44 },
    });

    expect(out.resultado_global).toBe("MANUAL_REQUIRED");
    expect(out.incidencias[0].tipo).toBe("CONSUMO_SUPERA_RESERVA");
    expect(item.stock_fisico).toBe("10.000");
    expect(item.stock_reservado).toBe("5.000");
    expect(models.InventarioMovimiento.create).not.toHaveBeenCalled();
  });

  test("cancelación de reservas activas libera stock reservado", async () => {
    const item = buildItem({ stock_fisico: "10.000", stock_actual: "10.000", stock_reservado: "5.000" });
    const reserva = buildReserva({ item, cantidad_reservada: "5.000", estado: "ACTIVA" });
    models.ReservaInventario.findAll.mockResolvedValue([reserva]);

    const out = await service.cancelarReservasDeTarea({ tarea_id: 500 });

    expect(out.reservas_canceladas).toBe(1);
    expect(out.detalle[0]).toMatchObject({ cantidad_liberada: "5.000" });
    expect(item.stock_reservado).toBe("0.000");
    expect(reserva.estado).toBe("CANCELADA");
  });

  test("no permite doble confirmación con cantidad distinta", async () => {
    const item = buildItem({ stock_fisico: "7.000", stock_actual: "7.000", stock_reservado: "0.000" });
    const reserva = buildReserva({ item, cantidad_reservada: "5.000", cantidad_consumida: "5.000", estado: "CONSUMIDA" });
    const consumo = buildConsumo({ cantidad_registrada: "5.000", cantidad_confirmada: "5.000", estado: "CONFIRMADO" });
    models.ReservaInventario.findByPk.mockResolvedValue(reserva);
    models.ConsumoInventario.findOne.mockResolvedValue(consumo);

    const out = await service.confirmarConsumoTarea({
      tarea_id: 500,
      reserva_id: 91,
      cantidad_consumida_confirmada: 4,
      actor: { id: 44 },
    });

    expect(out.resultado_global).toBe("ERROR");
    expect(out.incidencias[0].tipo).toBe("DOUBLE_CONFIRMATION");
    expect(models.InventarioMovimiento.create).not.toHaveBeenCalled();
  });

  test("confirmación idempotente no duplica movimiento", async () => {
    const item = buildItem({ stock_fisico: "7.000", stock_actual: "7.000", stock_reservado: "0.000" });
    const reserva = buildReserva({ item, cantidad_reservada: "5.000", cantidad_consumida: "5.000", estado: "CONSUMIDA" });
    const consumo = buildConsumo({ cantidad_registrada: "5.000", cantidad_confirmada: "5.000", estado: "CONFIRMADO" });
    models.ReservaInventario.findByPk.mockResolvedValue(reserva);
    models.ConsumoInventario.findOne.mockResolvedValue(consumo);
    models.InventarioMovimiento.findOne.mockResolvedValue({ id: 888 });

    const out = await service.confirmarConsumoTarea({
      tarea_id: 500,
      reserva_id: 91,
      cantidad_consumida_confirmada: 5,
      actor: { id: 44 },
    });

    expect(out.resultado_global).toBe("CONFIRMADO");
    expect(out.movimiento_id).toBe(888);
    expect(models.InventarioMovimiento.create).not.toHaveBeenCalled();
  });

  test("compatibilidad con ingresos por compra vía _moverStock", async () => {
    const item = buildItem({ stock_fisico: "0.000", stock_actual: "0.000", stock_reservado: "0.000" });

    const out = await service._moverStock({
      t: { LOCK: { UPDATE: "UPDATE" } },
      item,
      tipo: "ENTRADA_COMPRA",
      cantidad: 4,
      unidad_id: 10,
      motivo: "Compra FAC-001",
      referencia: { referencia_tipo: "COMPRA", referencia_id: 77, usuario_id: 44 },
    });

    expect(out.stock_fisico).toBe("4.000");
    expect(out.stock_actual).toBe("4.000");
    expect(models.InventarioMovimiento.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tipo: "ENTRADA_COMPRA",
        tipo_movimiento: "INGRESO",
        origen_tipo: "COMPRA",
        origen_id: 77,
      }),
      expect.any(Object)
    );
  });
});
