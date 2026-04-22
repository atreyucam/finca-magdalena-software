export default function ModuloPreparacion({ titulo = "Modulo en preparacion", descripcion = "Esta seccion quedo preparada para la siguiente etapa." }) {
  return (
    <section className="-mx-4 -mb-4 sm:-mx-6 sm:-mb-6 lg:-mx-8 lg:-mb-8 bg-slate-50 min-h-screen px-4 pb-4 sm:px-6 sm:pb-6 lg:px-8 lg:pb-8">
      <div className="mx-auto max-w-[1400px] rounded-3xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
        <h1 className="text-2xl font-black text-slate-900 tracking-tight">{titulo}</h1>
        <p className="mt-2 text-slate-600 max-w-2xl">{descripcion}</p>
        <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-sm text-slate-500">
          Estructura de navegacion y rutas lista para implementacion funcional en etapa de Compras/Ventas.
        </div>
      </div>
    </section>
  );
}
