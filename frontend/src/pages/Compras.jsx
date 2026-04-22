import { useMemo } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Eye, Plus, Search } from "lucide-react";
import { listarCompras } from "../api/apiClient";
import useListado from "../hooks/useListado";
import PageIntro from "../components/app/PageIntro";
import DetalleCompraContenido from "../components/compras/DetalleCompraContenido";
import Input from "../components/ui/Input";
import Boton from "../components/ui/Boton";
import Badge from "../components/ui/Badge";
import Paginador from "../components/ui/Paginador";
import VentanaModal from "../components/ui/VentanaModal";
import {
  Tabla,
  TablaCabecera,
  TablaHead,
  TablaCuerpo,
  TablaFila,
  TablaCelda,
  TablaVacia,
} from "../components/ui/Tabla";
import { buildCompraDetalleUrl } from "../utils/compras";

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
  return d.toLocaleDateString("es-EC");
}

export default function Compras() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const base = useMemo(
    () => `/${location.pathname.split("/")[1] || "owner"}`,
    [location.pathname]
  );
  const {
    datos: compras,
    cargando,
    pagina,
    setPagina,
    totalPaginas,
    totalRegistros,
    filtros,
    actualizarFiltro,
  } = useListado(listarCompras, {
    q: "",
    desde: "",
    hasta: "",
    pageSize: 15,
  });

  const lista = useMemo(() => (Array.isArray(compras) ? compras : []), [compras]);
  const detalleCompraId = searchParams.get("detalle");

  const abrirDetalleCompra = (compraId) => {
    navigate(buildCompraDetalleUrl(base, compraId));
  };

  const cerrarDetalleCompra = () => {
    const nextSearch = new URLSearchParams(searchParams);
    nextSearch.delete("detalle");
    setSearchParams(nextSearch, { replace: true });
  };

  return (
    <>
      <section className="-mx-4 -mb-4 min-h-screen bg-slate-50 px-4 pb-4 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6 lg:-mx-8 lg:-mb-8 lg:px-8 lg:pb-8">
        <div className="mx-auto max-w-[1400px] rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 lg:p-8">
          <PageIntro
            title="Compras"
            subtitle="Registro formal de entradas de stock por factura."
            className="mb-6"
            actions={
              <Boton onClick={() => navigate(`${base}/compras/nueva`)} icono={Plus}>
                Nueva compra
              </Boton>
            }
          />

          <div className="mb-6 grid grid-cols-1 gap-3 md:grid-cols-3">
            <Input
              icono={Search}
              label="Buscar"
              placeholder="Factura o proveedor..."
              value={filtros.q}
              onChange={(e) => actualizarFiltro("q", e.target.value)}
            />
            <Input
              label="Desde"
              type="date"
              value={filtros.desde}
              onChange={(e) => actualizarFiltro("desde", e.target.value)}
            />
            <Input
              label="Hasta"
              type="date"
              value={filtros.hasta}
              onChange={(e) => actualizarFiltro("hasta", e.target.value)}
            />
          </div>

          <Tabla>
            <TablaCabecera>
              <TablaHead className="w-16">N°</TablaHead>
              <TablaHead>Factura</TablaHead>
              <TablaHead>Fecha</TablaHead>
              <TablaHead>Proveedor</TablaHead>
              <TablaHead align="right">Total</TablaHead>
              <TablaHead align="center">Estado</TablaHead>
              <TablaHead align="right">Acciones</TablaHead>
            </TablaCabecera>

            <TablaCuerpo>
              {cargando ? (
                [...Array(6)].map((_, i) => (
                  <TablaFila key={i}>
                    <TablaCelda colSpan={7} className="py-6">
                      <div className="h-4 animate-pulse rounded bg-slate-100" />
                    </TablaCelda>
                  </TablaFila>
                ))
              ) : lista.length === 0 ? (
                <TablaVacia mensaje="No hay compras registradas." colSpan={7} />
              ) : (
                lista.map((c, idx) => (
                  <TablaFila key={c.id}>
                    <TablaCelda className="font-mono text-xs text-slate-500">
                      {(pagina - 1) * 15 + idx + 1}
                    </TablaCelda>
                    <TablaCelda className="font-semibold text-slate-800">
                      {c.numero_factura}
                    </TablaCelda>
                    <TablaCelda>{fmtDate(c.fecha_compra)}</TablaCelda>
                    <TablaCelda>{c.proveedor?.nombre || "—"}</TablaCelda>
                    <TablaCelda align="right" className="font-mono font-bold text-slate-900">
                      {fmtMoney(c.total)}
                    </TablaCelda>
                    <TablaCelda align="center">
                      <Badge variante="confirmada">{c.estado}</Badge>
                    </TablaCelda>
                    <TablaCelda align="right">
                      <Boton
                        variante="fantasma"
                        className="!px-3 !py-1.5 text-xs border-slate-200"
                        onClick={() => abrirDetalleCompra(c.id)}
                      >
                        <Eye size={14} className="mr-1.5" />
                        Ver detalle
                      </Boton>
                    </TablaCelda>
                  </TablaFila>
                ))
              )}
            </TablaCuerpo>
          </Tabla>

          <Paginador
            paginaActual={pagina}
            totalPaginas={totalPaginas}
            onCambiarPagina={setPagina}
            totalRegistros={totalRegistros}
            mostrarSiempre
          />
        </div>
      </section>

      <VentanaModal
        abierto={Boolean(detalleCompraId)}
        cerrar={cerrarDetalleCompra}
        maxWidthClass="sm:max-w-[min(1400px,calc(100vw-1rem))]"
      >
        {detalleCompraId ? (
          <DetalleCompraContenido
            compraId={detalleCompraId}
            onClose={cerrarDetalleCompra}
          />
        ) : null}
      </VentanaModal>
    </>
  );
}
