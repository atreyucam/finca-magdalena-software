import { useEffect, useMemo, useState } from "react";
import { ClipboardCheck, DollarSign, Wallet } from "lucide-react";
import VentanaModal from "../ui/VentanaModal";
import Input from "../ui/Input";
import Select from "../ui/Select";
import Boton from "../ui/Boton";
import { Tabla, TablaCabecera, TablaHead, TablaCuerpo, TablaFila, TablaCelda, TablaVacia } from "../ui/Tabla";
import {
  METODOS_PAGO,
  construirPatchPago,
  getAjustePrincipal,
  mergeDetallePago,
  calcularTotalPago,
} from "./pagos.utils";

function flattenTareas(data) {
  const dias = Array.isArray(data?.tareas_por_dia) ? data.tareas_por_dia : [];
  return dias.flatMap((grupo) =>
    (grupo.tareas || []).map((tarea) => ({
      dia: grupo.etiqueta || grupo.dia,
      tarea_id: tarea.tarea_id,
      fecha: tarea.fecha,
      tipo: tarea.tipo,
      lote: tarea.lote,
      estado: tarea.estado,
    }))
  );
}

export default function ModalDetallePago({
  open,
  onClose,
  nominaId,
  detalle,
  esBorrador = false,
  cargarDetalleTareas,
  onSetPendiente,
  pendientes = {},
}) {
  const merged = useMemo(
    () => mergeDetallePago(detalle, detalle ? pendientes?.[detalle.id] : null),
    [detalle, pendientes]
  );

  const ajusteActual = merged?.ajuste_principal || getAjustePrincipal(merged?.ajustes);
  const [form, setForm] = useState({
    base: merged?.monto_base || 0,
    ajuste: ajusteActual.monto || 0,
    motivo: ajusteActual.motivo || "",
    metodo_pago: merged?.metodo_pago || "Efectivo",
    metodo_pago_otro: merged?.metodo_pago_otro || "",
  });
  const [loadingTareas, setLoadingTareas] = useState(false);
  const [tareas, setTareas] = useState([]);

  useEffect(() => {
    if (!merged) return;
    const ajuste = merged.ajuste_principal || getAjustePrincipal(merged.ajustes);
    setForm({
      base: merged.monto_base || 0,
      ajuste: ajuste.monto || 0,
      motivo: ajuste.motivo || "",
      metodo_pago: merged.metodo_pago || "Efectivo",
      metodo_pago_otro: merged.metodo_pago_otro || "",
    });
  }, [merged]);

  useEffect(() => {
    let cancelled = false;

    async function run() {
      if (!open || !nominaId || !detalle?.id) return;
      setLoadingTareas(true);
      try {
        const data = await cargarDetalleTareas(nominaId, detalle.id);
        if (!cancelled) setTareas(flattenTareas(data));
      } catch {
        if (!cancelled) setTareas([]);
      } finally {
        if (!cancelled) setLoadingTareas(false);
      }
    }

    run();
    return () => {
      cancelled = true;
    };
  }, [open, nominaId, detalle?.id, cargarDetalleTareas]);

  const totalCalculado = useMemo(
    () => calcularTotalPago(form.base, form.ajuste),
    [form.base, form.ajuste]
  );

  const guardar = () => {
    if (!detalle?.id) return;
    if (Number(form.base || 0) <= 0) {
      alert("El salario base debe ser mayor a 0.");
      return;
    }
    if (form.metodo_pago === "Otro" && !String(form.metodo_pago_otro || "").trim()) {
      alert("Especifica el método de pago.");
      return;
    }

    onSetPendiente(
      detalle.id,
      construirPatchPago({
        base: form.base,
        ajuste: form.ajuste,
        motivo: form.motivo,
        metodo_pago: form.metodo_pago,
        metodo_pago_otro: form.metodo_pago_otro,
      })
    );
    onClose();
  };

  const footer = esBorrador ? (
    <>
      <Boton variante="fantasma" onClick={onClose}>
        Cancelar
      </Boton>
      <Boton variante="primario" onClick={guardar}>
        Guardar pago
      </Boton>
    </>
  ) : (
    <Boton variante="fantasma" onClick={onClose}>
      Cerrar
    </Boton>
  );

  if (!detalle) return null;

  return (
    <VentanaModal
      abierto={open}
      cerrar={onClose}
      titulo="Configurar pago"
      descripcion="Registra salario base, ajustes y método de pago del trabajador."
      icon={Wallet}
      footer={footer}
      maxWidthClass="sm:max-w-[min(1080px,calc(100vw-2rem))]"
      bodyClass="px-4 py-4 sm:px-6 sm:py-6 lg:px-8 lg:py-8"
    >
      <div className="space-y-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-col gap-1 border-b border-slate-200 pb-4">
            <div className="text-xs font-bold uppercase tracking-[0.18em] text-slate-500">
              Trabajador
            </div>
            <div className="text-xl font-bold text-slate-900">{merged?.trabajador?.nombre || "-"}</div>
            <div className="text-sm text-slate-500">
              {merged?.trabajador?.cedula || "-"} · {merged?.cargo || "Trabajador"}
            </div>
          </div>

          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-5">
            <Input
              label="Salario base"
              type="number"
              min="0"
              step="0.01"
              value={form.base}
              onChange={(e) => setForm((prev) => ({ ...prev, base: e.target.value }))}
              disabled={!esBorrador}
            />

            <Input
              label="Ajuste"
              type="number"
              step="0.01"
              value={form.ajuste}
              onChange={(e) => setForm((prev) => ({ ...prev, ajuste: e.target.value }))}
              disabled={!esBorrador}
            />

            <Input
              label="Motivo"
              value={form.motivo}
              placeholder="Opcional"
              onChange={(e) => setForm((prev) => ({ ...prev, motivo: e.target.value }))}
              disabled={!esBorrador}
            />

            <Select
              label="Método de pago"
              value={form.metodo_pago}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  metodo_pago: e.target.value,
                  metodo_pago_otro: e.target.value === "Otro" ? prev.metodo_pago_otro : "",
                }))
              }
              disabled={!esBorrador}
            >
              {METODOS_PAGO.map((metodo) => (
                <option key={metodo.value} value={metodo.value}>
                  {metodo.label}
                </option>
              ))}
            </Select>

            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
              <div className="flex items-center gap-2 text-emerald-700">
                <DollarSign size={16} />
                <span className="text-xs font-bold uppercase tracking-wide">Total</span>
              </div>
              <div className="mt-2 text-2xl font-bold text-emerald-900">
                ${Number(totalCalculado || 0).toFixed(2)}
              </div>
            </div>
          </div>

          {form.metodo_pago === "Otro" ? (
            <div className="mt-4 max-w-sm">
              <Input
                label="Detalle del método"
                value={form.metodo_pago_otro}
                placeholder="Especifica el método"
                onChange={(e) => setForm((prev) => ({ ...prev, metodo_pago_otro: e.target.value }))}
                disabled={!esBorrador}
              />
            </div>
          ) : null}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
            <div className="text-emerald-600">
              <ClipboardCheck size={18} />
            </div>
            <div>
              <div className="text-sm font-bold uppercase tracking-wide text-slate-700">
                Tareas verificadas del trabajador
              </div>
              <div className="text-sm text-slate-500">
                Se listan únicamente las tareas verificadas de la semana consolidada.
              </div>
            </div>
          </div>

          <Tabla className="border-0 rounded-none shadow-none" tableClassName="min-w-[760px]">
            <TablaCabecera>
              <TablaHead>Día</TablaHead>
              <TablaHead>Fecha</TablaHead>
              <TablaHead>ID tarea</TablaHead>
              <TablaHead>Tipo</TablaHead>
              <TablaHead>Lote</TablaHead>
              <TablaHead>Estado</TablaHead>
            </TablaCabecera>
            <TablaCuerpo>
              {loadingTareas ? (
                <TablaFila>
                  <TablaCelda colSpan={6} className="py-12 text-center text-slate-500">
                    Cargando tareas verificadas...
                  </TablaCelda>
                </TablaFila>
              ) : tareas.length === 0 ? (
                <TablaVacia
                  mensaje="No hay tareas verificadas registradas para este trabajador en la semana."
                  colSpan={6}
                />
              ) : (
                tareas.map((tarea) => (
                  <TablaFila key={`${tarea.dia}-${tarea.tarea_id}`}>
                    <TablaCelda>{tarea.dia || "-"}</TablaCelda>
                    <TablaCelda>{tarea.fecha || "-"}</TablaCelda>
                    <TablaCelda>{tarea.tarea_id}</TablaCelda>
                    <TablaCelda>{tarea.tipo || "-"}</TablaCelda>
                    <TablaCelda>{tarea.lote || "-"}</TablaCelda>
                    <TablaCelda>{tarea.estado || "-"}</TablaCelda>
                  </TablaFila>
                ))
              )}
            </TablaCuerpo>
          </Tabla>
        </div>
      </div>
    </VentanaModal>
  );
}
