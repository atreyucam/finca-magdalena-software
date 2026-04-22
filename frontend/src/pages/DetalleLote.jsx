import { useEffect, useState } from "react";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import { Tractor, Layout, Pencil, AlertTriangle, X } from "lucide-react";
import { obtenerLote, toggleEstadoLote } from "../api/apiClient";

import TablaTareas from "../components/tareas/TablaTareas";
import ResumenTareas from "../components/tareas/ResumenTareas";
import Boton from "../components/ui/Boton";
import Badge from "../components/ui/Badge";
import LinkVolver from "../components/ui/LinkVolver";
import VentanaModal from "../components/ui/VentanaModal";

import FormularioLote from "../components/produccion/FormularioLote";
import useToast from "../hooks/useToast";

const PAGE_SIZE = 20;

export default function DetalleLote() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const notify = useToast();

  const [lote, setLote] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [page, setPage] = useState(1);
  const [tareas, setTareas] = useState([]);
  const [totalTareas, setTotalTareas] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const [filtroEstado, setFiltroEstado] = useState("");
  const [resumenTareas, setResumenTareas] = useState({
    total: 0,
    pendientes: 0,
    en_progreso: 0,
    completadas: 0,
    asignadas: 0,
    canceladas: 0,
    verificadas: 0,
  });

  // Modales
  const [modalEditar, setModalEditar] = useState(false);

  // Confirm modal (activar/desactivar)
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmLoading, setConfirmLoading] = useState(false);

  const estadoLote = lote?.estado || "Activo";
  const activar = estadoLote !== "Activo";

  const fetchLote = async () => {
    try {
      setLoading(true);
      setError(null);

      const res = await obtenerLote(id, { incluirTareas: 1, page, limit: PAGE_SIZE });
      const data = res.data || res;

      setLote(data);

      const t = data.tareas || {};
      setTareas(t.rows || []);
      setTotalTareas(t.count || 0);
      setTotalPages(t.totalPages || 1);
      setResumenTareas(data.resumenTareas || { total: 0 });
    } catch {
      setError("No se pudo cargar la información del lote.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLote();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, page]);

  const irADetalleTarea = (tareaId) => {
    navigate(`/owner/detalleTarea/${tareaId}`, { state: { from: location.pathname } });
  };

  // ✅ DATE-ONLY SAFE (evita -1 día por timezone)
  const formatearFecha = (f) => {
    if (!f) return "Sin registro";
    const s = String(f);
    const ymd = s.includes("T") ? s.slice(0, 10) : s.slice(0, 10);
    const [yy, mm, dd] = ymd.split("-");
    if (!yy || !mm || !dd) return ymd;
    return `${dd}/${mm}/${yy}`;
  };

  const labelClass =
    "block text-[10px] font-bold text-slate-400 mb-1 uppercase tracking-widest";

  if (loading) {
    return (
      <div className="p-20 text-center animate-pulse text-slate-400">
        Cargando información técnica...
      </div>
    );
  }

  if (error || !lote) {
    return (
      <div className="p-10 text-center text-rose-500">
        {error || "Lote no encontrado."}
      </div>
    );
  }

  const abrirConfirm = () => setConfirmOpen(true);

  const confirmarToggle = async () => {
    if (!lote) return;

    setConfirmLoading(true);
    try {
      const res = await toggleEstadoLote(lote.id);
      const updated = res.data || res;

      setLote((prev) => ({ ...prev, estado: updated.estado }));
      setConfirmOpen(false);

      if (updated.estado === "Inactivo") {
        notify.warning(`Lote "${lote.nombre}" desactivado`, { duration: 2500 });
      } else {
        notify.success(`Lote "${lote.nombre}" activado`, { duration: 2500 });
      }
    } catch {
      notify.error("No se pudo cambiar el estado del lote", { duration: 3500 });
    } finally {
      setConfirmLoading(false);
    }
  };

  return (
    <section className="-mx-4 -mb-4 sm:-mx-6 sm:-mb-6 lg:-mx-8 lg:-mb-8 bg-slate-50 min-h-screen px-4 pb-4 sm:px-6 sm:pb-6 lg:px-8 lg:pb-8">
      <div className="mx-auto max-w-[1400px] space-y-6">
        {/* BLOQUE 1 */}
        <div className="flex items-center justify-between">
          <LinkVolver to="/owner/produccion" label="Volver a Producción" />
        </div>

        {/* BLOQUE 2 */}
        <div className="rounded-3xl border border-slate-200 bg-white p-6 md:p-8 shadow-sm">
          <div className="flex flex-col md:flex-row justify-between items-start gap-6">
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-emerald-700 font-black uppercase">
                <Tractor size={24} /> Finca: {lote.finca?.nombre || "No asignada"}
              </div>

              {/* ✅ Ubicación debajo del nombre de la finca */}
              <div className="text-sm font-semibold text-slate-700">
                {lote.finca?.ubicacion ? (
                  <>
                    <span className="font-bold">Ubicación:</span>{" "}
                    <span className="font-semibold">{lote.finca.ubicacion}</span>
                  </>
                ) : (
                  <span className="italic text-slate-700">Sin ubicación registrada</span>
                )}
              </div>

              <h1 className="text-4xl font-black text-slate-900 tracking-tighter">
                {lote.nombre || `Lote #${lote.id}`}
              </h1>

              <div className="flex flex-col gap-2">
                <p className="flex items-center gap-2 text-sm font-bold text-slate-700">
                  Estado:
                  <Badge variante={estadoLote === "Activo" ? "activo" : "inactivo"}>
                    {estadoLote.toUpperCase()}
                  </Badge>
                </p>

                <p className="text-[10px] text-slate-400 font-mono flex items-center gap-1 uppercase tracking-tighter">
                  <Layout size={12} /> ID Registro: {lote.id}
                </p>
              </div>
            </div>

            {/* ✅ Acciones con estilo consistente (outline) */}
            <div className="flex gap-2">
              <Boton
                variante="secundario"
                onClick={() => setModalEditar(true)}
                icono={Pencil}
              >
                Editar Lote
              </Boton>

              <Boton
                variante={estadoLote === "Activo" ? "ambar" : "primario"}
                onClick={abrirConfirm}
              >
                {estadoLote === "Activo" ? "Desactivar Lote" : "Activar Lote"}
              </Boton>
            </div>
          </div>

          {/* BLOQUE 3 */}
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 mt-8 pt-8 border-t border-slate-100">
            <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100">
              <dt className={labelClass}>Número de plantas</dt>
              <dd className="text-lg font-black text-slate-900">
                {lote.numero_plantas ?? "—"}
              </dd>
            </div>

            <div className="bg-slate-50/50 p-4 rounded-2xl border border-slate-100">
              <dt className={labelClass}>Superficie total</dt>
              <dd className="text-lg font-black text-slate-900">
                {lote.superficie_ha ?? "—"} ha
              </dd>
            </div>

            <div className="p-4">
              <dt className={labelClass}>Fecha de siembra</dt>
              <dd className="text-lg font-bold text-slate-700">
                {formatearFecha(lote.fecha_siembra)}
              </dd>
            </div>

            <div className="p-4">
              <dt className={labelClass}>Registro en sistema</dt>
              <dd className="text-lg font-bold text-slate-700">
                {formatearFecha(lote.created_at)}
              </dd>
            </div>
          </dl>
        </div>

        {/* BLOQUE 4 */}
        <ResumenTareas
          total={resumenTareas.total}
          porGrupo={{
            Pendientes: resumenTareas.pendientes,
            "En progreso": resumenTareas.en_progreso,
            Completadas: resumenTareas.completadas,
            Verificadas: resumenTareas.verificadas,
            Canceladas: resumenTareas.canceladas,
          }}
          filtroActivo={filtroEstado}
          setFiltro={setFiltroEstado}
        />

        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-black text-slate-400 uppercase tracking-[0.2em]">
              Historial de Labores
            </h3>
            <span className="text-[10px] font-bold text-slate-400 italic">
              Datos en tiempo real
            </span>
          </div>

          <TablaTareas tareas={tareas} onVerDetalle={irADetalleTarea} mostrarLote={false} />
        </div>

        {totalTareas > PAGE_SIZE && (
          <div className="mt-6 flex justify-between items-center border-t border-slate-100 pt-4">
            <Boton variante="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              Anterior
            </Boton>

            <span className="text-xs font-bold text-slate-400 uppercase">
              Página {page} de {totalPages}
            </span>

            <Boton variante="outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
              Siguiente
            </Boton>
          </div>
        )}
      </div>

      {/* ✅ Modal Editar */}
      <VentanaModal
        abierto={modalEditar}
        cerrar={() => setModalEditar(false)}
        titulo={null
        }
      >
        <FormularioLote
          lote={lote}
          fincas={[]} // no se usa en edición
          alCancelar={() => setModalEditar(false)}
          alGuardar={async () => {
            setModalEditar(false);
            await fetchLote();
          }}
        />
      </VentanaModal>

      {/* ✅ Confirmación bonita (si tu VentanaModal permite className para posición) */}
      {/* ✅ Confirmación (bonita, mismo estilo que tus formularios) */}
<VentanaModal
  abierto={confirmOpen}
  cerrar={() => (confirmLoading ? null : setConfirmOpen(false))}
  titulo={null}
>
  <div className="flex flex-col">
    {/* Header estilo pro */}
    <div className="px-4 sm:px-6 lg:px-8 py-4 border-b border-slate-200 flex items-start justify-between bg-slate-50/50">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
          <AlertTriangle size={22} strokeWidth={2.5} />
        </div>

        <div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 leading-tight">
            Confirmación
          </h2>
          <p className="text-xs sm:text-sm text-slate-500">
            {activar
              ? "Vas a reactivar este lote para que vuelva a operar en el sistema."
              : "Vas a desactivar este lote. No se mostrará en la lista principal."}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={() => (confirmLoading ? null : setConfirmOpen(false))}
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-slate-200 text-slate-400 hover:text-slate-600 transition-colors"
        aria-label="Cerrar"
        title="Cerrar"
        disabled={confirmLoading}
      >
        <X size={20} />
      </button>
    </div>

    {/* Body */}
    <div className="px-4 sm:px-6 lg:px-8 py-5 space-y-4">
      <p className="text-sm text-slate-700">
        {activar
          ? `¿Deseas activar el lote "${lote.nombre}"?`
          : `¿Deseas desactivar el lote "${lote.nombre}"?`}
      </p>

      <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
        <Boton
          variante="outline"
          type="button"
          onClick={() => setConfirmOpen(false)}
          disabled={confirmLoading}
        >
          Cancelar
        </Boton>

        <Boton
          type="button"
          cargando={confirmLoading}
          onClick={confirmarToggle}
          variante={activar ? "primario" : "ambar"}
        >
          {activar ? "Activar" : "Desactivar"}
        </Boton>
      </div>
    </div>
  </div>
</VentanaModal>

    </section>
  );
}
