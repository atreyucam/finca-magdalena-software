import { useEffect, useMemo, useState } from "react";
import { CalendarDays, NotebookPen, UserRound } from "lucide-react";
import Input from "../ui/Input";
import Boton from "../ui/Boton";
import useToast from "../../hooks/useToast";
import { liquidarVenta } from "../../api/apiClient";
import ModalGavetasLiquidacionVenta from "./ModalGavetasLiquidacionVenta";

const CLASES_POR_TIPO = {
  EXPORTACION: [
    { value: "grande", label: "Grande" },
    { value: "pequena", label: "Pequeña" },
  ],
  NACIONAL: [
    { value: "primera", label: "Primera" },
    { value: "segunda", label: "Segunda" },
    { value: "tercera", label: "Tercera" },
    { value: "cuarta", label: "Cuarta" },
    { value: "quinta", label: "Quinta" },
  ],
};

function toNumber(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n : 0;
}

function round2(n) {
  return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
}

function money(value) {
  return new Intl.NumberFormat("es-EC", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(toNumber(value));
}

function InfoInputMeta({ icon, tone = "slate", label, children, featured = false }) {
  const IconComponent = icon;
  const tones = {
    slate: "text-slate-600",
    emerald: "text-emerald-600",
    amber: "text-amber-600",
    sky: "text-sky-600",
    blue: "text-blue-600",
  };

  return (
    <div className="flex items-center gap-2">
      <div className={tones[tone] || tones.slate}>
        <IconComponent size={18} />
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <p
          className={`shrink-0 ${
            featured ? "text-sm font-black text-slate-900" : "text-sm font-semibold text-slate-700"
          }`}
        >
          {label}
        </p>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
}

function sanitizeDecimal(value, decimals = 2) {
  const raw = String(value ?? "").replace(",", ".");
  if (raw === "") return "";
  if (!/^\d*(\.\d*)?$/.test(raw)) return null;
  const [intPart = "", decimalPart = ""] = raw.split(".");
  if (decimalPart.length > decimals) return null;
  return decimalPart.length > 0 ? `${intPart}.${decimalPart}` : intPart;
}

const DESTINOS_DEVOLUCION = {
  EXPORTACION: [
    { value: "EXPORTACION", label: "Exportación" },
    { value: "NACIONAL", label: "Nacional" },
    { value: "RECHAZO", label: "Rechazo" },
  ],
  NACIONAL: [
    { value: "NACIONAL", label: "Nacional" },
    { value: "RECHAZO", label: "Rechazo" },
  ],
};

function buildInitialDetalle(clases, venta) {
  const detalleActual = Array.isArray(venta?.detalles) ? venta.detalles : [];
  const mapActual = new Map(
    detalleActual.map((d) => [String(d.clase || "").toLowerCase(), d])
  );

  const out = {};
  for (const c of clases) {
    const existing = mapActual.get(c.value);
    out[c.value] = {
      clase: c.value,
      peso_kg: existing ? String(existing.peso_kg ?? "") : "",
      precio_unitario: existing ? String(existing.precio_unitario ?? "") : "",
    };
  }
  return out;
}

function buildInitialGavetas(origenes = [], venta, destinosDisponibles = []) {
  const reclasificaciones = Array.isArray(venta?.reclasificaciones) ? venta.reclasificaciones : [];

  return origenes.map((origen) => {
    const loteId = Number(origen.lote_id);
    const destinos = Object.fromEntries(destinosDisponibles.map((destino) => [destino.value, "0"]));

    for (const reclasificacion of reclasificaciones) {
      if (
        reclasificacion?.tipo_movimiento === "DEVOLUCION" &&
        Number(reclasificacion?.lote_id) === loteId &&
        reclasificacion?.destino_tipo &&
        Object.prototype.hasOwnProperty.call(destinos, reclasificacion.destino_tipo)
      ) {
        destinos[reclasificacion.destino_tipo] = String(reclasificacion.gavetas ?? "0");
      }
    }

    return {
      lote_id: loteId,
      lote_nombre: origen?.lote?.nombre || `Lote ${loteId}`,
      entregadas: String(origen.gavetas_entregadas ?? "0"),
      destinos,
    };
  });
}

function calcularResumenGavetas(rows = [], destinosDisponibles = []) {
  const entregadas = round2(rows.reduce((acc, row) => acc + toNumber(row.entregadas), 0));
  const devueltas = round2(
    rows.reduce(
      (acc, row) =>
        acc +
        destinosDisponibles.reduce(
          (sum, destino) => sum + toNumber(row.destinos?.[destino.value]),
          0
        ),
      0
    )
  );
  const utiles = round2(entregadas - devueltas);

  const porLote = rows.map((row) => {
    const devueltasLote = round2(
      destinosDisponibles.reduce(
        (sum, destino) => sum + toNumber(row.destinos?.[destino.value]),
        0
      )
    );
    const utilesLote = round2(toNumber(row.entregadas) - devueltasLote);

    return {
      lote_id: Number(row.lote_id),
      devueltas: devueltasLote,
      utiles: utilesLote,
      destinos: row.destinos || {},
    };
  });

  return {
    entregadas,
    devueltas,
    utiles,
    porLote,
    balanceValido: utiles >= 0 && porLote.every((row) => row.utiles >= 0),
  };
}

export default function ModalLiquidacionVenta({ abierto, venta, onGuardado, onCancelar }) {
  const toast = useToast();
  const [guardando, setGuardando] = useState(false);
  const clases = useMemo(
    () => CLASES_POR_TIPO[String(venta?.tipo_venta || "").toUpperCase()] || [],
    [venta?.tipo_venta]
  );
  const origenes = useMemo(
    () => (Array.isArray(venta?.origenes) ? venta.origenes : []),
    [venta?.origenes]
  );
  const destinosDisponibles = useMemo(
    () => DESTINOS_DEVOLUCION[String(venta?.tipo_venta || "").toUpperCase()] || [],
    [venta?.tipo_venta]
  );

  const [fechaLiquidacion, setFechaLiquidacion] = useState("");
  const [numeroRecibo, setNumeroRecibo] = useState("");
  const [detalle, setDetalle] = useState(() => buildInitialDetalle(clases, venta));
  const [gavetasPorLote, setGavetasPorLote] = useState([]);
  const [modalGavetasAbierto, setModalGavetasAbierto] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    setFechaLiquidacion(venta?.fecha_liquidacion || new Date().toISOString().slice(0, 10));
    setNumeroRecibo(venta?.numero_recibo || "");
    setDetalle(buildInitialDetalle(clases, venta));
    setGavetasPorLote(buildInitialGavetas(origenes, venta, destinosDisponibles));
  }, [abierto, venta, venta?.id, origenes, clases, destinosDisponibles]);

  const filas = useMemo(() => {
    return clases.map((c) => {
      const row = detalle[c.value] || { peso_kg: "", precio_unitario: "" };
      const subtotal = round2(toNumber(row.peso_kg) * toNumber(row.precio_unitario));
      return {
        ...c,
        peso_kg: row.peso_kg,
        precio_unitario: row.precio_unitario,
        subtotal,
      };
    });
  }, [clases, detalle]);

  const total = useMemo(
    () => round2(filas.reduce((acc, row) => acc + Number(row.subtotal || 0), 0)),
    [filas]
  );

  const resumenGavetas = useMemo(
    () => calcularResumenGavetas(gavetasPorLote, destinosDisponibles),
    [gavetasPorLote, destinosDisponibles]
  );

  const onChangeDetalle = (clase, field) => (e) => {
    const nextValue =
      field === "precio_unitario"
        ? sanitizeDecimal(e.target.value, 2)
        : sanitizeDecimal(e.target.value, 3);
    if (nextValue === null) return;
    setDetalle((prev) => ({
      ...prev,
      [clase]: {
        ...(prev[clase] || { clase, peso_kg: "", precio_unitario: "" }),
        [field]: nextValue,
      },
    }));
  };

  const submit = async (e) => {
    e.preventDefault();

    const detallesPayload = filas
      .map((row) => ({
        clase: row.value,
        peso_kg: toNumber(row.peso_kg),
        precio_unitario: toNumber(row.precio_unitario),
      }))
      .filter((row) => row.peso_kg > 0 && row.precio_unitario > 0);

    if (!String(numeroRecibo || "").trim()) {
      toast.error("El número de recibo es obligatorio");
      return;
    }

    if (detallesPayload.length === 0) {
      toast.error("Debes ingresar al menos una clase con peso y precio válidos");
      return;
    }

    if (!resumenGavetas.balanceValido) {
      toast.error("La distribución de devoluciones no es válida por lote");
      return;
    }

    const dev = resumenGavetas.devueltas;
    const utiles = resumenGavetas.utiles;
    const merma = 0;

    const payload = {
      numero_recibo: String(numeroRecibo).trim(),
      fecha_liquidacion: String(fechaLiquidacion || "").trim() || null,
      detalles: detallesPayload,
      gavetas_devueltas: dev,
      gavetas_utiles: utiles,
      gavetas_merma: merma,
      devoluciones_por_lote: resumenGavetas.porLote
        .flatMap((row) =>
          destinosDisponibles.map((destino) => ({
            lote_id: Number(row.lote_id),
            destino: destino.value,
            gavetas: toNumber(row.destinos?.[destino.value]),
          }))
        )
        .filter((row) => row.gavetas > 0),
      merma_por_lote: [],
    };

    try {
      setGuardando(true);
      const res = await liquidarVenta(venta.id, payload);
      toast.success("Liquidación registrada");
      onGuardado?.(res?.data);
    } catch (error) {
      toast.error(error?.response?.data?.message || "No se pudo registrar la liquidación");
    } finally {
      setGuardando(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4 px-4 sm:px-6 lg:px-8 py-5">
      <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 md:grid-cols-2">
          <div className="space-y-3">
            <InfoInputMeta icon={NotebookPen} tone="amber" label="Número de recibo" featured>
              <Input
                value={numeroRecibo}
                onChange={(e) => setNumeroRecibo(e.target.value)}
                required
                placeholder="Ingrese el número de recibo"
              />
            </InfoInputMeta>

            <InfoInputMeta icon={UserRound} tone="emerald" label="Cliente">
              <Input value={venta?.cliente?.nombre || "—"} disabled />
            </InfoInputMeta>
          </div>

          <div className="space-y-3">
            <InfoInputMeta icon={CalendarDays} tone="blue" label="Fecha de liquidación">
              <Input
                type="date"
                value={fechaLiquidacion}
                onChange={(e) => setFechaLiquidacion(e.target.value)}
                required
              />
            </InfoInputMeta>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-500">
          Gavetas en transito
        </p>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="grid grid-cols-2 gap-3 pt-4 sm:grid-cols-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-500">Entregadas</p>
              <p className="mt-1 text-lg font-black text-slate-900">{resumenGavetas.entregadas}</p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-500">Devueltas</p>
              <p className="mt-1 text-lg font-black text-amber-700">{resumenGavetas.devueltas}</p>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-500">Útiles</p>
              <p className="mt-1 text-lg font-black text-emerald-700">{resumenGavetas.utiles}</p>
            </div>
          </div>

          <Boton type="button" variante="fantasma" onClick={() => setModalGavetasAbierto(true)}>
            Registrar gavetas
          </Boton>
        </div>

        {!resumenGavetas.balanceValido ? (
          <p className="mt-3 text-sm font-medium text-rose-600">
            Revisa la distribución por lote: las devoluciones no pueden superar las entregadas.
          </p>
        ) : null}
      </div>

      <div className="rounded-2xl border border-slate-200 overflow-hidden">
        <div className="grid grid-cols-[56px_1.1fr_1fr_1fr_1fr] bg-slate-50 px-4 py-2 text-xs uppercase tracking-wide font-bold text-slate-500">
          <div>N°</div>
          <div>Clase</div>
          <div>Peso (kg)</div>
          <div>Precio unitario</div>
          <div className="text-right">Subtotal</div>
        </div>

        <div className="divide-y divide-slate-100">
          {filas.map((row, index) => (
            <div key={row.value} className="grid grid-cols-[56px_1.1fr_1fr_1fr_1fr] items-center gap-3 px-4 py-3">
              <div className="text-sm font-mono font-semibold text-slate-500">{index + 1}</div>
              <div className="text-sm font-semibold text-slate-800">{row.label}</div>
              <Input
                type="number"
                min="0"
                step="0.001"
                value={row.peso_kg}
                onChange={onChangeDetalle(row.value, "peso_kg")}
                placeholder="0"
              />
              <Input
                type="number"
                min="0"
                step="0.01"
                value={row.precio_unitario}
                onChange={onChangeDetalle(row.value, "precio_unitario")}
                placeholder="0"
              />
              <div className="text-right text-sm font-semibold text-slate-700">{money(row.subtotal)}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex justify-end">
        <div className="min-w-[280px] max-w-full overflow-hidden rounded-2xl border border-emerald-200 bg-emerald-50">
          <div className="grid grid-cols-[1fr_auto] items-stretch">
            <div className="flex flex-col justify-center px-4 py-3">
              <p className="text-xs uppercase tracking-wide font-bold text-emerald-700">Total calculado</p>
              <p className="text-xs text-emerald-700 mt-1">El backend recalcula subtotales y total final.</p>
            </div>
            <div className="border-l border-emerald-200 px-4 py-3 text-right">
              <p className="text-2xl font-bold text-emerald-800">{money(total)}</p>
            </div>
          </div>
        </div>
      </div>

      <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
        <Boton type="button" variante="fantasma" onClick={onCancelar} disabled={guardando}>
          Cancelar
        </Boton>
        <Boton tipo="submit" variante="primario" cargando={guardando}>
          Guardar liquidación
        </Boton>
      </div>

      <ModalGavetasLiquidacionVenta
        abierto={modalGavetasAbierto}
        venta={venta}
        filas={gavetasPorLote}
        destinosDisponibles={destinosDisponibles}
        onGuardar={(rows) => {
          setGavetasPorLote(rows);
          setModalGavetasAbierto(false);
        }}
        onCancelar={() => setModalGavetasAbierto(false)}
      />
    </form>
  );
}
