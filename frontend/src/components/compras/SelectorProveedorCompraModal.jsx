import { useEffect, useState } from "react";
import { Loader2, Search, Truck, UserPlus, X } from "lucide-react";
import { listarProveedores } from "../../api/apiClient";
import useToast from "../../hooks/useToast";
import Input from "../ui/Input";
import Boton from "../ui/Boton";
import {
  Tabla,
  TablaCabecera,
  TablaHead,
  TablaCuerpo,
  TablaFila,
  TablaCelda,
  TablaVacia,
} from "../ui/Tabla";
import Paginador from "../ui/Paginador";
import FormularioProveedorRapido from "./FormularioProveedorRapido";

export default function SelectorProveedorCompraModal({
  abierto,
  onCancelar,
  onSeleccionar,
}) {
  const toast = useToast();
  const [vista, setVista] = useState("buscar");
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [proveedores, setProveedores] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [pagina, setPagina] = useState(1);
  const [totalPaginas, setTotalPaginas] = useState(1);
  const [totalRegistros, setTotalRegistros] = useState(0);

  useEffect(() => {
    if (!abierto) {
      setVista("buscar");
      setQ("");
      setDebouncedQ("");
      setProveedores([]);
      setCargando(false);
      setPagina(1);
      setTotalPaginas(1);
      setTotalRegistros(0);
    }
  }, [abierto]);

  useEffect(() => {
    if (!abierto || vista !== "buscar") return;
    setPagina(1);
  }, [abierto, q, vista]);

  useEffect(() => {
    if (!abierto || vista !== "buscar") return;

    const timeout = window.setTimeout(() => {
      setDebouncedQ(q);
    }, 350);

    return () => window.clearTimeout(timeout);
  }, [abierto, q, vista]);

  useEffect(() => {
    if (!abierto || vista !== "buscar") return;

    let active = true;
    const run = async () => {
      try {
        setCargando(true);
        const res = await listarProveedores({
          q: debouncedQ,
          activos: "true",
          page: pagina,
          pageSize: 30,
        });
        if (!active) return;
        const payload = res?.data || {};
        setProveedores(Array.isArray(payload?.data) ? payload.data : []);
        setTotalPaginas(Number(payload?.totalPages || 1));
        setTotalRegistros(Number(payload?.total || 0));
      } catch (error) {
        if (!active) return;
        toast.error(error?.response?.data?.message || "No se pudo cargar proveedores");
      } finally {
        if (active) setCargando(false);
      }
    };

    run();
    return () => {
      active = false;
    };
  }, [abierto, debouncedQ, pagina, toast, vista]);

  if (vista === "crear") {
    return (
      <FormularioProveedorRapido
        modo="crear"
        alCancelar={() => setVista("buscar")}
        alCreado={(proveedor) => {
          onSeleccionar?.(proveedor);
          setVista("buscar");
        }}
      />
    );
  }

  return (
    <div className="w-full">
      <div className="border-b border-slate-200 bg-slate-50/50 px-4 py-4 sm:px-6 lg:px-8">
        <div className="flex w-full items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <Truck size={22} strokeWidth={2.2} />
            </div>
            <div>
              <h2 className="text-lg font-bold leading-tight text-slate-900 sm:text-xl">
                Buscar proveedor
              </h2>
              <p className="text-xs text-slate-500 sm:text-sm">
                Selecciona un proveedor existente o registra uno nuevo.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancelar}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-200 hover:text-slate-600"
            aria-label="Cerrar"
            title="Cerrar"
          >
            <X size={20} />
          </button>
        </div>
      </div>

      <div className="w-full space-y-4 px-4 py-5 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div className="w-full md:max-w-md">
            <Input
              label="Buscar proveedor"
              placeholder="Nombre, RUC, correo..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
              icono={Search}
            />
          </div>

          <Boton type="button" onClick={() => setVista("crear")}>
            <UserPlus className="mr-2 h-4 w-4" />
            Agregar nuevo proveedor
          </Boton>
        </div>

        <div className="min-h-6">
          {cargando ? (
            <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Actualizando resultados...
            </div>
          ) : null}
        </div>

        <Tabla className="rounded-b-none">
          <TablaCabecera>
            <TablaHead className="w-20">ID</TablaHead>
            <TablaHead>Proveedor</TablaHead>
            <TablaHead>RUC</TablaHead>
            <TablaHead>Teléfono</TablaHead>
            <TablaHead align="right">Acción</TablaHead>
          </TablaCabecera>

          <TablaCuerpo>
            {proveedores.length === 0 ? (
              <TablaVacia mensaje="No hay proveedores para mostrar." colSpan={5} />
            ) : (
              proveedores.map((proveedor) => (
                <TablaFila key={proveedor.id}>
                  <TablaCelda className="font-mono text-xs text-slate-500">
                    {proveedor.id}
                  </TablaCelda>
                  <TablaCelda className="font-semibold text-slate-800">
                    {proveedor.nombre || "—"}
                  </TablaCelda>
                  <TablaCelda>{proveedor.ruc || "—"}</TablaCelda>
                  <TablaCelda>{proveedor.telefono || "—"}</TablaCelda>
                  <TablaCelda align="right">
                    <Boton type="button" onClick={() => onSeleccionar?.(proveedor)}>
                      Seleccionar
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
          totalRegistros={totalRegistros}
          onCambiarPagina={setPagina}
          mostrarSiempre
        />
      </div>
    </div>
  );
}
