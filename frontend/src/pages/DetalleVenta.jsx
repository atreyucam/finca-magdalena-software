import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useParams, useSearchParams } from "react-router-dom";
import {
  CircleOff,
  ReceiptText,
  Wallet,
} from "lucide-react";
import { cancelarVenta, obtenerVenta } from "../api/apiClient";
import useToast from "../hooks/useToast";
import useAuthStore from "../store/authStore";
import PageIntro from "../components/app/PageIntro";
import LinkVolver from "../components/ui/LinkVolver";
import Boton from "../components/ui/Boton";
import Badge from "../components/ui/Badge";
import VentanaModal from "../components/ui/VentanaModal";
import ModalLiquidacionVenta from "../components/ventas/ModalLiquidacionVenta";
import ModalPagoVenta from "../components/ventas/ModalPagoVenta";
import DetalleVentaContenido from "../components/ventas/DetalleVentaContenido";

function titleCaseLabel(value) {
  if (!value) return "—";
  const raw = String(value).trim().toLowerCase();
  if (!raw) return "—";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function estadoUi(value) {
  const raw = String(value || "").toUpperCase();
  if (raw === "LIQUIDADA") {
    return { label: "Liquidada", variante: "liquidada" };
  }
  if (raw === "PAGADA") {
    return { label: "Pagada", variante: "pagada" };
  }
  if (raw === "PENDIENTE") {
    return { label: "Pendiente", variante: "pendiente" };
  }
  if (raw === "CANCELADA") {
    return { label: "Cancelada", variante: "cancelada" };
  }
  return { label: titleCaseLabel(value), variante: String(value || "").toLowerCase() || "default" };
}

function modalTitle(title) {
  return <h3 className="text-2xl font-bold text-slate-900 leading-tight">{title}</h3>;
}

export default function DetalleVenta() {
  const { id } = useParams();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const role = useAuthStore((s) => s.getRole()) || "";
  const isOwner = role === "Propietario";

  const base = useMemo(
    () => `/${location.pathname.split("/")[1] || "owner"}`,
    [location.pathname]
  );

  const [cargando, setCargando] = useState(true);
  const [venta, setVenta] = useState(null);

  const [modalLiquidacionAbierto, setModalLiquidacionAbierto] = useState(false);
  const [modalPagoAbierto, setModalPagoAbierto] = useState(false);
  const [cancelando, setCancelando] = useState(false);

  const cargarVenta = useCallback(async () => {
    try {
      setCargando(true);
      const res = await obtenerVenta(id);
      setVenta(res?.data || null);
    } catch (error) {
      toast.error(error?.response?.data?.message || "No se pudo cargar el detalle de venta");
    } finally {
      setCargando(false);
    }
  }, [id, toast]);

  useEffect(() => {
    cargarVenta();
  }, [cargarVenta]);

  const limpiarAccionQuery = () => {
    const params = new URLSearchParams(searchParams);
    params.delete("accion");
    setSearchParams(params, { replace: true });
  };

  useEffect(() => {
    if (!venta || !isOwner) return;

    const accion = String(searchParams.get("accion") || "").toLowerCase();
    if (accion === "liquidar" && venta.estado === "PENDIENTE") {
      setModalLiquidacionAbierto(true);
    }
    if (accion === "pagar" && venta.estado === "LIQUIDADA") {
      setModalPagoAbierto(true);
    }
  }, [searchParams, venta, isOwner]);

  const estadoView = useMemo(() => estadoUi(venta?.estado), [venta?.estado]);

  const onVentaActualizada = (updatedVenta) => {
    setVenta(updatedVenta || null);
    setModalLiquidacionAbierto(false);
    setModalPagoAbierto(false);
    limpiarAccionQuery();
  };

  const onCancelarVenta = async () => {
    if (!venta?.id) return;
    const ok = window.confirm(`¿Seguro que quieres cancelar la venta ${venta.numero_factura}?`);
    if (!ok) return;

    try {
      setCancelando(true);
      const res = await cancelarVenta(venta.id);
      setVenta(res?.data || null);
      toast.success("Venta cancelada");
    } catch (error) {
      toast.error(error?.response?.data?.message || "No se pudo cancelar la venta");
    } finally {
      setCancelando(false);
    }
  };

  return (
    <section className="-mx-4 -mb-4 sm:-mx-6 sm:-mb-6 lg:-mx-8 lg:-mb-8 bg-slate-50 min-h-screen px-4 pb-4 sm:px-6 sm:pb-6 lg:px-8 lg:pb-8">
      <div className="mx-auto max-w-[1400px] rounded-3xl border border-slate-200 bg-white p-4 sm:p-6 lg:p-8 shadow-sm">
        <div className="mb-6">
          <LinkVolver to={`${base}/ventas`} label="Volver a ventas" />
        </div>

        {cargando ? (
          <div className="rounded-2xl border border-slate-200 p-8 text-center text-slate-500">
            Cargando detalle de venta...
          </div>
        ) : !venta ? (
          <div className="rounded-2xl border border-slate-200 p-8 text-center text-slate-500">
            No se encontró la venta solicitada.
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 lg:flex-row lg:items-start lg:justify-between">
              <div className="space-y-2">
                <PageIntro title="Detalle de venta" subtitle={null} />
                <div className="text-3xl font-bold text-slate-900 -mt-1">
                  Factura: <span>{venta.numero_factura}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-base">
                  <span className="font-medium text-slate-900">Registrado por:</span>
                  <span className="font-medium text-slate-700">{venta.creado_por?.nombre || "—"}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                <Badge variante={estadoView.variante}>{estadoView.label}</Badge>
                {isOwner && venta.estado === "PENDIENTE" && (
                  <Boton variante="ambar" onClick={() => setModalLiquidacionAbierto(true)}>
                    <ReceiptText className="mr-2 h-4 w-4" />
                    Registrar liquidación
                  </Boton>
                )}
                {isOwner && venta.estado === "LIQUIDADA" && (
                  <Boton variante="primario" onClick={() => setModalPagoAbierto(true)}>
                    <Wallet className="mr-2 h-4 w-4" />
                    Registrar pago
                  </Boton>
                )}
                {isOwner && ["PENDIENTE", "LIQUIDADA"].includes(String(venta.estado || "").toUpperCase()) && (
                  <Boton variante="outlinePeligro" onClick={onCancelarVenta} cargando={cancelando}>
                    <CircleOff className="mr-2 h-4 w-4" />
                    Cancelar venta
                  </Boton>
                )}
              </div>
            </div>

            <DetalleVentaContenido venta={venta} />

            {venta.observacion ? (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
                <span className="font-bold text-slate-900">Observación:</span>{" "}
                {venta.observacion}
              </div>
            ) : null}
          </div>
        )}
      </div>

      <VentanaModal
        abierto={modalLiquidacionAbierto}
        cerrar={() => {
          setModalLiquidacionAbierto(false);
          limpiarAccionQuery();
        }}
        titulo={modalTitle("Registrar liquidación")}
        descripcion="Fase 2: número de recibo, clases, kilos, precios y gavetas devueltas/útiles."
        maxWidthClass="sm:max-w-[min(1100px,calc(100vw-1rem))]"
      >
        <ModalLiquidacionVenta
          abierto={modalLiquidacionAbierto}
          venta={venta}
          onGuardado={onVentaActualizada}
          onCancelar={() => {
            setModalLiquidacionAbierto(false);
            limpiarAccionQuery();
          }}
        />
      </VentanaModal>

      <VentanaModal
        abierto={modalPagoAbierto}
        cerrar={() => {
          setModalPagoAbierto(false);
          limpiarAccionQuery();
        }}
        titulo={modalTitle("Registrar pago")}
        descripcion="Fase 3: forma de pago, fecha y observación."
        maxWidthClass="sm:max-w-[min(760px,calc(100vw-1rem))]"
      >
        <ModalPagoVenta
          abierto={modalPagoAbierto}
          venta={venta}
          onGuardado={onVentaActualizada}
          onCancelar={() => {
            setModalPagoAbierto(false);
            limpiarAccionQuery();
          }}
        />
      </VentanaModal>
    </section>
  );
}
