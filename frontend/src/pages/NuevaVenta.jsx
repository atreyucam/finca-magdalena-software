import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Plus, Search, Trash2, UserRound, XCircle } from "lucide-react";
import {
  crearEntregaVenta,
  listarLotes,
  obtenerDisponibilidadVentaLote,
} from "../api/apiClient";
import useToast from "../hooks/useToast";
import Input from "../components/ui/Input";
import Select from "../components/ui/Select";
import Boton from "../components/ui/Boton";
import LinkVolver from "../components/ui/LinkVolver";
import VentanaModal from "../components/ui/VentanaModal";
import SelectorClienteVentaModal from "../components/ventas/SelectorClienteVentaModal";

function todayYmd() {
  return new Date().toISOString().slice(0, 10);
}

export default function NuevaVenta() {
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();

  const base = useMemo(
    () => `/${location.pathname.split("/")[1] || "owner"}`,
    [location.pathname]
  );

  const [form, setForm] = useState({
    cliente_id: "",
    fecha_entrega: todayYmd(),
    tipo_venta: "EXPORTACION",
    observacion: "",
    origenes: [{ lote_id: "", gavetas_entregadas: "" }],
  });

  const [clienteSeleccionado, setClienteSeleccionado] = useState(null);

  const [lotes, setLotes] = useState([]);
  const [cargandoLotes, setCargandoLotes] = useState(false);

  const [disponibilidades, setDisponibilidades] = useState({});
  const [cargandoDisponibilidad, setCargandoDisponibilidad] = useState(false);

  const [guardando, setGuardando] = useState(false);
  const [modalClienteAbierto, setModalClienteAbierto] = useState(false);

  const origenes = useMemo(
    () => (Array.isArray(form.origenes) ? form.origenes : []),
    [form.origenes]
  );

  const totalGavetas = useMemo(
    () =>
      origenes.reduce((acc, row) => {
        const n = Number(row?.gavetas_entregadas || 0);
        return acc + (Number.isFinite(n) ? n : 0);
      }, 0),
    [origenes]
  );

  const origenesConLote = useMemo(
    () => origenes.filter((row) => row?.lote_id).map((row) => Number(row.lote_id)),
    [origenes]
  );

  useEffect(() => {
    let active = true;
    const run = async () => {
      try {
        setCargandoLotes(true);
        const res = await listarLotes();
        if (!active) return;
        const lista = Array.isArray(res?.data) ? res.data : [];
        setLotes(lista.filter((l) => String(l?.estado || "").toLowerCase() === "activo"));
      } catch (error) {
        if (!active) return;
        toast.error(error?.response?.data?.message || "No se pudo cargar lotes");
      } finally {
        if (active) setCargandoLotes(false);
      }
    };

    run();
    return () => {
      active = false;
    };
  }, [toast]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      const uniqueIds = Array.from(new Set(origenesConLote)).filter(Boolean);
      if (uniqueIds.length === 0) {
        setDisponibilidades({});
        return;
      }

      try {
        setCargandoDisponibilidad(true);
        const results = await Promise.all(
          uniqueIds.map(async (loteId) => {
            const res = await obtenerDisponibilidadVentaLote(loteId);
            return [String(loteId), res?.data || null];
          })
        );
        if (!active) return;
        setDisponibilidades(Object.fromEntries(results));
      } catch (error) {
        if (!active) return;
        setDisponibilidades({});
        toast.error(error?.response?.data?.message || "No se pudo cargar disponibilidad del lote");
      } finally {
        if (active) setCargandoDisponibilidad(false);
      }
    };

    run();
    return () => {
      active = false;
    };
  }, [origenesConLote, toast]);

  const onChange = (field) => (e) => {
    setForm((prev) => ({ ...prev, [field]: e.target.value }));
  };

  const onChangeOrigen = (index, field) => (e) => {
    const value = e.target.value;
    setForm((prev) => ({
      ...prev,
      origenes: prev.origenes.map((row, idx) =>
        idx === index ? { ...row, [field]: value } : row
      ),
    }));
  };

  const agregarOrigen = () => {
    setForm((prev) => ({
      ...prev,
      origenes: [...prev.origenes, { lote_id: "", gavetas_entregadas: "" }],
    }));
  };

  const quitarOrigen = (index) => {
    setForm((prev) => ({
      ...prev,
      origenes:
        prev.origenes.length <= 1
          ? [{ lote_id: "", gavetas_entregadas: "" }]
          : prev.origenes.filter((_, idx) => idx !== index),
    }));
  };

  const onClienteSeleccionado = (cliente) => {
    setModalClienteAbierto(false);
    if (cliente?.id) {
      setForm((prev) => ({ ...prev, cliente_id: String(cliente.id) }));
      setClienteSeleccionado(cliente);
    }
  };

  const submit = async (e) => {
    e.preventDefault();

    if (!form.cliente_id) {
      toast.error("Debes seleccionar un cliente");
      return;
    }

    if (origenes.length === 0) {
      toast.error("Debes registrar al menos un lote de origen");
      return;
    }

    const origenesPayload = origenes.map((row) => ({
      lote_id: Number(row.lote_id),
      gavetas_entregadas: Number(row.gavetas_entregadas),
    }));
    if (origenesPayload.some((row) => !Number.isInteger(row.lote_id) || row.lote_id <= 0)) {
      toast.error("Debes seleccionar un lote válido en cada origen");
      return;
    }
    if (origenesPayload.some((row) => !Number.isFinite(row.gavetas_entregadas) || row.gavetas_entregadas <= 0)) {
      toast.error("Cada origen debe tener gavetas entregadas mayores a 0");
      return;
    }
    if (new Set(origenesPayload.map((row) => row.lote_id)).size !== origenesPayload.length) {
      toast.error("No puedes repetir el mismo lote dentro de la venta");
      return;
    }

    const payload = {
      cliente_id: Number(form.cliente_id),
      fecha_entrega: form.fecha_entrega,
      tipo_venta: form.tipo_venta,
      origenes: origenesPayload,
      observacion: String(form.observacion || "").trim() || null,
    };

    try {
      setGuardando(true);
      const res = await crearEntregaVenta(payload);
      toast.success("Entrega registrada en estado PENDIENTE");
      navigate(`${base}/ventas`, {
        state: {
          openVentaId: res?.data?.id,
          modo: "detalle",
        },
      });
    } catch (error) {
      toast.error(error?.response?.data?.message || "No se pudo registrar la entrega");
    } finally {
      setGuardando(false);
    }
  };

  return (
    <section className="-mx-4 -mb-4 sm:-mx-6 sm:-mb-6 lg:-mx-8 lg:-mb-8 bg-slate-50 min-h-screen px-4 pb-4 sm:px-6 sm:pb-6 lg:px-8 lg:pb-8">
      <div className="mx-auto max-w-[1400px] rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 lg:p-8">
        <div className="mb-6">
          <LinkVolver to={`${base}/ventas`} label="Volver a ventas" />
        </div>

        <div className="mb-6 flex flex-col gap-2">
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Nueva venta</h1>
          <p className="text-slate-500 font-medium">
            Fase 1: registra la entrega al cliente, por lote y tipo de venta.
          </p>
        </div>

        <form onSubmit={submit} className="space-y-6">
          <div className="rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                Cliente seleccionado
              </p>

              <div className="mt-3 flex flex-col gap-3 lg:flex-row lg:items-center">
                <div className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-4 py-4">
                  <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    <UserRound className="h-4 w-4" />
                    Cliente
                  </div>
                  <div className="mt-1 truncate text-sm font-semibold text-slate-900">
                    {clienteSeleccionado?.nombre || "Aún no has seleccionado un cliente para esta venta."}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 lg:shrink-0">
                  <Boton type="button" variante="fantasma" onClick={() => setModalClienteAbierto(true)}>
                    <Search className="mr-2 h-4 w-4" />
                    Buscar cliente
                  </Boton>
                  <Boton
                    type="button"
                    variante="outlinePeligro"
                    disabled={!clienteSeleccionado}
                    onClick={() => {
                      setClienteSeleccionado(null);
                      setForm((prev) => ({ ...prev, cliente_id: "" }));
                    }}
                  >
                    <XCircle className="mr-2 h-4 w-4" />
                    Quitar cliente
                  </Boton>
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Fecha de entrega *"
              type="date"
              value={form.fecha_entrega}
              onChange={onChange("fecha_entrega")}
              required
            />

            <Select
              label="Tipo de venta *"
              value={form.tipo_venta}
              onChange={onChange("tipo_venta")}
              required
            >
              <option value="EXPORTACION">EXPORTACION</option>
              <option value="NACIONAL">NACIONAL</option>
            </Select>

            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Total de gavetas calculado
              </p>
              <p className="mt-1 text-2xl font-black text-slate-900">{totalGavetas || 0}</p>
            </div>
          </div>

          <Input
            label="Observación"
            value={form.observacion}
            onChange={onChange("observacion")}
            placeholder="Opcional"
          />

          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-wide font-bold text-slate-500">
                  Lotes de origen
                </p>
                <p className="text-sm text-slate-600">
                  La venta puede consolidar uno o varios lotes, pero todos deben respetar el mismo tipo de venta.
                </p>
              </div>
              <Boton type="button" variante="fantasma" onClick={agregarOrigen}>
                <Plus className="mr-2 h-4 w-4" />
                Agregar lote
              </Boton>
            </div>

            <div className="space-y-3">
              {origenes.map((row, index) => {
                const disponibilidad = disponibilidades[String(row.lote_id)]?.disponibilidad || null;
                const lote = lotes.find((item) => String(item.id) === String(row.lote_id));
                const disponibleRelevante = disponibilidad
                  ? form.tipo_venta === "EXPORTACION"
                    ? disponibilidad.exportacion_disponible
                    : disponibilidad.nacional_disponible
                  : null;

                return (
                  <div key={`${index}-${row.lote_id || "nuevo"}`} className="rounded-2xl border border-slate-200 bg-white p-4">
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_220px_auto] md:items-end">
                      <Select
                        label={`Lote origen ${index + 1} *`}
                        value={row.lote_id}
                        onChange={onChangeOrigen(index, "lote_id")}
                        disabled={cargandoLotes}
                        required
                      >
                        <option value="">Selecciona lote</option>
                        {lotes.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.nombre} {l?.finca?.nombre ? `- ${l.finca.nombre}` : ""}
                          </option>
                        ))}
                      </Select>

                      <Input
                        label="Gavetas entregadas *"
                        type="number"
                        min="1"
                        step="1"
                        value={row.gavetas_entregadas}
                        onChange={onChangeOrigen(index, "gavetas_entregadas")}
                        required
                      />

                      <Boton
                        type="button"
                        variante="outlinePeligro"
                        onClick={() => quitarOrigen(index)}
                        disabled={origenes.length === 1}
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        Quitar
                      </Boton>
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <CardMetrica
                        label="Exportación disponible"
                        value={disponibilidad?.exportacion_disponible ?? "—"}
                        emphasis={form.tipo_venta === "EXPORTACION"}
                      />
                      <CardMetrica
                        label="Nacional disponible"
                        value={disponibilidad?.nacional_disponible ?? "—"}
                        emphasis={form.tipo_venta === "NACIONAL"}
                      />
                      <CardMetrica
                        label="Disponible relevante"
                        value={disponibleRelevante ?? "—"}
                        emphasis={true}
                      />
                    </div>

                    <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                      {lote ? (
                        <>
                          Lote: <span className="font-semibold">{lote.nombre}</span>
                          {lote?.finca?.nombre ? (
                            <>
                              {" "}- Finca: <span className="font-semibold">{lote.finca.nombre}</span>
                            </>
                          ) : null}
                        </>
                      ) : (
                        "Selecciona un lote para visualizar disponibilidad."
                      )}
                      {cargandoDisponibilidad ? (
                        <span className="ml-2 text-slate-500">Calculando disponibilidad...</span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
            <Boton type="button" variante="fantasma" onClick={() => navigate(`${base}/ventas`)} disabled={guardando}>
              Cancelar
            </Boton>
            <Boton tipo="submit" variante="primario" cargando={guardando}>
              <Plus className="mr-2 h-4 w-4" />
              Registrar entrega
            </Boton>
          </div>
        </form>
      </div>

      <VentanaModal
        abierto={modalClienteAbierto}
        cerrar={() => setModalClienteAbierto(false)}
        maxWidthClass="sm:max-w-[min(1040px,calc(100vw-1rem))]"
      >
        <SelectorClienteVentaModal
          abierto={modalClienteAbierto}
          onCancelar={() => setModalClienteAbierto(false)}
          onSeleccionar={onClienteSeleccionado}
        />
      </VentanaModal>
    </section>
  );
}

function CardMetrica({ label, value, emphasis = false }) {
  return (
    <div className={`rounded-xl border px-3 py-2 ${emphasis ? "border-emerald-300 bg-emerald-50" : "border-slate-200 bg-white"}`}>
      <p className="text-[11px] uppercase tracking-wide font-bold text-slate-500">{label}</p>
      <p className={`text-xl font-black ${emphasis ? "text-emerald-700" : "text-slate-800"}`}>{value ?? 0}</p>
    </div>
  );
}
