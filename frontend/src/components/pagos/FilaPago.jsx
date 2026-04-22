import { Ban, CheckCircle2, Eye, PencilLine, ReceiptText } from "lucide-react";
import { TablaFila, TablaCelda } from "../ui/Tabla";
import Boton from "../ui/Boton";
import Badge from "../ui/Badge";
import { getEstadoFilaPago, getMetodoPagoLabel, mergeDetallePago } from "./pagos.utils";

function getCargoBadgeColor(detalle) {
  const cargo = String(detalle?.cargo || "").toLowerCase();
  const trabajadorTipo = String(detalle?.trabajador?.tipo || detalle?.tipo || "").toLowerCase();

  if (cargo.includes("técnico") || cargo.includes("tecnico")) return "azul";
  if (trabajadorTipo.includes("fijo")) return "verde";
  if (trabajadorTipo.includes("espor")) return "ambar";
  return "gris";
}

function getRowClass(estadoFila) {
  if (estadoFila === "excluido") return "!bg-slate-50 text-slate-400 hover:!bg-slate-50";
  if (estadoFila === "completo") return "!bg-emerald-50/80 hover:!bg-emerald-50";
  return "!bg-amber-50/80 hover:!bg-amber-50";
}

export default function FilaPago({
  detalle,
  esBorrador,
  onToggleExcluir,
  onAbrirModal,
  onRecibo,
  pendientes = {},
}) {
  const merged = mergeDetallePago(detalle, pendientes?.[detalle.id]);
  const estadoFila = getEstadoFilaPago(merged);
  const diasTexto = Array.isArray(merged.dias) ? merged.dias.join(", ") : "-";
  const ajuste = Number(merged.ajuste_principal?.monto || 0);
  const motivo = merged.ajuste_principal?.motivo || "—";

  return (
    <TablaFila className={getRowClass(estadoFila)}>
      <TablaCelda>
        <div className="font-bold text-slate-900 truncate max-w-[220px]" title={merged.trabajador?.nombre || "-"}>
          {merged.trabajador?.nombre || "-"}
        </div>
        <div className="text-xs text-slate-500 font-mono">{merged.trabajador?.cedula || "-"}</div>
        {merged.excluido ? (
          <div className="mt-1">
            <Badge color="gris" size="sm">
              Excluido
            </Badge>
          </div>
        ) : null}
      </TablaCelda>

      <TablaCelda>
        <Badge color={getCargoBadgeColor(merged)}>{merged.cargo || "Trabajador"}</Badge>
      </TablaCelda>

      <TablaCelda align="right">
        <div className="font-semibold text-slate-900">{merged.dias_laborados || 0}</div>
        <div className="text-[10px] text-slate-500 max-w-[100px] truncate ml-auto" title={diasTexto}>
          {diasTexto}
        </div>
      </TablaCelda>

      <TablaCelda align="right">
        <span className="font-semibold text-slate-900">{merged.tareas_completadas || 0}</span>
      </TablaCelda>

      <TablaCelda align="right">
        <span className="font-semibold text-slate-900">${Number(merged.monto_base || 0).toFixed(2)}</span>
      </TablaCelda>

      <TablaCelda align="right">
        <span
          className={
            ajuste > 0
              ? "font-semibold text-emerald-700"
              : ajuste < 0
                ? "font-semibold text-rose-700"
                : "text-slate-400"
          }
        >
          {ajuste > 0 ? "+" : ""}
          {ajuste.toFixed(2)}
        </span>
      </TablaCelda>

      <TablaCelda nowrap={false}>
        <span className="text-xs text-slate-600">{motivo}</span>
      </TablaCelda>

      <TablaCelda nowrap={false}>
        <span className="text-sm text-slate-700">{getMetodoPagoLabel(merged)}</span>
      </TablaCelda>

      <TablaCelda align="right">
        <span className="font-bold text-slate-900">${Number(merged.monto_total || 0).toFixed(2)}</span>
      </TablaCelda>

      <TablaCelda align="right">
        <div className="flex items-center justify-end gap-2 whitespace-nowrap">
          {esBorrador ? (
            <>
              <Boton
                variante={estadoFila === "completo" ? "outlineExito" : "outlineAlerta"}
                className="h-9 w-9 !p-0"
                onClick={() => onAbrirModal(detalle.id)}
                title={estadoFila === "completo" ? "Editar pago" : "Configurar pago"}
              >
                <PencilLine size={15} />
              </Boton>

              <Boton
                variante={merged.excluido ? "outlineExito" : "outlinePeligro"}
                className="h-9 w-9 !p-0"
                onClick={() => onToggleExcluir(detalle.id, !merged.excluido)}
                title={merged.excluido ? "Incluir trabajador" : "Excluir trabajador"}
              >
                {merged.excluido ? (
                  <CheckCircle2 size={15} />
                ) : (
                  <Ban size={15} />
                )}
              </Boton>
            </>
          ) : (
            <Boton
              variante="fantasma"
              className="h-9 w-9 !p-0"
              onClick={() => onRecibo(detalle.id)}
              title="Descargar recibo"
            >
              <ReceiptText size={15} />
            </Boton>
          )}

          {!esBorrador ? (
            <Boton
              variante="fantasma"
              className="h-9 w-9 !p-0"
              onClick={() => onAbrirModal(detalle.id)}
              title="Ver detalle"
            >
              <Eye size={16} />
            </Boton>
          ) : null}
        </div>
      </TablaCelda>
    </TablaFila>
  );
}
