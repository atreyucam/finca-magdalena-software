import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Eye, Pencil, Search, Truck } from "lucide-react";
import { listarProveedores, obtenerProveedor } from "../api/apiClient";
import useListado from "../hooks/useListado";
import useToast from "../hooks/useToast";
import PageIntro from "../components/app/PageIntro";
import Input from "../components/ui/Input";
import Boton from "../components/ui/Boton";
import Paginador from "../components/ui/Paginador";
import VentanaModal from "../components/ui/VentanaModal";
import FormularioProveedorRapido from "../components/compras/FormularioProveedorRapido";
import {
  Tabla,
  TablaCabecera,
  TablaHead,
  TablaCuerpo,
  TablaFila,
  TablaCelda,
  TablaVacia,
} from "../components/ui/Tabla";

export default function ProveedoresCompras() {
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const [modalProveedorAbierto, setModalProveedorAbierto] = useState(false);
  const [modoModal, setModoModal] = useState("crear");
  const [proveedorSeleccionado, setProveedorSeleccionado] = useState(null);
  const [cargandoModal, setCargandoModal] = useState(false);
  const base = useMemo(
    () => `/${location.pathname.split("/")[1] || "owner"}`,
    [location.pathname]
  );

  const {
    datos: proveedores,
    cargando,
    pagina,
    setPagina,
    totalPaginas,
    totalRegistros,
    filtros,
    actualizarFiltro,
    recargar,
  } = useListado(listarProveedores, {
    q: "",
    pageSize: 15,
  });

  const lista = Array.isArray(proveedores) ? proveedores : [];

  const abrirCrearProveedor = () => {
    setModoModal("crear");
    setProveedorSeleccionado(null);
    setModalProveedorAbierto(true);
  };

  const abrirEditarProveedor = async (id) => {
    try {
      setCargandoModal(true);
      setModoModal("editar");
      setModalProveedorAbierto(true);
      const res = await obtenerProveedor(id);
      setProveedorSeleccionado(res?.data || res);
    } catch (error) {
      setModalProveedorAbierto(false);
      setProveedorSeleccionado(null);
      toast.error(error?.response?.data?.message || "No se pudo cargar el proveedor");
    } finally {
      setCargandoModal(false);
    }
  };

  const onProveedorGuardado = async () => {
    setModalProveedorAbierto(false);
    setProveedorSeleccionado(null);
    await recargar();
  };

  return (
    <section className="-mx-4 -mb-4 min-h-screen bg-slate-50 px-4 pb-4 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6 lg:-mx-8 lg:-mb-8 lg:px-8 lg:pb-8">
      <div className="mx-auto max-w-[1400px] rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6 lg:p-8">
        <div className="mb-6 flex flex-col gap-3">
          <PageIntro
            title="Proveedores"
            subtitle="Registro de proveedores vinculados al flujo de compras."
            actions={
              <Boton type="button" onClick={abrirCrearProveedor}>
                <Truck className="mr-2 h-4 w-4" />
                Agregar proveedor
              </Boton>
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-3 mb-6 md:grid-cols-[minmax(0,440px)]">
          <Input
            icono={Search}
            label="Buscar"
            placeholder="Nombre, RUC, teléfono..."
            value={filtros.q}
            onChange={(e) => actualizarFiltro("q", e.target.value)}
          />
        </div>

        <Tabla>
          <TablaCabecera>
            <TablaHead className="w-20">ID</TablaHead>
            <TablaHead>Nombre</TablaHead>
            <TablaHead>RUC</TablaHead>
            <TablaHead>Teléfono</TablaHead>
            <TablaHead>Dirección</TablaHead>
            <TablaHead align="right">Acciones</TablaHead>
          </TablaCabecera>

          <TablaCuerpo>
            {cargando ? (
              [...Array(6)].map((_, idx) => (
                <TablaFila key={idx}>
                  <TablaCelda colSpan={6} className="py-6">
                    <div className="h-4 animate-pulse rounded bg-slate-100" />
                  </TablaCelda>
                </TablaFila>
              ))
            ) : lista.length === 0 ? (
              <TablaVacia mensaje="No hay proveedores registrados." colSpan={6} />
            ) : (
              lista.map((proveedor) => (
                <TablaFila key={proveedor.id}>
                  <TablaCelda className="font-mono text-xs text-slate-500">
                    {proveedor.id}
                  </TablaCelda>
                  <TablaCelda className="font-semibold text-slate-800">
                    {proveedor.nombre || "—"}
                  </TablaCelda>
                  <TablaCelda>{proveedor.ruc || "—"}</TablaCelda>
                  <TablaCelda>{proveedor.telefono || "—"}</TablaCelda>
                  <TablaCelda className="max-w-[320px] truncate" nowrap={false}>
                    {proveedor.direccion || "—"}
                  </TablaCelda>
                  <TablaCelda align="right">
                    <div className="flex justify-end gap-2">
                      <Boton
                        variante="fantasma"
                        className="!px-3 !py-1.5 text-xs border-slate-200"
                        onClick={() => navigate(`${base}/compras/proveedores/${proveedor.id}`)}
                      >
                        <Eye size={14} className="mr-1.5" />
                        Ver
                      </Boton>
                      <Boton
                        variante="fantasma"
                        className="!px-3 !py-1.5 text-xs border-slate-200"
                        onClick={() => abrirEditarProveedor(proveedor.id)}
                      >
                        <Pencil size={14} className="mr-1.5" />
                        Editar
                      </Boton>
                    </div>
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
          mostrarSiempre={true}
        />

        <VentanaModal
          abierto={modalProveedorAbierto}
          cerrar={() => {
            setModalProveedorAbierto(false);
            setProveedorSeleccionado(null);
            setCargandoModal(false);
          }}
          maxWidthClass="sm:max-w-[min(840px,calc(100vw-1rem))]"
        >
          {cargandoModal ? (
            <div className="flex justify-center py-16">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-emerald-500 border-t-transparent" />
            </div>
          ) : (
            <FormularioProveedorRapido
              modo={modoModal}
              proveedor={proveedorSeleccionado}
              alCancelar={() => {
                setModalProveedorAbierto(false);
                setProveedorSeleccionado(null);
                setCargandoModal(false);
              }}
              alCreado={onProveedorGuardado}
            />
          )}
        </VentanaModal>
      </div>
    </section>
  );
}
