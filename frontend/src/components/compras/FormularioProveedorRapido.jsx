import { useEffect, useState } from "react";
import { Trash2, Truck, UserX, X } from "lucide-react";
import Input from "../ui/Input";
import Boton from "../ui/Boton";
import useToast from "../../hooks/useToast";
import VentanaModal from "../ui/VentanaModal";
import {
  crearProveedor,
  desactivarProveedor,
  editarProveedor,
  eliminarProveedor,
} from "../../api/apiClient";

function normalize(text) {
  return String(text ?? "").trim();
}

export default function FormularioProveedorRapido({
  alCancelar,
  alCreado,
  proveedor = null,
  modo = "crear",
}) {
  const toast = useToast();
  const [guardando, setGuardando] = useState(false);
  const [procesandoAccion, setProcesandoAccion] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [form, setForm] = useState({
    nombre: "",
    ruc: "",
    telefono: "",
    correo: "",
    direccion: "",
  });

  const esEdicion = modo === "editar" && proveedor?.id;
  const puedeEliminar = esEdicion && proveedor?.puede_eliminar;
  const puedeDesactivar = esEdicion && proveedor?.puede_desactivar;
  const accionDestructiva = puedeEliminar ? "eliminar" : puedeDesactivar ? "desactivar" : null;

  useEffect(() => {
    setForm({
      nombre: proveedor?.nombre || "",
      ruc: proveedor?.ruc || "",
      telefono: proveedor?.telefono || "",
      correo: proveedor?.correo || "",
      direccion: proveedor?.direccion || "",
    });
  }, [proveedor]);

  const onChange = (field) => (e) => {
    setForm((prev) => ({ ...prev, [field]: e.target.value }));
  };

  const submit = async (e) => {
    e.preventDefault();

    const nombre = normalize(form.nombre);
    if (!nombre) {
      toast.error("El nombre o razon social es obligatorio");
      return;
    }

    const payload = {
      nombre,
      ruc: normalize(form.ruc) || null,
      telefono: normalize(form.telefono) || null,
      correo: normalize(form.correo) || null,
      direccion: normalize(form.direccion) || null,
    };

    try {
      setGuardando(true);
      const res = esEdicion
        ? await editarProveedor(proveedor.id, payload)
        : await crearProveedor(payload);
      toast.success(esEdicion ? "Proveedor actualizado" : "Proveedor creado");
      alCreado?.(res?.data);
    } catch (error) {
      toast.error(
        error?.response?.data?.message ||
          (esEdicion ? "No se pudo actualizar el proveedor" : "No se pudo crear el proveedor")
      );
    } finally {
      setGuardando(false);
    }
  };

  const ejecutarAccionDestructiva = async () => {
    if (!esEdicion || !accionDestructiva) return;

    try {
      setProcesandoAccion(true);
      if (accionDestructiva === "eliminar") {
        await eliminarProveedor(proveedor.id);
        toast.success("Proveedor eliminado");
      } else {
        await desactivarProveedor(proveedor.id);
        toast.success("Proveedor desactivado");
      }
      setConfirmOpen(false);
      alCreado?.(null);
    } catch (error) {
      toast.error(
        error?.response?.data?.message ||
          (accionDestructiva === "eliminar"
            ? "No se pudo eliminar el proveedor"
            : "No se pudo desactivar el proveedor")
      );
    } finally {
      setProcesandoAccion(false);
    }
  };

  return (
    <>
      <div className="w-full flex flex-col">
        <div className="px-4 sm:px-6 lg:px-8 py-4 border-b border-slate-200 flex items-start justify-between bg-slate-50/50">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <Truck size={22} strokeWidth={2.3} />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 leading-tight">
                {esEdicion ? "Editar proveedor" : "Nuevo proveedor"}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500">
                {esEdicion
                  ? "Actualiza la información comercial del proveedor."
                  : "Crea el proveedor y quedará seleccionado automáticamente en la compra."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={alCancelar}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg hover:bg-slate-200 text-slate-400 hover:text-slate-600 transition-colors"
            aria-label="Cerrar"
            title="Cerrar"
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={submit} className="space-y-4 px-4 sm:px-6 lg:px-8 py-5">
          <Input
            label="Nombre o razon social *"
            value={form.nombre}
            onChange={onChange("nombre")}
            autoFocus
            required
          />

          <Input
            label="RUC / identificacion"
            value={form.ruc}
            onChange={onChange("ruc")}
            placeholder="Opcional"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Telefono"
              value={form.telefono}
              onChange={onChange("telefono")}
              placeholder="Opcional"
            />
            <Input
              label="Correo"
              type="email"
              value={form.correo}
              onChange={onChange("correo")}
              placeholder="Opcional"
            />
          </div>

          <Input
            label="Direccion"
            value={form.direccion}
            onChange={onChange("direccion")}
            placeholder="Opcional"
          />

          <div className="flex flex-col gap-3 pt-3 border-t border-slate-100 sm:flex-row sm:items-center sm:justify-between">
            <div>
              {accionDestructiva ? (
                <Boton
                  type="button"
                  variante="outlinePeligro"
                  onClick={() => setConfirmOpen(true)}
                  disabled={guardando || procesandoAccion}
                >
                  {accionDestructiva === "eliminar" ? (
                    <Trash2 className="mr-2 h-4 w-4" />
                  ) : (
                    <UserX className="mr-2 h-4 w-4" />
                  )}
                  {accionDestructiva === "eliminar" ? "Eliminar proveedor" : "Desactivar proveedor"}
                </Boton>
              ) : null}
            </div>

            <div className="flex justify-end gap-3">
              <Boton type="button" variante="fantasma" onClick={alCancelar} disabled={guardando || procesandoAccion}>
                Cancelar
              </Boton>
              <Boton tipo="submit" variante="primario" cargando={guardando}>
                {esEdicion ? "Guardar cambios" : "Crear proveedor"}
              </Boton>
            </div>
          </div>
        </form>
      </div>

      <VentanaModal
        abierto={confirmOpen}
        cerrar={() => (procesandoAccion ? null : setConfirmOpen(false))}
        titulo={accionDestructiva === "eliminar" ? "Eliminar proveedor" : "Desactivar proveedor"}
        descripcion={
          accionDestructiva === "eliminar"
            ? "Esta acción eliminará el proveedor de forma permanente porque no tiene facturas registradas."
            : "Este proveedor tiene facturas registradas y quedará inactivo para nuevos usos."
        }
        maxWidthClass="sm:max-w-[min(520px,calc(100vw-1rem))]"
      >
        <div className="space-y-5 px-4 py-5 sm:px-6">
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {accionDestructiva === "eliminar"
              ? "¿Seguro que quieres eliminar este proveedor?"
              : "¿Seguro que quieres desactivar este proveedor?"}
          </div>

          <div className="flex justify-end gap-3 border-t border-slate-100 pt-3">
            <Boton
              type="button"
              variante="fantasma"
              onClick={() => setConfirmOpen(false)}
              disabled={procesandoAccion}
            >
              Cancelar
            </Boton>
            <Boton
              type="button"
              variante="outlinePeligro"
              onClick={ejecutarAccionDestructiva}
              cargando={procesandoAccion}
            >
              {accionDestructiva === "eliminar" ? "Sí, eliminar" : "Sí, desactivar"}
            </Boton>
          </div>
        </div>
      </VentanaModal>
    </>
  );
}
