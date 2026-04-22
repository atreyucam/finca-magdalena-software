export function buildCompraDetalleUrl(base, compraId) {
  const safeBase = String(base || "/owner").replace(/\/+$/, "");
  const id = String(compraId ?? "").trim();

  if (!id) {
    return `${safeBase}/compras`;
  }

  const search = new URLSearchParams({ detalle: id });
  return `${safeBase}/compras?${search.toString()}`;
}
