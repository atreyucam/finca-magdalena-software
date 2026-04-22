import { useEffect, useMemo, useState } from "react";
import { Box, Loader2, Plus, Search, X } from "lucide-react";
import { listarItemsInventario } from "../../api/apiClient";
import useToast from "../../hooks/useToast";
import Input from "../ui/Input";
import Select from "../ui/Select";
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
import FormularioItemRapidoCompra from "./FormularioItemRapidoCompra";

const CATEGORIAS = [
  { value: "all", label: "Todos los items" },
  { value: "Insumo", label: "Insumos" },
  { value: "Herramienta", label: "Herramientas" },
  { value: "Equipo", label: "Equipos" },
];

export default function SelectorItemCompraModal({
  abierto,
  onCancelar,
  onSeleccionar,
  unidades = [],
  selectedIds = [],
  currentItemId = "",
}) {
  const toast = useToast();
  const [vista, setVista] = useState("buscar");
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [categoria, setCategoria] = useState("all");
  const [items, setItems] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [pagina, setPagina] = useState(1);
  const [totalPaginas, setTotalPaginas] = useState(1);
  const [totalRegistros, setTotalRegistros] = useState(0);

  const selectedSet = useMemo(
    () =>
      new Set(
        (selectedIds || [])
          .map((id) => String(id || ""))
          .filter((id) => id && id !== String(currentItemId || ""))
      ),
    [currentItemId, selectedIds]
  );

  useEffect(() => {
    if (!abierto) {
      setVista("buscar");
      setQ("");
      setDebouncedQ("");
      setCategoria("all");
      setItems([]);
      setCargando(false);
      setPagina(1);
      setTotalPaginas(1);
      setTotalRegistros(0);
    }
  }, [abierto]);

  useEffect(() => {
    if (!abierto || vista !== "buscar") return;
    setPagina(1);
  }, [abierto, categoria, q, vista]);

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
        const res = await listarItemsInventario({
          q: debouncedQ,
          categoria,
          activos: "true",
          page: pagina,
          pageSize: 12,
          limit: 12,
        });
        if (!active) return;
        const payload = res?.data || {};
        const list = payload?.data || payload?.rows || payload?.items || [];
        setItems(Array.isArray(list) ? list : []);
        setTotalPaginas(Number(payload?.totalPages || 1));
        setTotalRegistros(Number(payload?.total || 0));
      } catch (error) {
        if (!active) return;
        toast.error(error?.response?.data?.message || "No se pudo cargar items");
      } finally {
        if (active) setCargando(false);
      }
    };

    run();
    return () => {
      active = false;
    };
  }, [abierto, categoria, debouncedQ, pagina, toast, vista]);

  if (vista === "crear") {
    return (
      <FormularioItemRapidoCompra
        unidades={unidades}
        categoriaInicial={categoria}
        alCancelar={() => setVista("buscar")}
        alCreado={(item) => {
          onSeleccionar?.(item);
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
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
              <Box size={22} strokeWidth={2.2} />
            </div>
            <div>
              <h2 className="text-lg font-bold leading-tight text-slate-900 sm:text-xl">
                Buscar item
              </h2>
              <p className="text-xs text-slate-500 sm:text-sm">
                Selecciona un item de inventario o créalo sin salir de la compra.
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
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_240px_auto] lg:items-end">
          <Input
            label="Buscar item"
            placeholder="Nombre del item..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            icono={Search}
          />

          <Select label="Tipo de item" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
            {CATEGORIAS.map((opcion) => (
              <option key={opcion.value} value={opcion.value}>
                {opcion.label}
              </option>
            ))}
          </Select>

          <Boton type="button" onClick={() => setVista("crear")}>
            <Plus className="mr-2 h-4 w-4" />
            Agregar nuevo item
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
            <TablaHead>Item</TablaHead>
            <TablaHead>Categoría</TablaHead>
            <TablaHead>Unidad</TablaHead>
            <TablaHead align="right">Stock</TablaHead>
            <TablaHead align="right">Acción</TablaHead>
          </TablaCabecera>

          <TablaCuerpo>
            {items.length === 0 ? (
              <TablaVacia mensaje="No hay items para mostrar." colSpan={6} />
            ) : (
              items.map((item) => {
                const disabled = selectedSet.has(String(item.id));
                return (
                  <TablaFila key={item.id}>
                    <TablaCelda className="font-mono text-xs text-slate-500">
                      {item.id}
                    </TablaCelda>
                    <TablaCelda className="font-semibold text-slate-800">
                      {item.nombre || "—"}
                    </TablaCelda>
                    <TablaCelda>{item.categoria || "—"}</TablaCelda>
                    <TablaCelda>{item.unidad || "—"}</TablaCelda>
                    <TablaCelda align="right">{item.stock_actual ?? "—"}</TablaCelda>
                    <TablaCelda align="right">
                      <Boton
                        type="button"
                        onClick={() => onSeleccionar?.(item)}
                        disabled={disabled}
                        variante={disabled ? "neutro" : "primario"}
                      >
                        {disabled ? "Ya agregado" : "Seleccionar"}
                      </Boton>
                    </TablaCelda>
                  </TablaFila>
                );
              })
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
