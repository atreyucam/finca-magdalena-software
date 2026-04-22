import { useEffect, useMemo, useState } from "react";
import VentanaModal from "../ui/VentanaModal";
import Input from "../ui/Input";
import Boton from "../ui/Boton";

function toNumber(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) ? n : 0;
}

function round2(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function cloneRows(rows = []) {
  return rows.map((row) => ({
    ...row,
    destinos: { ...(row.destinos || {}) },
  }));
}

function totalsForRows(rows = [], destinosDisponibles = []) {
  const totalEntregadas = round2(rows.reduce((acc, row) => acc + toNumber(row.entregadas), 0));
  const totalDevueltas = round2(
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
  const totalUtiles = round2(totalEntregadas - totalDevueltas);

  const porLote = rows.map((row) => {
    const devueltas = round2(
      destinosDisponibles.reduce(
        (sum, destino) => sum + toNumber(row.destinos?.[destino.value]),
        0
      )
    );
    const utiles = round2(toNumber(row.entregadas) - devueltas);

    return {
      lote_id: row.lote_id,
      devueltas,
      utiles,
    };
  });

  return {
    totalEntregadas,
    totalDevueltas,
    totalUtiles,
    porLote,
    balanceValido: totalUtiles >= 0 && porLote.every((row) => row.utiles >= 0),
  };
}

function modalTitle() {
  return <h3 className="text-2xl font-bold text-slate-900 leading-tight">Registrar gavetas</h3>;
}

export default function ModalGavetasLiquidacionVenta({
  abierto,
  venta,
  filas,
  destinosDisponibles,
  onGuardar,
  onCancelar,
}) {
  const [draft, setDraft] = useState(() => cloneRows(filas));

  useEffect(() => {
    if (!abierto) return;
    setDraft(cloneRows(filas));
  }, [abierto, filas]);

  const resumen = useMemo(
    () => totalsForRows(draft, destinosDisponibles),
    [draft, destinosDisponibles]
  );

  const actualizarDestino = (index, destino, value) => {
    setDraft((prev) =>
      prev.map((row, rowIndex) =>
        rowIndex === index
          ? {
              ...row,
              destinos: {
                ...(row.destinos || {}),
                [destino]: value,
              },
            }
          : row
      )
    );
  };

  return (
    <VentanaModal
      abierto={abierto}
      cerrar={onCancelar}
      titulo={modalTitle()}
      descripcion="Registra devoluciones por lote. Las gavetas útiles se calculan automáticamente."
      maxWidthClass="sm:max-w-[min(980px,calc(100vw-1rem))]"
    >
      <div className="space-y-4 px-4 py-5 sm:px-6 lg:px-8">
        <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
          Venta: <span className="font-semibold text-slate-900">{venta?.numero_factura || "—"}</span>
        </div>

        <div className="space-y-4">
          {draft.map((row, index) => {
            const loteResumen = resumen.porLote.find(
              (item) => Number(item.lote_id) === Number(row.lote_id)
            );

            return (
              <div key={row.lote_id} className="rounded-2xl border border-slate-200 bg-white">
                <div className="flex flex-col gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm font-semibold text-slate-900">
                    {(row.lote_nombre || `Lote ${row.lote_id}`)} - entregadas : {toNumber(row.entregadas)} gavetas
                  </p>
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-right">
                    <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-700">
                      Útiles
                    </p>
                    <p className="text-lg font-black text-emerald-900">{loteResumen?.utiles ?? 0}</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 px-4 py-4 md:grid-cols-2 xl:grid-cols-[repeat(auto-fit,minmax(160px,1fr))]">
                  {destinosDisponibles.map((destino) => (
                    <Input
                      key={`${row.lote_id}-${destino.value}`}
                      label={`Devuelta a ${destino.label}`}
                      type="number"
                      min="0"
                      step="1"
                      value={row.destinos?.[destino.value] ?? "0"}
                      onChange={(e) => actualizarDestino(index, destino.value, e.target.value)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-sky-700">Entregadas</p>
            <p className="mt-2 text-2xl font-black text-sky-900">{resumen.totalEntregadas}</p>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-amber-700">Devueltas</p>
            <p className="mt-2 text-2xl font-black text-amber-900">{resumen.totalDevueltas}</p>
          </div>
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-700">Útiles</p>
            <p className="mt-2 text-2xl font-black text-emerald-900">{resumen.totalUtiles}</p>
          </div>
        </div>

        {!resumen.balanceValido ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            La suma de devoluciones no puede superar las gavetas entregadas en ningún lote.
          </div>
        ) : null}

        <div className="flex justify-end gap-3 border-t border-slate-100 pt-2">
          <Boton type="button" variante="fantasma" onClick={onCancelar}>
            Cancelar
          </Boton>
          <Boton
            type="button"
            variante="primario"
            onClick={() => onGuardar?.(draft)}
            disabled={!resumen.balanceValido}
          >
            Guardar
          </Boton>
        </div>
      </div>
    </VentanaModal>
  );
}
