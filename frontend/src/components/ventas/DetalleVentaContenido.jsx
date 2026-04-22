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

function toNumber(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n : 0;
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

function fmtMoney(value) {
  return new Intl.NumberFormat("es-EC", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(toNumber(value));
}

function titleCaseLabel(value) {
  if (!value) return "—";
  const raw = String(value).trim().toLowerCase();
  if (!raw) return "—";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function tipoLabel(value) {
  if (!value) return "—";
  const map = {
    EXPORTACION: "Exportación",
    NACIONAL: "Nacional",
    RECHAZO: "Rechazo",
  };
  return map[String(value).toUpperCase()] || titleCaseLabel(value);
}

function formaPagoLabel(value) {
  if (!value) return "—";
  return titleCaseLabel(value);
}

function estadoUi(value) {
  const raw = String(value || "").toUpperCase();
  if (raw === "LIQUIDADA") return { label: "Liquidada", variante: "liquidada" };
  if (raw === "PAGADA") return { label: "Pagada", variante: "pagada" };
  if (raw === "PENDIENTE") return { label: "Pendiente", variante: "pendiente" };
  if (raw === "CANCELADA") return { label: "Cancelada", variante: "cancelada" };
  return { label: titleCaseLabel(value), variante: String(value || "").toLowerCase() || "default" };
}

function MetaField({ label, value, strong = false }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-xs font-bold uppercase tracking-[0.16em] text-slate-400">{label}</span>
      <span className={strong ? "text-lg font-black text-slate-950" : "text-sm font-semibold text-slate-900"}>
        {value ?? "—"}
      </span>
    </div>
  );
}

function GavetaMetric({ label, value, tone }) {
  const tones = {
    entregadas: "border-slate-200 bg-slate-50 text-slate-900",
    devueltas: "border-amber-200 bg-amber-50 text-amber-900",
    utiles: "border-emerald-200 bg-emerald-50 text-emerald-900",
  };

  return (
    <div className={`rounded-2xl border px-4 py-3 ${tones[tone] || "border-slate-200 bg-white text-slate-900"}`}>
      <p className="text-[11px] font-bold uppercase tracking-[0.18em] opacity-70">{label}</p>
      <p className="mt-1 text-2xl font-black">{value}</p>
    </div>
  );
}

export default function DetalleVentaContenido({ venta, className = "" }) {
  const detalles = Array.isArray(venta?.detalles) ? venta.detalles : [];
  const origenes = Array.isArray(venta?.origenes) ? venta.origenes : [];
  const estadoView = estadoUi(venta?.estado);
  const observaciones = [venta?.observacion, venta?.observacion_pago].filter(Boolean).join(" • ");

  return (
    <div className={`space-y-5 ${className}`}>
      <section className="rounded-3xl border border-slate-200 bg-white px-5 py-5 shadow-sm sm:px-6">
        <div className="flex flex-col gap-4 border-b border-slate-100 pb-4 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-slate-400">Detalle de venta</p>
            <h2 className="mt-2 text-2xl font-black tracking-tight text-slate-950">
              Factura {venta?.numero_factura || "—"}
            </h2>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">Estado</span>
            <Badge variante={estadoView.variante}>{estadoView.label}</Badge>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-x-8 gap-y-3 pt-4 md:grid-cols-2 xl:grid-cols-3">
          <MetaField label="Cliente" value={venta?.cliente?.nombre || "—"} />
          <MetaField label="Recibo" value={venta?.numero_recibo || "—"} />
          <MetaField label="Tipo" value={tipoLabel(venta?.tipo_venta)} />
          <MetaField label="Fecha" value={fmtDate(venta?.created_at || venta?.fecha_entrega)} />
          <MetaField label="Entrega" value={fmtDate(venta?.fecha_entrega)} />
          <MetaField label="Pago" value={formaPagoLabel(venta?.forma_pago)} />
        </div>

        <div className="mt-4 border-t border-slate-100 pt-4">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-3">
            <span className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">Observaciones</span>
            <p className="text-sm font-medium text-slate-700 break-words">
              {observaciones || "Sin observaciones"}
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-3xl border border-slate-200 bg-white px-5 py-5 shadow-sm sm:px-6">
        <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.22em] text-slate-400">Liquidación</p>
            <h3 className="mt-1 text-lg font-black text-slate-950">Resumen comercial</h3>
          </div>

          <div className="flex flex-col gap-2 lg:items-end">
            <span className="text-xs font-bold uppercase tracking-[0.18em] text-slate-400">Origen fruta</span>
            <div className="flex flex-wrap gap-2">
              {origenes.length === 0 ? (
                <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-500">
                  Sin lotes origen
                </span>
              ) : (
                origenes.map((origen) => (
                  <span
                    key={origen.id || origen.lote_id}
                    className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-semibold text-slate-700"
                  >
                    {(origen.lote?.nombre || `Lote ${origen.lote_id}`)} • {origen.gavetas_entregadas} gavetas
                  </span>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="mt-5 overflow-hidden rounded-2xl border border-slate-200">
          <Tabla tableClassName="min-w-[620px]">
            <TablaCabecera>
              <TablaHead>Clase</TablaHead>
              <TablaHead align="right">Peso</TablaHead>
              <TablaHead align="right">Precio</TablaHead>
              <TablaHead align="right">Subtotal</TablaHead>
            </TablaCabecera>
            <TablaCuerpo>
              {detalles.length === 0 ? (
                <TablaVacia mensaje="Aún no hay liquidación registrada." colSpan={4} />
              ) : (
                detalles.map((detalle) => (
                  <TablaFila key={detalle.id}>
                    <TablaCelda className="font-semibold text-slate-900">
                      {titleCaseLabel(detalle.clase_label || detalle.clase)}
                    </TablaCelda>
                    <TablaCelda align="right" className="font-mono text-slate-700">
                      {detalle.peso_kg}
                    </TablaCelda>
                    <TablaCelda align="right" className="font-mono text-slate-700">
                      {fmtMoney(detalle.precio_unitario)}
                    </TablaCelda>
                    <TablaCelda align="right" className="font-mono font-bold text-slate-900">
                      {fmtMoney(detalle.subtotal)}
                    </TablaCelda>
                  </TablaFila>
                ))
              )}
            </TablaCuerpo>
          </Tabla>
        </div>

        <div className="mt-5 flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 xl:flex-1">
            <GavetaMetric label="Entregadas" value={toNumber(venta?.gavetas_entregadas)} tone="entregadas" />
            <GavetaMetric label="Devueltas" value={toNumber(venta?.gavetas_devueltas)} tone="devueltas" />
            <GavetaMetric label="Útiles" value={toNumber(venta?.gavetas_utiles)} tone="utiles" />
          </div>

          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4 xl:min-w-[260px]">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-700">Total</p>
            <p className="mt-2 text-3xl font-black tracking-tight text-emerald-900">
              {fmtMoney(venta?.total)}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
