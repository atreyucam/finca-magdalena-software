# Auditoría y funcionamiento del módulo de ventas v2

## Objetivo del módulo

El módulo de ventas administra el flujo comercial de una venta en **3 fases**:

1. **Entrega**: se registra que una cantidad de gavetas de un lote fue entregada a un cliente.
2. **Liquidación**: se registran recibo, clasificación comercial, kilos, precios, devoluciones y total de la venta.
3. **Pago**: se registra la forma de pago y se cierra la venta como pagada.

El diseño actual separa claramente la operación comercial en esos tres momentos. Una venta **nace en estado `PENDIENTE`**, luego pasa a **`LIQUIDADA`** y finalmente a **`PAGADA`**.

## Dónde vive el flujo

### Backend

- `backend/src/modules/ventas/ventas.routes.js`
- `backend/src/modules/ventas/ventas.controller.js`
- `backend/src/modules/ventas/ventas.service.js`
- `backend/src/db/models/venta.js`
- `backend/src/db/models/ventaDetalle.js`
- `backend/src/db/index.js`

### Frontend

- `frontend/src/pages/Ventas.jsx`
- `frontend/src/pages/NuevaVenta.jsx`
- `frontend/src/pages/DetalleVenta.jsx`
- `frontend/src/components/ventas/ModalLiquidacionVenta.jsx`
- `frontend/src/components/ventas/ModalPagoVenta.jsx`
- `frontend/src/components/ventas/SelectorClienteVentaModal.jsx`
- `frontend/src/components/ventas/FormularioClienteRapido.jsx`
- `frontend/src/api/apiClient.js`

### Pruebas y reporte

- `backend/src/test/stabilization/ventas.v1.test.js`
- `backend/src/modules/reportes/ventas/reportes.ventas.service.js`

## Modelo de datos

### Tabla `ventas`

La entidad principal guarda:

- `numero_factura`: consecutivo automático con formato `VTA-000001`.
- `cliente_id`
- `lote_id`
- `tipo_venta`: `EXPORTACION` o `NACIONAL`.
- `gavetas_entregadas`
- `gavetas_devueltas`
- `gavetas_utiles`
- `numero_recibo`
- `subtotal`
- `total`
- `estado`: `PENDIENTE`, `LIQUIDADA`, `PAGADA`, `CANCELADA`
- `forma_pago`
- `fecha_entrega`
- `fecha_liquidacion`
- `fecha_pago`
- `observacion`
- `observacion_pago`
- `reclasificacion_destino`
- `reclasificacion_gavetas`
- auditoría de usuario: `creado_por`, `liquidado_por`, `pagado_por`

### Tabla `venta_detalles`

Cada liquidación genera detalle por clase:

- `venta_id`
- `clase`
- `peso_kg`
- `precio_unitario`
- `subtotal`

Cada venta puede tener múltiples detalles, pero **una clase no puede repetirse dentro de la misma venta**.

## Roles y permisos

### Quién puede ver

- `Propietario`
- `Tecnico`

### Quién puede registrar entrega

- `Propietario`
- `Tecnico`

### Quién puede liquidar o pagar

- solo `Propietario`

## Endpoints reales

- `GET /ventas`
- `GET /ventas/:id`
- `GET /ventas/disponibilidad/lote/:loteId`
- `POST /ventas`
- `PATCH /ventas/:id/liquidacion`
- `PATCH /ventas/:id/pago`

Las operaciones de escritura tienen rate limit por usuario.

## Cómo funciona de principio a fin

## Fase 0. Preparación comercial

Antes de vender, el usuario necesita:

- un **cliente activo**
- un **lote activo**
- una **producción clasificada en cosecha**

El módulo no maneja producción primaria directamente. La disponibilidad comercial se calcula desde tareas de cosecha cerradas o verificadas, usando la clasificación almacenada en `tarea.detalles`.

## Fase 1. Cálculo de disponibilidad por lote

Cuando en frontend se selecciona un lote en `NuevaVenta`, se llama:

- `GET /ventas/disponibilidad/lote/:loteId`

El backend calcula la disponibilidad así:

### Producción inicial

Busca tareas del lote con:

- actividad `cosecha`
- estado `Completada` o `Verificada`

De ahí suma:

- `exportacion`
- `nacional`
- `rechazo`

### Ajustes comerciales por ventas ya registradas

Luego toma ventas del mismo lote y descuenta o reclasifica:

- resta entregas de exportación en estados `PENDIENTE`, `LIQUIDADA`, `PAGADA`
- resta entregas nacionales en estados `PENDIENTE`, `LIQUIDADA`, `PAGADA`
- suma a nacional las devoluciones de ventas de exportación ya liquidadas o pagadas
- suma a rechazo las devoluciones de ventas nacionales ya liquidadas o pagadas

### Fórmulas reales

- `exportacion_disponible = exportacion_inicial - entregas_exportacion`
- `nacional_disponible = nacional_inicial + devolucion_exportacion_a_nacional - entregas_nacional`
- `rechazo_acumulado = rechazo_inicial_cosecha + devolucion_nacional_a_rechazo`

### Implicación importante

El sistema **no descuenta inventario físico** al vender. En ventas se trabaja con **disponibilidad comercial calculada**, no con `inventario.service.js`.

## Fase 2. Registro de entrega

Pantalla:

- `frontend/src/pages/NuevaVenta.jsx`

El usuario:

1. selecciona o crea cliente
2. selecciona lote
3. elige `EXPORTACION` o `NACIONAL`
4. ingresa fecha de entrega
5. ingresa gavetas entregadas
6. opcionalmente deja observación
7. guarda

El frontend envía:

```json
{
  "cliente_id": 12,
  "fecha_entrega": "2026-03-30",
  "lote_id": 7,
  "tipo_venta": "EXPORTACION",
  "gavetas_entregadas": 18,
  "observacion": "Salida para cliente exportador"
}
```

### Validaciones backend en la entrega

- cliente debe existir y estar activo
- lote debe existir y estar activo
- tipo de venta debe ser `EXPORTACION` o `NACIONAL`
- gavetas entregadas debe ser mayor a 0
- no puede exceder la disponibilidad del lote para ese tipo

### Efectos al guardar

- genera `numero_factura` secuencial
- crea venta con:
  - `estado = PENDIENTE`
  - `subtotal = 0`
  - `total = 0`
  - sin recibo
  - sin pago
  - sin detalles
- guarda `creado_por`
- emite notificación `VENTA_ENTREGADA`

### Qué significa `PENDIENTE`

Significa que la entrega ya existe comercialmente, pero la venta todavía **no está liquidada**. En este punto aún no hay kilos valorizados ni total final.

## Fase 3. Liquidación de la venta

Pantalla:

- `frontend/src/components/ventas/ModalLiquidacionVenta.jsx`

Se abre desde el detalle de venta o desde la tabla cuando la venta está `PENDIENTE`.

El usuario registra:

- `numero_recibo`
- `gavetas_devueltas`
- `gavetas_utiles`
- detalle por clases

### Clases permitidas por tipo

Para `EXPORTACION`:

- `grande`
- `pequena`

Para `NACIONAL`:

- `primera`
- `segunda`
- `tercera`
- `cuarta`
- `quinta`

### Estructura enviada

```json
{
  "numero_recibo": "REC-501",
  "gavetas_devueltas": 2,
  "gavetas_utiles": 16,
  "detalles": [
    { "clase": "grande", "peso_kg": 240.5, "precio_unitario": 1.9 },
    { "clase": "pequena", "peso_kg": 38.2, "precio_unitario": 1.1 }
  ]
}
```

### Validaciones backend en liquidación

- solo el propietario puede liquidar
- la venta debe existir
- la venta debe estar en `PENDIENTE`
- `numero_recibo` es obligatorio
- `numero_recibo` no puede repetirse en otra venta
- debe existir al menos un detalle válido
- las clases deben pertenecer al tipo de venta
- una clase no puede repetirse
- `peso_kg > 0`
- `precio_unitario > 0`
- `gavetas_devueltas >= 0`
- `gavetas_utiles >= 0`
- cada una no puede exceder `gavetas_entregadas`

### Qué hace el backend al liquidar

1. borra detalles previos de la venta
2. crea nuevamente `venta_detalles`
3. calcula subtotal por fila: `peso_kg * precio_unitario`
4. suma subtotales y define `subtotal`
5. copia `subtotal` a `total`
6. actualiza:
   - `estado = LIQUIDADA`
   - `fecha_liquidacion`
   - `liquidado_por`
   - `numero_recibo`
   - `gavetas_devueltas`
   - `gavetas_utiles`

### Reclasificación automática

Si hay `gavetas_devueltas > 0`, el backend genera una reclasificación comercial:

- si la venta era `EXPORTACION`, la devolución pasa a `NACIONAL`
- si la venta era `NACIONAL`, la devolución pasa a `RECHAZO`

Eso se guarda en:

- `reclasificacion_destino`
- `reclasificacion_gavetas`

### Resultado de negocio

Liquidar una venta no solo calcula el valor comercial. También altera la disponibilidad futura del lote, porque las devoluciones quedan reclasificadas para ventas posteriores.

## Fase 4. Registro de pago

Pantalla:

- `frontend/src/components/ventas/ModalPagoVenta.jsx`

El usuario registra:

- `forma_pago`
- `fecha_pago`
- `observacion`

Formas de pago válidas:

- `EFECTIVO`
- `TRANSFERENCIA`
- `CHEQUE`
- `OTRO`

### Validaciones backend en pago

- solo el propietario puede pagar
- la venta debe existir
- no se puede pagar si está `PENDIENTE`
- no se puede pagar si ya está `PAGADA`
- no se puede pagar si está `CANCELADA`

### Qué hace el backend al pagar

- actualiza forma de pago
- actualiza fecha de pago
- actualiza observación de pago
- cambia estado a `PAGADA`
- registra `pagado_por`
- emite notificación `VENTA_PAGADA`

## Fase 5. Consulta y seguimiento

### Lista de ventas

Pantalla:

- `frontend/src/pages/Ventas.jsx`

Permite filtrar por:

- texto libre
- cliente
- mes
- estado

La búsqueda revisa:

- `numero_factura`
- `numero_recibo`
- nombre de cliente
- identificación de cliente
- nombre de lote

### Detalle de venta

Pantalla:

- `frontend/src/pages/DetalleVenta.jsx`

Muestra:

- factura
- cliente
- lote
- tipo de venta
- estado
- gavetas entregadas, devueltas, útiles
- número de recibo
- detalle por clase
- total
- reclasificación aplicada
- quién creó, liquidó y pagó

## Estados reales del flujo

### `PENDIENTE`

- la entrega fue registrada
- ya consumió disponibilidad del lote
- no tiene liquidación cerrada
- no se puede pagar aún

### `LIQUIDADA`

- ya tiene recibo, detalle por clases y total
- puede tener devoluciones y reclasificación
- aún no se ha registrado el pago

### `PAGADA`

- la venta quedó cerrada comercial y financieramente

### `CANCELADA`

Existe en modelo y validaciones, pero **no encontré endpoint ni flujo UI para cancelarla**.

## Integraciones con otros módulos

### Clientes

La venta requiere cliente activo. Desde la UI se puede:

- buscar cliente
- crear cliente rápido desde el modal

### Lotes

La venta se ata a un lote activo. La disponibilidad visible en UI depende de ese lote.

### Cosecha / tareas

La base de disponibilidad comercial sale de la clasificación registrada en tareas de cosecha.

### Notificaciones

Se generan notificaciones en:

- entrega
- liquidación
- pago

### Reportes

El reporte comercial de ventas reutiliza la entidad `Venta` y sus `detalles` para construir:

- KPIs
- ventas por estado
- ventas por tipo
- ventas por finca
- top clientes
- top lotes
- tiempos promedio entre entrega, liquidación y pago

## Observaciones de auditoría

## Lo que está bien resuelto

- el flujo está claramente partido en 3 fases
- hay control de roles consistente
- la disponibilidad comercial por lote tiene lógica explícita
- las devoluciones afectan futuras disponibilidades
- la liquidación recalcula total en backend, no confía en frontend
- hay pruebas de estabilización para casos importantes

## Hallazgos funcionales

### 1. `LIQUIDADA` se muestra como "Pendiente" en la vista de detalle

En `frontend/src/pages/DetalleVenta.jsx`, la función `estadoUi` devuelve:

- `LIQUIDADA -> { label: "Pendiente", variante: "pendiente" }`

Eso es inconsistente con el proceso real. La venta liquidada no está pendiente de liquidación; está pendiente de pago.

### 2. No existe validación de consistencia entre `gavetas_entregadas`, `gavetas_devueltas` y `gavetas_utiles`

Hoy el backend valida por separado:

- `gavetas_devueltas <= gavetas_entregadas`
- `gavetas_utiles <= gavetas_entregadas`

Pero **no valida** que:

- `gavetas_devueltas + gavetas_utiles <= gavetas_entregadas`

Eso permite escenarios incoherentes, por ejemplo:

- entregadas: 10
- devueltas: 8
- útiles: 9

El sistema lo aceptaría aunque comercialmente suma 17 sobre 10 entregadas.

### 3. Existe estado `CANCELADA`, pero el flujo está incompleto

El modelo lo contempla, y pago lo respeta, pero no encontré:

- endpoint para cancelar
- botón en UI
- reglas de reversa de disponibilidad cuando una venta se cancela

### 4. La fecha de liquidación no se captura desde la UI

El backend soporta `fecha_liquidacion`, pero `ModalLiquidacionVenta.jsx` no la envía. En la práctica queda la fecha del día del servidor al momento de liquidar.

Esto no rompe el flujo, pero limita trazabilidad si se quiere registrar liquidaciones históricas.

### 5. Ventas no descuenta inventario físico

Esto no parece bug, pero sí una decisión arquitectónica importante:

- ventas opera con disponibilidad comercial calculada
- inventario físico vive en otro dominio

Si el negocio esperaba salida física de inventario desde ventas, hoy eso **no ocurre**.

## Proceso resumido en una línea de tiempo

1. La cosecha clasifica producción por lote.
2. El módulo calcula disponibilidad comercial por tipo.
3. Se registra una entrega al cliente y se crea la venta `PENDIENTE`.
4. Se liquida la venta con clases, kg, precios y devoluciones.
5. Las devoluciones se reclasifican automáticamente.
6. Se registra el pago.
7. La venta queda `PAGADA` y entra a reportes.

## Tres ventas de ejemplo

## Ejemplo 1. Venta de exportación sin devolución

### Contexto

- lote con `exportacion_disponible = 30`
- cliente activo: `Exportadora Andina`

### Entrega

```json
{
  "cliente_id": 15,
  "fecha_entrega": "2026-03-30",
  "lote_id": 4,
  "tipo_venta": "EXPORTACION",
  "gavetas_entregadas": 18,
  "observacion": "Despacho programado de exportacion"
}
```

Resultado:

- se crea `VTA-0000XX`
- estado `PENDIENTE`
- exportación disponible baja de `30` a `12`

### Liquidación

```json
{
  "numero_recibo": "EXP-8301",
  "gavetas_devueltas": 0,
  "gavetas_utiles": 18,
  "detalles": [
    { "clase": "grande", "peso_kg": 210.0, "precio_unitario": 2.10 },
    { "clase": "pequena", "peso_kg": 36.5, "precio_unitario": 1.25 }
  ]
}
```

Cálculo:

- grande: `210.0 * 2.10 = 441.00`
- pequeña: `36.5 * 1.25 = 45.63`
- total: `486.63`

Resultado:

- estado `LIQUIDADA`
- sin reclasificación

### Pago

```json
{
  "forma_pago": "TRANSFERENCIA",
  "fecha_pago": "2026-03-31",
  "observacion": "Pago confirmado por banco"
}
```

Resultado final:

- estado `PAGADA`
- total `486.63`

## Ejemplo 2. Venta de exportación con devolución que regresa a nacional

### Contexto

- lote con `exportacion_disponible = 25`
- lote con `nacional_disponible = 10`
- cliente activo: `Fresh Trade`

### Entrega

```json
{
  "cliente_id": 18,
  "fecha_entrega": "2026-03-30",
  "lote_id": 4,
  "tipo_venta": "EXPORTACION",
  "gavetas_entregadas": 20,
  "observacion": "Salida para mercado exterior"
}
```

Resultado:

- exportación disponible baja de `25` a `5`
- venta queda `PENDIENTE`

### Liquidación

```json
{
  "numero_recibo": "EXP-8302",
  "gavetas_devueltas": 4,
  "gavetas_utiles": 16,
  "detalles": [
    { "clase": "grande", "peso_kg": 180.0, "precio_unitario": 1.95 },
    { "clase": "pequena", "peso_kg": 22.0, "precio_unitario": 1.10 }
  ]
}
```

Cálculo:

- grande: `351.00`
- pequeña: `24.20`
- total: `375.20`

Resultado:

- estado `LIQUIDADA`
- `reclasificacion_destino = NACIONAL`
- `reclasificacion_gavetas = 4`

Efecto en disponibilidad futura:

- nacional disponible sube de `10` a `14`

### Pago

```json
{
  "forma_pago": "EFECTIVO",
  "fecha_pago": "2026-03-31",
  "observacion": "Cancelado contra entrega"
}
```

Resultado final:

- estado `PAGADA`
- total `375.20`

## Ejemplo 3. Venta nacional con devolución que termina en rechazo

### Contexto

- lote con `nacional_disponible = 22`
- rechazo acumulado actual: `3`
- cliente activo: `Mercado Mayorista Sur`

### Entrega

```json
{
  "cliente_id": 21,
  "fecha_entrega": "2026-03-30",
  "lote_id": 9,
  "tipo_venta": "NACIONAL",
  "gavetas_entregadas": 12,
  "observacion": "Venta a mercado nacional"
}
```

Resultado:

- nacional disponible baja de `22` a `10`
- venta queda `PENDIENTE`

### Liquidación

```json
{
  "numero_recibo": "NAC-1450",
  "gavetas_devueltas": 2,
  "gavetas_utiles": 10,
  "detalles": [
    { "clase": "primera", "peso_kg": 80.0, "precio_unitario": 1.40 },
    { "clase": "segunda", "peso_kg": 36.0, "precio_unitario": 1.10 },
    { "clase": "tercera", "peso_kg": 14.0, "precio_unitario": 0.75 }
  ]
}
```

Cálculo:

- primera: `112.00`
- segunda: `39.60`
- tercera: `10.50`
- total: `162.10`

Resultado:

- estado `LIQUIDADA`
- `reclasificacion_destino = RECHAZO`
- `reclasificacion_gavetas = 2`

Efecto en disponibilidad futura:

- rechazo acumulado sube de `3` a `5`

### Pago

```json
{
  "forma_pago": "CHEQUE",
  "fecha_pago": "2026-04-01",
  "observacion": "Cheque recibido en oficina"
}
```

Resultado final:

- estado `PAGADA`
- total `162.10`

## Conclusión

El módulo de ventas **sí tiene un flujo completo operativo** para registrar entrega, liquidar y pagar. Su punto más fuerte es que conecta ventas con la clasificación comercial del lote y con las devoluciones, de forma que la disponibilidad futura cambia según el resultado comercial de cada venta.

Los vacíos principales de auditoría son:

- la UI muestra mal el estado `LIQUIDADA`
- falta validar la consistencia entre gavetas útiles y devueltas
- existe `CANCELADA`, pero sin flujo implementado
- la liquidación no captura fecha manual desde frontend

Si quieres, el siguiente paso útil sería que yo genere una **v3** con diagrama del flujo y una tabla de reglas de negocio por estado.
