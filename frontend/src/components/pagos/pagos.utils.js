export const METODOS_PAGO = [
  { value: "Efectivo", label: "Efectivo" },
  { value: "Transferencia", label: "Transferencia" },
  { value: "Cheque", label: "Cheque" },
  { value: "Otro", label: "Otro" },
];

export function getAjustePrincipal(ajustes) {
  if (!Array.isArray(ajustes) || ajustes.length === 0) {
    return { monto: 0, motivo: "" };
  }

  const ajuste = ajustes[0] || {};
  return {
    monto: Number(ajuste.monto || 0),
    motivo: ajuste.motivo || "",
  };
}

export function calcularTotalPago(base, ajuste) {
  return Math.max(0, Number(base || 0) + Number(ajuste || 0));
}

export function construirPatchPago({ base, ajuste, motivo, metodo_pago, metodo_pago_otro }) {
  const ajusteNormalizado = Number(ajuste || 0);
  const ajustes =
    ajusteNormalizado !== 0
      ? [
          {
            monto: ajusteNormalizado,
            motivo: String(motivo || "").trim(),
          },
        ]
      : [];

  const total = calcularTotalPago(base, ajusteNormalizado);

  return {
    monto_base: Number(base || 0),
    ajustes,
    ajuste_principal: {
      monto: ajusteNormalizado,
      motivo: String(motivo || "").trim(),
    },
    metodo_pago,
    metodo_pago_otro: metodo_pago === "Otro" ? String(metodo_pago_otro || "").trim() : null,
    monto_total: total,
    pago_completo: isDetallePagoCompleto({
      monto_base: Number(base || 0),
      monto_total: total,
      metodo_pago,
      metodo_pago_otro,
      excluido: false,
    }),
  };
}

export function mergeDetallePago(detalle, pendiente = null) {
  if (!detalle) return null;

  const merged = {
    ...detalle,
    ...(pendiente || {}),
  };

  const ajustePrincipal = pendiente?.ajuste_principal || detalle.ajuste_principal || getAjustePrincipal(merged.ajustes);
  const montoBase = Number(merged.monto_base || 0);
  const totalCalculado = calcularTotalPago(montoBase, ajustePrincipal.monto);

  return {
    ...merged,
    ajuste_principal: ajustePrincipal,
    monto_base: montoBase,
    monto_total: Number(merged.monto_total ?? totalCalculado),
    pago_completo: isDetallePagoCompleto({
      ...merged,
      ajuste_principal: ajustePrincipal,
      monto_base: montoBase,
      monto_total: Number(merged.monto_total ?? totalCalculado),
    }),
  };
}

export function isDetallePagoCompleto(detalle) {
  if (!detalle || detalle.excluido) return false;

  const montoBase = Number(detalle.monto_base || 0);
  const total = Number(detalle.monto_total ?? calcularTotalPago(montoBase, detalle.ajuste_principal?.monto || 0));
  const metodoPago = String(detalle.metodo_pago || "").trim();
  const metodoPagoOtro = String(detalle.metodo_pago_otro || "").trim();

  if (!Number.isFinite(montoBase) || montoBase <= 0) return false;
  if (!Number.isFinite(total) || total <= 0) return false;
  if (!metodoPago) return false;
  if (metodoPago === "Otro" && !metodoPagoOtro) return false;

  return true;
}

export function getEstadoFilaPago(detalle) {
  if (!detalle) return "pendiente";
  if (detalle.excluido) return "excluido";
  return isDetallePagoCompleto(detalle) ? "completo" : "pendiente";
}

export function getMetodoPagoLabel(detalle) {
  if (!detalle?.metodo_pago) return "Pendiente";
  if (detalle.metodo_pago === "Otro" && detalle.metodo_pago_otro) {
    return `${detalle.metodo_pago} · ${detalle.metodo_pago_otro}`;
  }
  return detalle.metodo_pago;
}
