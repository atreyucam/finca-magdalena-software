import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Building2,
  CalendarDays,
  Mail,
  Phone,
  Rows3,
} from "lucide-react";
import { obtenerCompra } from "../../api/apiClient";
import useToast from "../../hooks/useToast";
import PageIntro from "../app/PageIntro";
import Badge from "../ui/Badge";
import {
  Tabla,
  TablaCabecera,
  TablaHead,
  TablaCuerpo,
  TablaFila,
  TablaCelda,
  TablaVacia,
} from "../ui/Tabla";

function fmtMoney(value) {
  const n = Number(value || 0);
  return new Intl.NumberFormat("es-EC", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(n) ? n : 0);
}

function fmtDate(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("es-EC", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

function titleCaseLabel(value) {
  if (!value) return "—";
  const raw = String(value).trim().toLowerCase();
  if (!raw) return "—";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function estadoUi(value) {
  const raw = String(value || "").toUpperCase();
  if (raw === "CONFIRMADA") {
    return { label: "Confirmada", variante: "confirmada" };
  }
  if (raw === "CANCELADA") {
    return { label: "Cancelada", variante: "cancelada" };
  }
  return {
    label: titleCaseLabel(value),
    variante: String(value || "").toLowerCase() || "default",
  };
}

function iconColor(icon) {
  if (icon === CalendarDays) return "text-blue-600";
  if (icon === Building2) return "text-emerald-600";
  if (icon === Rows3) return "text-violet-600";
  if (icon === Phone) return "text-slate-500";
  if (icon === Mail) return "text-sky-600";
  return "text-slate-500";
}

export default function DetalleCompraContenido({ compraId, onClose }) {
  const toast = useToast();
  const [cargando, setCargando] = useState(true);
  const [compra, setCompra] = useState(null);

  useEffect(() => {
    let active = true;

    const run = async () => {
      try {
        setCargando(true);
        setCompra(null);
        const res = await obtenerCompra(compraId);
        if (!active) return;
        setCompra(res?.data || null);
      } catch (error) {
        if (!active) return;
        toast.error(error?.response?.data?.message || "No se pudo cargar el detalle de compra");
      } finally {
        if (active) setCargando(false);
      }
    };

    if (compraId) {
      run();
      return () => {
        active = false;
      };
    }

    setCompra(null);
    setCargando(false);
    return () => {
      active = false;
    };
  }, [compraId, toast]);

  const detalles = useMemo(
    () => (Array.isArray(compra?.detalles) ? compra.detalles : []),
    [compra]
  );
  const estadoView = useMemo(() => estadoUi(compra?.estado), [compra?.estado]);

  return (
    <div className="bg-slate-50 px-4 py-4 sm:px-6 sm:py-6 lg:px-8 lg:py-8">
      <div className="mx-auto max-w-[1400px]">
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="mb-4 inline-flex items-center gap-2 text-sm font-bold text-slate-500 transition-colors hover:text-slate-800"
          >
            <ArrowLeft size={18} />
            Volver a compras
          </button>
        ) : null}

        <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 lg:p-8">
          {cargando ? (
            <div className="rounded-2xl border border-slate-200 p-8 text-center text-slate-500">
              Cargando detalle de compra...
            </div>
          ) : !compra ? (
            <div className="rounded-2xl border border-slate-200 p-8 text-center text-slate-500">
              No se encontró la compra solicitada.
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 lg:flex-row lg:items-start lg:justify-between">
                <div className="space-y-2">
                  <PageIntro title="Detalle de compra" subtitle={null} />
                  <div className="-mt-1 text-3xl font-bold text-slate-900">
                    Factura: <span>{compra.numero_factura}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-base">
                    <span className="font-medium text-slate-900">Registrado por:</span>
                    <span className="font-medium text-slate-700">
                      {compra.creado_por?.nombre || "—"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <div className="overflow-hidden rounded-2xl border border-slate-200">
                    <ResumenTabla
                      rows={[
                        {
                          icon: Building2,
                          label: "Proveedor",
                          value: compra.proveedor?.nombre || "—",
                        },
                        { icon: Building2, label: "RUC", value: compra.proveedor?.ruc || "—" },
                        {
                          icon: CalendarDays,
                          label: "Fecha",
                          value: fmtDate(compra.fecha_compra),
                        },
                      ]}
                    />
                  </div>

                  <div className="overflow-hidden rounded-2xl border border-slate-200">
                    <ResumenTabla
                      rows={[
                        {
                          icon: Phone,
                          label: "Teléfono",
                          value: compra.proveedor?.telefono || "—",
                        },
                        {
                          icon: Mail,
                          label: "Email",
                          value: compra.proveedor?.correo || "—",
                        },
                        {
                          icon: Rows3,
                          label: "Estado",
                          value: (
                            <Badge variante={estadoView.variante}>{estadoView.label}</Badge>
                          ),
                        },
                      ]}
                    />
                  </div>
                </div>

                {compra.observacion ? (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                    <span className="font-bold text-slate-900">Observación:</span>{" "}
                    {compra.observacion}
                  </div>
                ) : null}

                <div className="space-y-4">
                  <Tabla>
                    <TablaCabecera>
                      <TablaHead className="w-16">#</TablaHead>
                      <TablaHead>Item</TablaHead>
                      <TablaHead>Categoría</TablaHead>
                      <TablaHead>Unidad</TablaHead>
                      <TablaHead align="right">Cantidad</TablaHead>
                      <TablaHead align="right">Costo unitario</TablaHead>
                      <TablaHead align="right">Subtotal</TablaHead>
                    </TablaCabecera>
                    <TablaCuerpo>
                      {detalles.length === 0 ? (
                        <TablaVacia mensaje="Esta compra no tiene detalle cargado." colSpan={7} />
                      ) : (
                        detalles.map((detalle, idx) => (
                          <TablaFila key={detalle.id}>
                            <TablaCelda className="font-mono text-xs text-slate-500">
                              {idx + 1}
                            </TablaCelda>
                            <TablaCelda className="font-semibold text-slate-800">
                              {detalle.item?.nombre || "—"}
                            </TablaCelda>
                            <TablaCelda>{detalle.item?.categoria || "—"}</TablaCelda>
                            <TablaCelda>{detalle.item?.unidad?.codigo || "—"}</TablaCelda>
                            <TablaCelda align="right" className="font-mono">
                              {detalle.cantidad}
                            </TablaCelda>
                            <TablaCelda align="right" className="font-mono">
                              {fmtMoney(detalle.costo_unitario)}
                            </TablaCelda>
                            <TablaCelda align="right" className="font-mono font-bold text-slate-900">
                              {fmtMoney(detalle.subtotal)}
                            </TablaCelda>
                          </TablaFila>
                        ))
                      )}
                    </TablaCuerpo>
                  </Tabla>

                  <div className="flex justify-end">
                    <div className="min-w-[240px] overflow-hidden rounded-2xl border border-slate-200">
                      <div className="grid grid-cols-[1fr_auto] bg-slate-50">
                        <div className="flex items-center justify-center px-4 py-3 text-base font-bold text-slate-900">
                          Total
                        </div>
                        <div className="border-l border-slate-200 px-4 py-3 text-center text-lg font-bold text-slate-900">
                          {fmtMoney(compra.total)}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ResumenTabla({ rows = [], compact = false }) {
  return (
    <div className="divide-y divide-slate-200">
      {rows.map((row) => (
        <div
          key={row.label}
          className={`grid grid-cols-[minmax(150px,42%)_1fr] ${compact ? "px-4 py-3" : "px-4 py-3.5"}`}
        >
          <div className="flex items-center gap-2 pr-3 text-sm font-bold text-slate-900">
            {row.icon ? (
              <row.icon className={`h-4 w-4 ${row.iconClass || iconColor(row.icon)}`} />
            ) : null}
            <span>{row.label}:</span>
          </div>
          <div
            className={`flex items-center break-words text-sm font-medium text-slate-700 ${row.valueClassName || ""}`}
          >
            {row.value ?? "—"}
          </div>
        </div>
      ))}
    </div>
  );
}
