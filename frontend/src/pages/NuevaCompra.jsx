import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Plus,
  Save,
  Search,
  Trash2,
  Truck,
  XCircle,
} from "lucide-react";
import { crearCompra } from "../api/apiClient";
import useToast from "../hooks/useToast";
import useUnidades from "../hooks/useUnidades";
import Input from "../components/ui/Input";
import Boton from "../components/ui/Boton";
import LinkVolver from "../components/ui/LinkVolver";
import VentanaModal from "../components/ui/VentanaModal";
import PageIntro from "../components/app/PageIntro";
import SelectorProveedorCompraModal from "../components/compras/SelectorProveedorCompraModal";
import SelectorItemCompraModal from "../components/compras/SelectorItemCompraModal";
import { buildCompraDetalleUrl } from "../utils/compras";

function hoyYmd() {
  return new Date().toISOString().slice(0, 10);
}

function rowFactory() {
  return {
    key: `${Date.now()}-${Math.random()}`,
    inventario_item_id: "",
    itemNombre: "",
    categoria: "",
    unidad: "",
    cantidad: "",
    costo_unitario: "",
  };
}

function money(value) {
  const n = Number(value || 0);
  return new Intl.NumberFormat("es-EC", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(n) ? n : 0);
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function normalizarUnidadCodigo(value) {
  return String(value || "").trim().toUpperCase();
}

function esUnidadEntera(value) {
  return normalizarUnidadCodigo(value) === "UND";
}

function tieneMaximoDecimales(value, maxDecimals) {
  if (value === null || value === undefined || value === "") return true;
  const text = String(value).trim().replace(",", ".");
  if (!text) return true;
  const [, decimals = ""] = text.split(".");
  return decimals.length <= maxDecimals;
}

function sanitizarCantidadInput(value, unidad) {
  const text = String(value ?? "");
  if (text === "") return "";
  if (esUnidadEntera(unidad)) {
    return text.replace(/[^\d]/g, "");
  }
  return text;
}

function sanitizarCostoInput(value) {
  const text = String(value ?? "");
  if (text === "") return "";
  const normalized = text.replace(",", ".");
  const match = normalized.match(/^(\d*)(?:\.(\d{0,2})?)?/);
  if (!match) return "";
  const integerPart = match[1] || "";
  const decimalPart = match[2];
  return decimalPart !== undefined ? `${integerPart || "0"}.${decimalPart}` : integerPart;
}

function normalizeSelectedItem(item, unidades = []) {
  if (!item?.id) return null;
  return {
    id: String(item.id),
    nombre: item.nombre || "",
    categoria: item.categoria || "",
    unidad:
      item.unidad ||
      unidades.find((unidad) => String(unidad.id) === String(item.unidad_id))?.codigo ||
      "",
  };
}

export default function NuevaCompra() {
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const { unidades } = useUnidades();

  const base = useMemo(
    () => `/${location.pathname.split("/")[1] || "owner"}`,
    [location.pathname]
  );

  const [form, setForm] = useState({
    numero_factura: "",
    proveedor_id: "",
    fecha_compra: hoyYmd(),
    observacion: "",
  });
  const [proveedorSeleccionado, setProveedorSeleccionado] = useState(null);

  const [detalles, setDetalles] = useState([]);
  const [guardando, setGuardando] = useState(false);

  const [modalProveedorAbierto, setModalProveedorAbierto] = useState(false);
  const [modalItemAbierto, setModalItemAbierto] = useState(false);
  const [filaItemModal, setFilaItemModal] = useState(null);

  const selectedIdsCount = useMemo(() => {
    const map = new Map();
    detalles.forEach((row) => {
      if (!row.inventario_item_id) return;
      const key = String(row.inventario_item_id);
      map.set(key, (map.get(key) || 0) + 1);
    });
    return map;
  }, [detalles]);

  const duplicados = useMemo(() => {
    const out = new Set();
    selectedIdsCount.forEach((count, key) => {
      if (count > 1) out.add(key);
    });
    return out;
  }, [selectedIdsCount]);

  const subtotalGeneral = useMemo(
    () =>
      round2(
        detalles.reduce((acc, row) => {
          const cantidad = Number(row.cantidad || 0);
          const costo = Number(row.costo_unitario || 0);
          if (!Number.isFinite(cantidad) || !Number.isFinite(costo)) return acc;
          return acc + cantidad * costo;
        }, 0)
      ),
    [detalles]
  );

  const totalGeneral = subtotalGeneral;

  const updateForm = (field) => (e) => {
    setForm((prev) => ({ ...prev, [field]: e.target.value }));
  };

  const addRow = () => {
    setDetalles((prev) => [...prev, rowFactory()]);
  };

  const removeRow = (index) => {
    setDetalles((prev) => prev.filter((_, idx) => idx !== index));
  };

  const updateRow = (index, patch) => {
    setDetalles((prev) => prev.map((row, idx) => (idx === index ? { ...row, ...patch } : row)));
  };

  const getRowSubtotal = (row) => {
    const cantidad = Number(row.cantidad || 0);
    const costo = Number(row.costo_unitario || 0);
    if (!Number.isFinite(cantidad) || !Number.isFinite(costo)) return 0;
    return round2(cantidad * costo);
  };

  const onProveedorSeleccionado = (proveedor) => {
    setModalProveedorAbierto(false);
    if (!proveedor?.id) return;
    setProveedorSeleccionado(proveedor);
    setForm((prev) => ({ ...prev, proveedor_id: String(proveedor.id) }));
  };

  const abrirModalItem = (index) => {
    setFilaItemModal(index);
    setModalItemAbierto(true);
  };

  const abrirNuevoItem = () => {
    const nextIndex = detalles.length;
    addRow();
    setFilaItemModal(nextIndex);
    setModalItemAbierto(true);
  };

  const onItemSeleccionado = (item) => {
    const normalized = normalizeSelectedItem(item, unidades);
    if (!normalized || filaItemModal === null) return;

    const repeated = detalles.some(
      (row, idx) =>
        idx !== filaItemModal &&
        String(row.inventario_item_id || "") === String(normalized.id)
    );
    if (repeated) {
      toast.error("No se puede repetir el mismo item dentro de la compra");
      return;
    }

    updateRow(filaItemModal, {
      inventario_item_id: normalized.id,
      itemNombre: normalized.nombre,
      categoria: normalized.categoria,
      unidad: normalized.unidad,
    });
    setModalItemAbierto(false);
    setFilaItemModal(null);
  };

  const cerrarModalItem = () => {
    if (filaItemModal !== null) {
      const row = detalles[filaItemModal];
      if (row && !row.inventario_item_id && !row.itemNombre && !row.cantidad && !row.costo_unitario) {
        removeRow(filaItemModal);
      }
    }
    setModalItemAbierto(false);
    setFilaItemModal(null);
  };

  const validateAndBuildPayload = () => {
    const numeroFactura = String(form.numero_factura || "").trim().toUpperCase();
    if (!numeroFactura) throw new Error("El numero de factura es obligatorio");

    const proveedorId = Number(form.proveedor_id);
    if (!Number.isInteger(proveedorId) || proveedorId <= 0) {
      throw new Error("Selecciona un proveedor");
    }

    if (!Array.isArray(detalles) || detalles.length === 0) {
      throw new Error("La compra debe incluir al menos un item");
    }

    const normalizados = detalles.map((row, idx) => {
      const itemId = Number(row.inventario_item_id);
      if (!Number.isInteger(itemId) || itemId <= 0) {
        throw new Error(`Selecciona un item valido en la fila ${idx + 1}`);
      }

      const cantidad = Number(row.cantidad);
      if (!Number.isFinite(cantidad) || cantidad <= 0) {
        throw new Error(`Cantidad invalida en la fila ${idx + 1}`);
      }
      if (esUnidadEntera(row.unidad) && !Number.isInteger(cantidad)) {
        throw new Error(`La cantidad debe ser entera para unidad UND en la fila ${idx + 1}`);
      }

      const costo = Number(row.costo_unitario);
      if (!Number.isFinite(costo) || costo <= 0) {
        throw new Error(`Costo unitario invalido en la fila ${idx + 1}`);
      }
      if (!tieneMaximoDecimales(row.costo_unitario, 2)) {
        throw new Error(`El precio unitario solo permite 2 decimales en la fila ${idx + 1}`);
      }

      return {
        inventario_item_id: itemId,
        cantidad,
        costo_unitario: costo,
      };
    });

    const uniq = new Set(normalizados.map((detalle) => detalle.inventario_item_id));
    if (uniq.size !== normalizados.length) {
      throw new Error("No se puede repetir un item en varias filas");
    }

    return {
      numero_factura: numeroFactura,
      proveedor_id: proveedorId,
      fecha_compra: form.fecha_compra || hoyYmd(),
      observacion: String(form.observacion || "").trim() || null,
      detalles: normalizados,
      subtotal: subtotalGeneral,
      total: totalGeneral,
    };
  };

  const submit = async (e) => {
    e.preventDefault();
    try {
      const payload = validateAndBuildPayload();
      setGuardando(true);
      const res = await crearCompra(payload);
      const compra = res?.data;
      toast.success("Compra registrada correctamente");
      if (compra?.id) {
        navigate(buildCompraDetalleUrl(base, compra.id));
        return;
      }
      navigate(`${base}/compras`);
    } catch (error) {
      if (error instanceof Error) {
        toast.error(error.message || "No se pudo registrar la compra");
      } else {
        toast.error(error?.response?.data?.message || "No se pudo registrar la compra");
      }
    } finally {
      setGuardando(false);
    }
  };

  return (
    <section className="-mx-4 -mb-4 min-h-screen bg-slate-50 px-4 pb-4 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6 lg:-mx-8 lg:-mb-8 lg:px-8 lg:pb-8">
      <div className="mx-auto max-w-[1400px] rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 lg:p-8">
        <div className="mb-6">
          <LinkVolver to={`${base}/compras`} label="Volver a compras" />
        </div>

        <PageIntro
          title="Nueva compra"
          subtitle="La compra se registrará confirmada e impactará inventario de inmediato."
          className="mb-6"
        />

        <form onSubmit={submit} className="space-y-7">
          <div className="rounded-2xl border border-slate-200 bg-white">
            <div className="rounded-t-2xl border-b border-slate-100 bg-slate-50 px-4 py-4">
              <h2 className="text-lg font-bold text-slate-900">Información de compra</h2>
              <p className="text-sm text-slate-500">
                Selecciona el proveedor y completa los datos base de la factura.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-2">
              <div className="lg:col-span-2">
                <label className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-700">
                  Proveedor <span className="text-rose-500">*</span>
                </label>
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                  <div className="flex min-h-[46px] flex-1 items-center gap-3 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900">
                    <Truck className="h-4 w-4 shrink-0 text-slate-400" />
                    <span className="min-w-0 truncate">
                      {proveedorSeleccionado?.nombre ||
                        "Aún no has seleccionado un proveedor para esta compra."}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 lg:shrink-0">
                    <Boton
                      type="button"
                      variante="fantasma"
                      onClick={() => setModalProveedorAbierto(true)}
                    >
                      <Search className="mr-2 h-4 w-4" />
                      Buscar proveedor
                    </Boton>
                    <Boton
                      type="button"
                      variante="outlinePeligro"
                      disabled={!proveedorSeleccionado}
                      onClick={() => {
                        setProveedorSeleccionado(null);
                        setForm((prev) => ({ ...prev, proveedor_id: "" }));
                      }}
                    >
                      <XCircle className="mr-2 h-4 w-4" />
                      Quitar proveedor
                    </Boton>
                  </div>
                </div>
              </div>

              <Input
                label="Número de factura *"
                value={form.numero_factura}
                onChange={updateForm("numero_factura")}
                placeholder="Ej: FAC-00124"
                required
              />

              <Input
                label="Fecha de compra *"
                type="date"
                value={form.fecha_compra}
                onChange={updateForm("fecha_compra")}
                required
              />

              <div className="lg:col-span-2">
                <Input
                  label="Observación"
                  value={form.observacion}
                  onChange={updateForm("observacion")}
                  placeholder="Opcional"
                />
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white">
            <div className="flex flex-col gap-3 rounded-t-2xl border-b border-slate-100 bg-slate-50 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Detalle de compra</h2>
                <p className="text-sm text-slate-500">
                  Agrega los items de inventario que entrarán con esta factura.
                </p>
              </div>
              <Boton type="button" variante="primario" onClick={abrirNuevoItem} icono={Plus}>
                Agregar item
              </Boton>
            </div>

            <div className="overflow-x-auto p-4">
              <table className="w-full min-w-[980px] text-sm text-slate-700">
                <thead>
                  <tr className="border-b border-slate-100 text-xs uppercase tracking-wider text-slate-500">
                    <th className="py-2 pr-2 text-left">Item</th>
                    <th className="px-2 py-2 text-left">Categoría</th>
                    <th className="px-2 py-2 text-left">Unidad</th>
                    <th className="px-2 py-2 text-right">Cantidad</th>
                    <th className="px-2 py-2 text-right">Precio unitario</th>
                    <th className="px-2 py-2 text-right">Subtotal</th>
                    <th className="py-2 pl-2 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {detalles.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-14 text-center text-slate-500">
                        Aún no has agregado items a esta compra.
                      </td>
                    </tr>
                  ) : (
                    detalles.map((row, idx) => {
                    const repeated =
                      row.inventario_item_id &&
                      duplicados.has(String(row.inventario_item_id));

                    return (
                      <tr key={row.key} className="border-b border-slate-100 last:border-b-0">
                        <td className="py-3 pr-2 align-middle">
                          <button
                            type="button"
                            onClick={() => abrirModalItem(idx)}
                            className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors ${
                              repeated
                                ? "border-rose-300 bg-rose-50 hover:bg-rose-100/60"
                                : "border-slate-200 bg-white hover:bg-slate-50"
                            }`}
                          >
                            <span className="min-w-0 truncate font-medium text-slate-900">
                              {row.itemNombre || "Seleccionar item"}
                            </span>
                            <Search className="ml-3 h-4 w-4 shrink-0 text-slate-400" />
                          </button>
                          {repeated ? (
                            <p className="mt-1 text-xs font-medium text-rose-600">
                              Item repetido.
                            </p>
                          ) : null}
                        </td>

                        <td className="px-2 py-3 align-middle">{row.categoria || "—"}</td>
                        <td className="px-2 py-3 align-middle">{row.unidad || "—"}</td>

                        <td className="px-2 py-3 align-middle">
                          <input
                            type="number"
                            min="0"
                            step={esUnidadEntera(row.unidad) ? "1" : "0.001"}
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-right text-sm outline-none focus:ring-2 focus:ring-emerald-200"
                            value={row.cantidad}
                            onChange={(e) =>
                              updateRow(idx, {
                                cantidad: sanitizarCantidadInput(e.target.value, row.unidad),
                              })
                            }
                          />
                        </td>

                        <td className="px-2 py-3 align-middle">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-right text-sm outline-none focus:ring-2 focus:ring-emerald-200"
                            value={row.costo_unitario}
                            onChange={(e) =>
                              updateRow(idx, {
                                costo_unitario: sanitizarCostoInput(e.target.value),
                              })
                            }
                          />
                        </td>

                        <td className="px-2 py-3 align-middle text-right font-mono font-bold text-slate-900">
                          {money(getRowSubtotal(row))}
                        </td>

                        <td className="py-3 pl-2 align-middle text-right">
                          <div className="flex justify-end gap-2">
                            <Boton
                              type="button"
                              variante="fantasma"
                              className="!px-2.5 !py-2"
                              onClick={() => abrirModalItem(idx)}
                              title="Cambiar item"
                            >
                              <Search size={14} />
                            </Boton>
                            <Boton
                              type="button"
                              variante="fantasma"
                              className="border-rose-200 !px-2.5 !py-2 text-rose-700 hover:!bg-rose-50"
                              onClick={() => removeRow(idx)}
                              title="Eliminar fila"
                            >
                              <Trash2 size={14} />
                            </Boton>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
            <div className="min-w-[280px] rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
              <div className="flex items-center justify-between text-sm font-semibold text-slate-900">
                <span>Total</span>
                <span className="font-mono">{money(totalGeneral)}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-3 border-t border-slate-100 pt-2 sm:flex-row sm:items-center sm:justify-end">
            <Boton
              type="button"
              variante="fantasma"
              onClick={() => navigate(`${base}/compras`)}
            >
              Cancelar
            </Boton>
            <Boton tipo="submit" variante="primario" cargando={guardando}>
              <Save size={16} className="mr-2" />
              Registrar compra confirmada
            </Boton>
          </div>
        </form>
      </div>

      <VentanaModal
        abierto={modalProveedorAbierto}
        cerrar={() => setModalProveedorAbierto(false)}
        maxWidthClass="sm:max-w-[min(1040px,calc(100vw-1rem))]"
      >
        <SelectorProveedorCompraModal
          abierto={modalProveedorAbierto}
          onCancelar={() => setModalProveedorAbierto(false)}
          onSeleccionar={onProveedorSeleccionado}
        />
      </VentanaModal>

      <VentanaModal
        abierto={modalItemAbierto}
        cerrar={cerrarModalItem}
        maxWidthClass="sm:max-w-[min(1120px,calc(100vw-1rem))]"
      >
        <SelectorItemCompraModal
          abierto={modalItemAbierto}
          unidades={unidades}
          selectedIds={detalles.map((row) => row.inventario_item_id)}
          currentItemId={filaItemModal !== null ? detalles[filaItemModal]?.inventario_item_id : ""}
          onCancelar={cerrarModalItem}
          onSeleccionar={onItemSeleccionado}
        />
      </VentanaModal>
    </section>
  );
}
