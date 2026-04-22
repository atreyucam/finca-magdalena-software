const VentaModel = require("../../db/models/venta");
const EntregaVentaModel = require("../../db/models/entregaVenta");
const EntregaDetalleModel = require("../../db/models/entregaDetalle");
const LiquidacionClienteModel = require("../../db/models/liquidacionCliente");
const LiquidacionDetalleModel = require("../../db/models/liquidacionDetalle");
const DevolucionVentaModel = require("../../db/models/devolucionVenta");
const DevolucionDetalleModel = require("../../db/models/devolucionDetalle");
const FacturaVentaModel = require("../../db/models/facturaVenta");

describe("ventas v3 schema", () => {
  test("modelo Venta soporta estados V3 y fecha_facturacion", () => {
    const fakeSequelize = {
      define: jest.fn((_name, attrs, options) => ({ rawAttributes: attrs, options })),
    };

    const model = VentaModel(fakeSequelize);

    expect(model.rawAttributes.estado.defaultValue).toBe("BORRADOR");
    expect(model.rawAttributes.fecha_facturacion).toBeDefined();
    expect(model.rawAttributes.fecha_entrega.allowNull).toBe(true);
  });

  test("modelo EntregaDetalle exige trazabilidad fina por produccion_detalle_origen_id", () => {
    const fakeSequelize = {
      define: jest.fn((_name, attrs, options) => ({ rawAttributes: attrs, options })),
    };

    const model = EntregaDetalleModel(fakeSequelize);

    expect(model.rawAttributes.produccion_detalle_origen_id.allowNull).toBe(false);
    expect(model.rawAttributes.cantidad_gavetas.allowNull).toBe(false);
    expect(model.options.indexes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ unique: true, fields: ["entrega_id", "produccion_detalle_origen_id"] }),
      ])
    );
  });

  test("modelos de liquidacion definen cabecera y detalle por clasificacion", () => {
    const fakeSequelize = {
      define: jest.fn((_name, attrs, options) => ({ rawAttributes: attrs, options })),
    };

    const liquidacion = LiquidacionClienteModel(fakeSequelize);
    const detalle = LiquidacionDetalleModel(fakeSequelize);

    expect(liquidacion.rawAttributes.numero_recibo.allowNull).toBe(false);
    expect(liquidacion.rawAttributes.consistencia_alerta.allowNull).toBe(false);
    expect(liquidacion.rawAttributes.consistencia_alerta_payload).toBeDefined();
    expect(liquidacion.rawAttributes.tipo.type.values).toEqual(
      expect.arrayContaining(["EXPORTACION", "NACIONAL"])
    );
    expect(detalle.rawAttributes.kilos.allowNull).toBe(false);
    expect(detalle.rawAttributes.precio_unitario.allowNull).toBe(false);
    expect(detalle.options.indexes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ unique: true, fields: ["liquidacion_id", "clasificacion"] }),
      ])
    );
  });

  test("modelos de devolucion y factura cumplen el contrato V3", () => {
    const fakeSequelize = {
      define: jest.fn((_name, attrs, options) => ({ rawAttributes: attrs, options })),
    };

    const devolucionVenta = DevolucionVentaModel(fakeSequelize);
    const devolucionDetalle = DevolucionDetalleModel(fakeSequelize);
    const factura = FacturaVentaModel(fakeSequelize);
    const entrega = EntregaVentaModel(fakeSequelize);

    expect(entrega.options.indexes).toEqual(
      expect.arrayContaining([expect.objectContaining({ unique: true, fields: ["venta_id"] })])
    );
    expect(devolucionVenta.rawAttributes.venta_id.allowNull).toBe(false);
    expect(devolucionDetalle.rawAttributes.entrega_detalle_id.allowNull).toBe(false);
    expect(devolucionDetalle.rawAttributes.clasificacion_origen.type.values).toEqual(
      expect.arrayContaining(["EXPORTACION", "NACIONAL"])
    );
    expect(devolucionDetalle.rawAttributes.clasificacion_destino.type.values).toEqual(
      expect.arrayContaining(["NACIONAL", "RECHAZO"])
    );
    expect(factura.rawAttributes.forma_pago.type.values).toEqual(
      expect.arrayContaining(["EFECTIVO", "TRANSFERENCIA", "CREDITO"])
    );
    expect(factura.rawAttributes.total_snapshot.allowNull).toBe(false);
    expect(factura.rawAttributes.detalle_snapshot_json.allowNull).toBe(false);
    expect(factura.options.indexes).toEqual(
      expect.arrayContaining([expect.objectContaining({ unique: true, fields: ["venta_id"] })])
    );
  });
});
