# Auditoría Integral Exhaustiva del Sistema Agronómico

Fecha de auditoría: 2026-04-03  
Repositorio auditado: `C:\Users\alexc\Proyectos\finca-magdalena-software`

Base de evidencia revisada:
- Backend: `backend/src/db/models`, `backend/src/modules/*`, middlewares de auth/RBAC y pruebas en `backend/src/test/stabilization`.
- Frontend: `frontend/src/routes/AppRouter.jsx`, páginas, modales, formularios, hooks y cliente API.
- Flujos contrastados: Producción, Tareas, Inventario, Compras, Ventas, Pagos/Nómina, Usuarios, Clientes, Proveedores, Reportes.

# 1. Resumen ejecutivo de auditoría

Estado general del sistema:
- El sistema actual es un sistema operativo transaccional de primera generación, con el módulo de `Tareas` como núcleo real del negocio.
- No es todavía un ERP agronómico cerrado ni confiable para control integral de pitahaya amarilla.
- La base actual sí sirve para operar tareas, compras, ventas y nómina de forma parcial, pero no garantiza cierre de integridad entre campo, inventario, producción comercial y finanzas.

Nivel de madurez:
- Madurez media en flujos operativos puntuales.
- Madurez baja en trazabilidad de dominio.
- Madurez baja en integridad transversal.
- Madurez muy baja o inexistente en tesorería, cuentas por cobrar y cuentas por pagar.

Principales fortalezas:
- `Tareas` ya actúa como eje operativo y conecta estructura productiva, ejecución, consumo, producción y nómina.
- `Compras` tiene un flujo transaccional relativamente sólido para registrar una compra confirmada y mover stock.
- `Ventas` resuelve bien la lógica de entrega multiorigen y la cuadratura de liquidación.
- `Auth` y `RBAC` están razonablemente bien implementados y el backend sí bloquea usuarios inactivos.
- Existen validaciones agronómicas útiles en tareas para poda, maleza, nutrición, fitosanitario, enfundado y cosecha.

Principales riesgos:
- Hoy se puede vender fruta proveniente de tareas de cosecha `Completada` aunque no esté `Verificada`.
- La nómina se consolida por fecha de `Verificada`, no por fecha operativa real.
- No existe reserva de inventario al planificar tareas.
- No existe tesorería real: no hay caja, bancos, cuentas por cobrar ni cuentas por pagar.
- Se pueden desactivar fincas, lotes y usuarios sin validar dependencias operativas activas.
- Hay desfases concretos entre frontend y backend en rutas, DTOs y permisos.

Módulos más fuertes:
- Tareas.
- Compras.
- Ventas base.
- Maestros comerciales (`Clientes` y `Proveedores`).
- Seguridad y sesiones.

Módulos más débiles:
- Tesorería.
- Producción comercial y trazabilidad.
- Inventario reservado / disponible.
- Ciclo de vida de usuarios operativos.
- Producción estructural desde frontend para técnico.

Conclusión honesta:
- La base actual sí conviene aprovecharla, pero solo como plataforma de evolución.
- No conviene presentar el sistema actual como dominio cerrado.
- La estrategia correcta no es rehacer todo desde cero, sino conservar lo reusable y rediseñar con fuerza los contextos de Producción comercial, Inventario reservado, Ventas financieras, Tesorería y reglas de cierre.

# 2. Mapa del sistema actual

Cómo opera hoy el sistema realmente:

Módulos actuales:
- `Producción`: administra `Fincas`, `Lotes`, `Cosechas` y `Periodos de cosecha`.
- `Tareas`: crea, asigna, ejecuta, completa y verifica labores.
- `Inventario`: administra insumos, herramientas, equipos y movimientos.
- `Compras`: registra compras confirmadas y mueve inventario.
- `Ventas`: registra entregas, liquidaciones, pagos comerciales y cancelaciones.
- `Pagos`: en la práctica es `Nómina semanal`, no tesorería general.
- `Usuarios`: crea perfiles operativos, restringe acceso y expone historial básico.
- `Clientes` y `Proveedores`: maestros comerciales relativamente maduros.
- `Notificaciones`: capa transversal informativa.
- `Reportes`: parcialmente existente, con parte del dominio de producción ya marcado como deprecado.

Dependencias reales entre módulos:
- `Producción` alimenta a `Tareas` con finca, lote, cosecha y periodo.
- `Tareas` consume `Usuarios`, `Inventario`, `Lotes`, `Cosechas` y `Tipos de actividad`.
- `Inventario` recibe entradas desde `Compras` y salidas definitivas desde `Verificación de tareas`.
- `Ventas` no lee un módulo independiente de producción; lee disponibilidad derivada de tareas de cosecha.
- `Pagos/Nómina` consolida tareas verificadas por trabajador y semana.
- `Usuarios` cruza con tareas, nómina, permisos y vistas de perfil.

Módulo núcleo del negocio:
- El módulo núcleo es `Tareas`.
- El sistema real gira alrededor de crear una tarea, asignarla, completarla y verificarla.
- Las consecuencias más relevantes del sistema nacen desde ahí: consumo de inventario, producción registrada, disponibilidad para venta y consolidación de nómina.

Secuencia operativa real actual:
1. El propietario crea `Finca`, `Lote`, `Cosecha` y periodos.
2. El propietario o técnico crea una `Tarea` asociada a `Lote` y `Cosecha`.
3. Se asignan trabajadores e items de inventario a la tarea.
4. El trabajador inicia y completa la tarea.
5. El técnico o propietario verifica la tarea.
6. Si la tarea tenía insumos, el consumo definitivo se registra recién al verificar.
7. Si la tarea es de cosecha, la producción queda guardada dentro de `tarea.detalles`.
8. `Ventas` calcula disponibilidad por lote tomando fruta de tareas de cosecha `Completada` o `Verificada`.
9. Se crea una venta en estado `PENDIENTE`, luego se liquida y opcionalmente se marca como `PAGADA`.
10. `Pagos` consolida nómina semanal tomando tareas con estado `Verificada`.

Secuencia operativa real resumida en diagrama:

```mermaid
flowchart LR
    A["Finca / Lote / Cosecha / Periodo"] --> B["Tarea"]
    B --> C["Asignación de trabajadores"]
    B --> D["Items planificados"]
    C --> E["Inicio / Completar"]
    E --> F["Verificar tarea"]
    F --> G["Salida de inventario"]
    E --> H["Detalle de cosecha en tarea"]
    H --> I["Disponibilidad de venta por lote"]
    I --> J["Venta PENDIENTE"]
    J --> K["Liquidación"]
    K --> L["Pago comercial"]
    F --> M["Nómina semanal"]
    M --> N["Aprobación y recibo PDF"]
```

Dónde se rompe hoy la integridad:
- Entre `Completar cosecha` y `Venta`, porque la disponibilidad comercial ya cuenta fruta no verificada.
- Entre `Ejecución real` y `Nómina`, porque la nómina depende de la fecha de verificación.
- Entre `Planificación de tarea` y `Inventario`, porque no hay reserva de stock.
- Entre `Pago comercial` o `Pago de nómina` y `Finanzas`, porque no existe tesorería.

# 3. Auditoría de cumplimiento contra el modelo de dominio objetivo

## 3.1 Estructura productiva

| Elemento del dominio esperado | ¿Existe hoy? | Estado | Cómo está implementado actualmente | Problema encontrado | Recomendación |
|---|---|---|---|---|---|
| Finca con activación/desactivación controlada | Sí | Incorrecto | `Finca.estado` usa `Activo/Inactivo`; `fincas.service.cambiarEstadoFinca` solo cambia estado y notifica | Se puede inactivar una finca sin validar lotes activos, cosechas activas, tareas abiertas ni dependencias. Prioridad alta | Bloquear desactivación si existen lotes activos, cosechas activas, tareas abiertas o saldos comerciales pendientes |
| Lote con restricciones operativas para desactivar | Sí | Incorrecto | `Lote.estado` usa `Activo/Inactivo`; `lotes.services.cambiarEstadoLote` solo hace toggle y notifica | No valida tareas abiertas, producción pendiente, ventas abiertas ni deuda operativa. Prioridad crítica | Introducir validación de dependencias activas y motivo obligatorio de cierre |
| Una cosecha activa por finca | Sí | Correcto | `Cosecha` tiene índice parcial `ux_cosecha_activa_por_finca` | Es una regla bien resuelta y reusable | Mantener la restricción y exponer su error de forma explícita en frontend |
| Cierre de campaña/cosecha con chequeos de integridad | Sí | Incorrecto | `cosechas.service.obtenerCosecha` calcula `puedeCerrar`, pero `cerrarCosecha` no usa esa regla | Hoy se puede cerrar aunque existan tareas no finalizadas, fruta sin verificación o ventas abiertas. Prioridad crítica | Hacer cumplir el cierre en backend y no solo calcularlo para UI |
| Relación finca-lote-cosecha consistente | Sí | Parcial | `crearTarea` valida que el lote y la cosecha pertenezcan a la misma finca | La regla solo se aplica en tarea; no hay balance integral de campaña ni de comercialización | Reforzar el dominio estructural con cierres, balances y bloqueos por contexto |
| Periodos/fases productivas | Sí | Parcial | `PeriodoCosecha.nombre` es enum fijo: `pre-floracion`, `floracion`, `desarrollo`, `cosecha` | Es rígido para operación real; no permite fases personalizadas, subperiodos ni calendarios técnicos propios | Convertirlo en catálogo configurable por finca/campaña o, al menos, por tipo de cultivo |
| Nombre de lote único dentro de finca | Sí | Parcial | `crearLote` valida duplicado por servicio | `editarLote` no refuerza bien la regla y el modelo no tiene índice compuesto en BD. Prioridad alta | Crear unique compuesto `(finca_id, nombre)` y validar en edición |
| Vista productiva para técnico | Parcial | Incorrecto | Backend permite varios endpoints a técnico, pero `AppRouter` no tiene `/tech/produccion` | El permiso backend y la navegación frontend no están alineados | O bien habilitar la UI del técnico, o bien restringir el backend si no debe operar producción |

## 3.2 Usuarios y seguridad

| Elemento del dominio esperado | ¿Existe hoy? | Estado | Cómo está implementado actualmente | Problema encontrado | Recomendación |
|---|---|---|---|---|---|
| Roles Propietario, Técnico y Trabajador | Sí | Correcto | `Role`, `Usuario` y `requireRole` soportan los tres roles | Base bien resuelta | Mantenerla y formalizar matriz de permisos por módulo y acción |
| Usuario inactivo no puede operar | Sí | Correcto | `auth.middleware` invalida acceso si `Usuario.estado !== Activo` | Regla bien ubicada en backend | Mantener y cubrir con pruebas de regresión por rol |
| Restricciones de creación/edición por rol | Sí | Parcial | Backend impide a técnico manipular propietario y limita trabajador esporádico | La UI no siempre refleja todas las restricciones y hay flujos con navegación rota | Alinear feedback de frontend con reglas backend y errores de negocio |
| Desactivar usuario solo si no tiene dependencias activas | Sí | Incorrecto | `usuarios.service.desactivarUsuario` solo cambia estado a `Inactivo` | No valida tareas activas, préstamos abiertos, pagos pendientes ni dependencias operativas. Prioridad crítica | Implementar chequeo de dependencias y devolver un resumen bloqueante antes de desactivar |
| Usuarios esporádicos controlados | Sí | Parcial | Backend fuerza que `Esporadico` sea `Trabajador` | Falta ciclo laboral completo: alta temporal, cierre de pagos, desactivación segura | Crear perfil laboral con vigencia, estado contractual y bloqueos de cierre |
| Frontend respeta exactamente al backend | Parcial | Incorrecto | Hay `ProtectedRoute` y `RequireRole`, pero existen desfases | `MiPerfil` espera DTO distinto, técnico carece de pantallas que backend permite, `DetalleUsuario` vuelve a ruta owner | Hacer una auditoría de contratos FE/BE y unificar DTOs, rutas y permisos |
| Sesiones y autenticación consistentes | Sí | Correcto | Hay JWT, verificación de usuario actual y pruebas de sesión | Es uno de los componentes más estables | Mantener y reforzar telemetría de cierres por sesión |

## 3.3 Tareas

| Elemento del dominio esperado | ¿Existe hoy? | Estado | Cómo está implementado actualmente | Problema encontrado | Recomendación |
|---|---|---|---|---|---|
| Máquina de estados `Borrador -> Planificada -> Asignada -> En progreso -> Completada -> Verificada -> Rechazada -> Cancelada` | Sí | Incorrecto | Hoy el enum es `Pendiente`, `Asignada`, `En progreso`, `Completada`, `Verificada`, `Cancelada` | Faltan `Borrador`, `Planificada` y `Rechazada`; `Pendiente` mezcla planificación y borrador | Rediseñar la máquina de estados y migrar datos |
| Separación entre fecha operativa y fecha de verificación | Sí | Parcial | `Tarea` guarda `fecha_inicio_real`, `fecha_fin_real`; el historial guarda cambios de estado | La explotación posterior usa fecha de verificación, no fecha operativa real | Formalizar `fecha_operativa`, `fecha_completada` y `fecha_verificada` como eventos de dominio |
| Efectos definitivos solo al verificar | Sí | Parcial | Inventario consume al verificar si no existe salida previa | La producción comercial no espera verificación para ponerse disponible en ventas | Mantener inventario al verificar, pero separar producción registrada de producción aprobada |
| Acceso del trabajador solo a tareas asignadas | Sí | Correcto | Backend lo refuerza; existe prueba `tareas.access.test.js` | Regla bien resuelta | Mantener |
| Validaciones agronómicas por tipo de labor | Sí | Parcial | `REGLAS_BPA` valida poda, maleza, nutrición, fitosanitario, enfundado y cosecha | Está bien como base, pero aún es JSON embebido dentro de tarea y no un subdominio técnico formal | Mantener la validación y mover detalles críticos a modelos más explícitos en V2 |
| Flujo de rechazo/corrección técnica | No | No existe | No existe estado `Rechazada` ni endpoint real de rechazo | Una tarea mal ejecutada solo puede quedar completada o cancelada; no hay rechazo técnico formal. Prioridad alta | Agregar flujo de rechazo, corrección y reverificación |
| Reserva de recursos al planificar | No | No existe | `TareaItem` guarda planificado y real, pero no reserva stock | Dos tareas pueden comprometer el mismo stock sin bloqueo | Crear reservas de inventario o validación fuerte de disponibilidad proyectada |
| Periodo obligatorio y coherente | Sí | Incorrecto | Modelo requiere `periodo_id`, frontend permite `(General)` y el servicio crea con `null` | Contradicción directa entre modelo, servicio y UI. Prioridad crítica | Definir una sola regla: periodo obligatorio o tarea general explícita con otro campo |

## 3.4 Inventario y recursos

| Elemento del dominio esperado | ¿Existe hoy? | Estado | Cómo está implementado actualmente | Problema encontrado | Recomendación |
|---|---|---|---|---|---|
| `stock_real` | Sí | Correcto | `InventarioItem.stock_actual` funciona como stock real | Base reusable | Renombrar semánticamente en DTOs para evitar ambigüedad |
| `stock_reservado` | No | No existe | No hay campo ni tabla de reservas | No se puede comprometer stock para tareas futuras. Prioridad crítica | Crear `inventario_reservas` por tarea y por item |
| `stock_disponible = real - reservado` | No | No existe | Listados solo exponen `stock_total` / `stock_actual` | La planificación no sabe qué stock ya está comprometido | Publicar `stock_real`, `stock_reservado` y `stock_disponible` en backend y frontend |
| Validación fuerte de disponibilidad al planificar | Parcial | Incorrecto | Se configuran items de tarea sin reserva real | Riesgo operativo alto de sobreasignación | Validar disponibilidad proyectada al planificar y reserva al aprobar/asignar |
| Consumo definitivo al verificar | Sí | Correcto | `verificarTarea` registra `SALIDA` usando cantidad real o planificada | Es de lo mejor resuelto del sistema | Mantener y extender con reversos controlados |
| Toda alteración física genera movimiento | Sí | Parcial | Compras, ajustes, préstamos y consumo generan `InventarioMovimiento` | No hay reservas; el modelo FEFO está deprecado y hay dominio híbrido | Mantener movimientos, sumar reservas, reversiones y trazabilidad por lote cuando aplique |
| Préstamo de herramientas end-to-end | Parcial | Incorrecto | Backend tiene `prestar` y `devolver`; frontend no ofrece flujo visible completo | La capacidad existe en backend pero no en operación UI. Prioridad alta | Construir vistas y modales de préstamo, devolución, daño y pérdida |
| Trazabilidad por lote de insumo / vencimiento | Sí | Incorrecto | Existe `InventarioLote`, pero el servicio lo declaró deprecado y el frontend conserva restos muertos | Hay modelo y componente, pero el flujo operativo real es simplificado | Decidir: o se elimina el dominio FEFO, o se reactiva de forma completa para insumos críticos |

## 3.5 Producción y trazabilidad

| Elemento del dominio esperado | ¿Existe hoy? | Estado | Cómo está implementado actualmente | Problema encontrado | Recomendación |
|---|---|---|---|---|---|
| La tarea de cosecha registra producción | Sí | Correcto | `tareas.service` sanitiza y guarda clasificación simplificada de cosecha en `tarea.detalles` | La producción sí se registra, pero no como entidad independiente | Crear `registro_produccion` separado de tarea |
| Estados de producción `Registrada`, `Verificada`, `Aprobada_para_venta`, `Bloqueada` | No | No existe | No hay entidad de producción con estado propio | La producción solo vive embebida en tarea | Diseñar estado formal de producción comercial |
| Verificación técnica de producción | Sí | Parcial | La producción queda dentro del flujo de verificación de la tarea | Falta una validación técnica explícita de fruta como lote comercial | Separar verificación operativa de verificación de producción |
| Venta solo con fruta aprobada para venta | Sí | Incorrecto | `ventas.service` toma disponibilidad de cosechas `Completada` o `Verificada` | La venta puede usar fruta no verificada. Prioridad crítica | Cambiar disponibilidad para usar solo producción `Aprobada_para_venta` |
| Trazabilidad lote -> producción -> venta | Sí | Parcial | La disponibilidad se calcula por lote y por tareas de cosecha | No existe un lote comercial ni una unidad trazable de fruta aprobada | Introducir `lotes_comerciales` o `registros_produccion_comercial` |
| Aprobación comercial | No | No existe | No hay contexto independiente entre técnica y venta | Se salta el paso de aprobación comercial del dominio objetivo | Crear módulo de Producción Comercial |

## 3.6 Compras

| Elemento del dominio esperado | ¿Existe hoy? | Estado | Cómo está implementado actualmente | Problema encontrado | Recomendación |
|---|---|---|---|---|---|
| Estados `Borrador`, `Confirmada`, `Parcialmente pagada`, `Pagada`, `Anulada` | Sí | Incorrecto | `Compra.estado` solo permite `CONFIRMADA` | No existe ciclo de vida financiero de compra | Rediseñar estados y separar confirmación, recepción y pago |
| Compra confirmada mueve inventario | Sí | Correcto | `crearCompra` registra `ENTRADA_COMPRA` en transacción | Regla bien resuelta | Mantener |
| Cuenta por pagar al confirmar compra no pagada | No | No existe | No hay CxP ni tesorería | El circuito administrativo queda abierto. Prioridad crítica | Crear contexto de Cuentas por Pagar y enlazarlo a Compras |
| Permisos coherentes FE/BE | Parcial | Incorrecto | Backend deja listar a técnico; frontend no tiene `/tech/compras` | No hay coherencia de capacidades operativas | Decidir si técnico debe leer compras; si sí, habilitar UI; si no, cerrar backend |
| Validación transaccional de factura, proveedor e items | Sí | Correcto | Hay bloqueo transaccional, factura única, validación de ítems repetidos y reglas de unidad | Parte sólida y reusable | Mantener y cubrir con más pruebas de edge cases |
| Estado financiero de compra | No | No existe | La UI solo muestra compra operativa | No hay saldo, pagos, vencimiento ni conciliación | Diseñar submódulo financiero de compra |

## 3.7 Ventas

| Elemento del dominio esperado | ¿Existe hoy? | Estado | Cómo está implementado actualmente | Problema encontrado | Recomendación |
|---|---|---|---|---|---|
| Estados `Borrador`, `Entregada`, `Liquidada`, `Parcialmente cobrada`, `Cobrada`, `Cancelada` | Sí | Incorrecto | `Venta.estado` solo usa `PENDIENTE`, `LIQUIDADA`, `PAGADA`, `CANCELADA` | `PENDIENTE` mezcla “entregada no liquidada” y no existe cobro parcial | Redefinir el ciclo de estados y migrar datos |
| Venta solo con fruta aprobada para venta | Sí | Incorrecto | Disponibilidad incluye cosechas `Completada` y `Verificada` | Riesgo crítico de vender fruta sin validación técnica | Atar venta a producción aprobada |
| Liquidación cuadra entregado, útil, devuelto y merma | Sí | Correcto | `registrarLiquidacion` valida la cuadratura | Regla bien resuelta | Mantener |
| Cuenta por cobrar al liquidar y no cobrar | No | No existe | El sistema solo cambia estado comercial de venta | No hay cartera ni saldo pendiente | Crear `cuentas_por_cobrar` enlazadas a venta y cobro |
| Cobro impacta caja o banco | No | No existe | `registrarPago` solo guarda forma y fecha en venta | Es un pago comercial aislado sin trazabilidad financiera. Prioridad crítica | Mover el cobro a Tesorería y dejar en Venta solo la referencia de cancelación |
| Trazabilidad de origen por lote | Sí | Parcial | `VentaOrigen` guarda lotes de origen y tipo de venta | No hay origen a nivel de registro de producción ni lote comercial | Conservar multiorigen, pero reanclarlo a producción aprobada |
| Coherencia FE/BE en pagos y liquidación | Sí | Parcial | Backend solo permite owner liquidar y pagar; frontend respeta eso | Existe una página huérfana `DetalleVenta.jsx` y el módulo aún mezcla vista modal y legado | Limpiar residuos de UI y estabilizar contratos |

## 3.8 Nómina

| Elemento del dominio esperado | ¿Existe hoy? | Estado | Cómo está implementado actualmente | Problema encontrado | Recomendación |
|---|---|---|---|---|---|
| Nómina separada de tesorería | Sí | Parcial | Existe `Pagos`, pero en realidad solo cubre nómina | La separación conceptual existe por omisión, no por diseño | Renombrar `Pagos` a `Nomina` y crear `Tesoreria` como módulo aparte |
| Consolidación por fecha operativa o política formal | Sí | Incorrecto | La consolidación usa tareas con estado `Verificada` dentro de la semana | El corte depende de cuándo alguien verificó, no de cuándo se trabajó. Prioridad crítica | Consolidar por fecha operativa real o por política formal parametrizable |
| Estados de nómina | Sí | Parcial | `NominaSemana.estado` usa `Borrador` y `Aprobada` | Falta `Pagada`, `Parcial`, `Cerrada` u otro estado financiero | Separar aprobación administrativa de ejecución de pago |
| Ajustes y exclusiones | Sí | Correcto | Existen `ajustes`, exclusión e historial por detalle | Funciona como base | Mantener |
| Trazabilidad de anticipos, descuentos y ajustes | Parcial | Incorrecto | Solo hay campo de ajustes libre | No existe ledger formal de anticipos ni descuentos | Crear movimientos de nómina por concepto |
| Múltiples nóminas por semana según contexto | No | Incorrecto | `NominaSemana` es única por `semana_iso` | No permite más de una nómina semanal por finca, campaña o política | Cambiar unicidad y agregar dimensión de contexto |

## 3.9 Tesorería

| Elemento del dominio esperado | ¿Existe hoy? | Estado | Cómo está implementado actualmente | Problema encontrado | Recomendación |
|---|---|---|---|---|---|
| Caja y bancos | No | No existe | No se encontró módulo ni modelo de caja/bancos en backend ni frontend | No hay contabilidad operativa de dinero | Crear contexto `Tesoreria` con cajas, bancos y movimientos |
| Cuentas por cobrar | No | No existe | Venta solo tiene `fecha_pago` y `forma_pago` en la propia entidad | No existe saldo, vencimiento ni cobranza | Diseñar `CuentasPorCobrar` y `Cobros` |
| Cuentas por pagar | No | No existe | Compra no genera obligación financiera | No se puede controlar deuda a proveedor | Diseñar `CuentasPorPagar` y `PagosProveedor` |
| Pago de nómina con impacto financiero | No | No existe | Aprobar nómina solo genera recibos | No se registra salida de caja/banco | Separar `Aprobada` de `Pagada` y crear movimiento financiero |
| Cobro de venta con impacto financiero | No | No existe | `registrarPago` solo cambia venta a `PAGADA` | Riesgo alto de caja ficticia | Ejecutar cobro desde Tesorería |
| Pago a proveedor con impacto financiero | No | No existe | No hay flujo | El circuito compras queda abierto | Vincular compras a tesorería |

# 4. Auditoría por módulo actual

## 4.1 Producción

Qué hace hoy realmente:
- Mantiene la estructura base de la operación: finca, lote, cosecha y periodos.
- Sirve principalmente como insumo de contexto para crear tareas.
- No administra producción comercial como entidad propia.

Qué pantallas lo componen:
- `frontend/src/pages/Produccion.jsx`
- `frontend/src/pages/DetalleLote.jsx`
- `frontend/src/pages/DetalleCosecha.jsx`
- Modales `FormularioFinca`, `FormularioLote`, `FormularioCosecha`

Qué backend lo soporta:
- `backend/src/modules/fincas/*`
- `backend/src/modules/lotes/*`
- `backend/src/modules/cosechas/*`

Qué reglas aplica:
- Una cosecha activa por finca.
- Coherencia finca-lote-cosecha al crear tarea.
- Contexto de finca con lotes activos y cosecha activa.

Qué dependencias tiene:
- Tareas.
- Ventas.
- Pagos/Nómina.
- Reportes productivos.

Qué entradas consume:
- Nombre, ubicación, hectáreas, estado de finca.
- Datos de lote: superficie, número de plantas, fecha de siembra.
- Datos de cosecha: fechas, número, periodos.

Qué salidas produce:
- Estructura productiva usada por tareas.
- Cosecha activa asociada a finca.
- Métricas básicas de cosecha.

Qué está bien:
- La restricción de una cosecha activa por finca es fuerte y está en base de datos.
- El endpoint `contexto` de finca simplifica bien la creación de tareas.
- La relación jerárquica principal es clara.

Qué está mal:
- El cierre de cosecha no hace cumplir la métrica `puedeCerrar`.
- Finca y lote se pueden desactivar sin chequeos operativos.
- El técnico no tiene UI de producción aunque el backend le da parte de la capacidad.
- El formulario de cosecha tiene una navegación a detalle de cosecha activa que no coincide con la ruta real.

Qué está incompleto:
- No existe balance de campaña.
- No existe cierre técnico ni comercial de cosecha.
- No existe una vista de producción aprobada para venta.

Qué contradicciones tiene con otros módulos:
- Producción calcula `puedeCerrar`, pero ventas y tareas no están integradas para bloquear el cierre.
- El backend deja leer producción a roles que el frontend no deja navegar.

Qué deuda funcional tiene:
- Faltan campañas reales, objetivos de producción, rendimiento por lote y restricciones de cierre.
- Para pitahaya amarilla falta trazabilidad de fase fenológica, calidad comercial y lote comercial.

Qué deuda técnica visible tiene:
- Reglas críticas solo calculadas para UI y no ejecutadas en backend.
- Modelo de periodos demasiado rígido para evolución.

## 4.2 Tareas

Qué hace hoy realmente:
- Es el motor operativo del sistema.
- Crea tareas agrícolas, asigna personal, captura ejecución y centraliza la verificación.
- Embebe la producción de cosecha y activa el consumo de inventario.

Qué pantallas lo componen:
- `frontend/src/pages/Tareas.jsx`
- `frontend/src/pages/DetalleTarea.jsx`
- `frontend/src/pages/MisTareas.jsx`
- `frontend/src/components/CrearTareaModal.jsx`
- `frontend/src/components/CompletarVerificarTareaModal.jsx`
- `frontend/src/components/tareas/TaskSpecificDetails.jsx`

Qué backend lo soporta:
- `backend/src/modules/tareas/*`
- Modelos `Tarea`, `TareaEstado`, `TareaAsignacion`, `TareaItem`, `Novedad`

Qué reglas aplica:
- Crear tarea con validación de lote y cosecha.
- Restringir acceso de trabajador solo a tareas asignadas.
- Iniciar, completar, verificar y cancelar.
- Validaciones de BPA por tipo de labor.
- Consumo de inventario al verificar.

Qué dependencias tiene:
- Producción estructural.
- Inventario.
- Usuarios.
- Nómina.
- Ventas.

Qué entradas consume:
- Lote, cosecha, periodo, tipo de actividad, fecha programada, detalle técnico, asignados e items.

Qué salidas produce:
- Estado de tarea.
- Historial de estados.
- Consumo real de insumos.
- Producción simplificada de cosecha.
- Datos base para nómina.

Qué está bien:
- La granularidad del flujo operativo es correcta para una finca productiva.
- La capa de verificación ya existe y es reutilizable.
- Hay pruebas de acceso, fecha programada y sanitización de cosecha.
- La vista de detalle es rica y ya soporta ejecución real por tipo de labor.

Qué está mal:
- La máquina de estados no representa todo el dominio objetivo.
- `periodo_id` está roto entre modelo, servicio y UI.
- No hay rechazo técnico.
- No hay reserva ni validación fuerte de stock al planificar.
- La producción de cosecha está guardada como JSON dentro de tarea, no como entidad de negocio.

Qué está incompleto:
- No existe backlog planificado real.
- No existe programación por cuadrilla o jornada.
- No existe costo real por tarea.
- No existe control robusto de consumos previstos contra consumos reales por política.

Qué contradicciones tiene con otros módulos:
- Inventario espera consumo definitivo al verificar, pero ventas consume fruta desde `Completada`.
- Nómina depende de `Verificada`, no de la fecha real de ejecución.

Qué deuda funcional tiene:
- Falta separar ejecución, verificación técnica y liberación comercial.
- Falta la noción de tarea rechazada y reabierta.

Qué deuda técnica visible tiene:
- `tareas.service.js` concentra demasiada lógica heterogénea.
- La semántica de mensajes de error confunde `periodo` con `cosecha`.

## 4.3 Usuarios

Qué hace hoy realmente:
- Administra usuarios, roles, perfiles básicos y consultas de historial.
- Soporta perfiles fijos y esporádicos.
- Expone perfil propio y pagos/tareas por usuario.

Qué pantallas lo componen:
- `frontend/src/pages/Usuarios.jsx`
- `frontend/src/pages/DetalleUsuario.jsx`
- `frontend/src/pages/MiPerfil.jsx`
- `frontend/src/components/usuarios/ModalEditarUsuario.jsx`

Qué backend lo soporta:
- `backend/src/modules/usuarios/*`
- `backend/src/modules/auth/*`
- `backend/src/middlewares/auth.middleware.js`

Qué reglas aplica:
- Técnico no puede tocar propietario.
- Usuario protegido no puede ser desactivado o bloqueado.
- Trabajador esporádico tiene restricciones de alta.
- Usuario inactivo no puede autenticarse.

Qué dependencias tiene:
- Tareas.
- Nómina.
- Seguridad.

Qué entradas consume:
- Datos personales, rol, tipo, credenciales y estado.

Qué salidas produce:
- Acceso al sistema.
- Historial de tareas y nómina.
- Restricciones operativas de UI.

Qué está bien:
- El backend sí controla la seguridad relevante.
- El modelo soporta `Activo`, `Inactivo` y `Bloqueado`.
- La regla de usuarios protegidos es valiosa.

Qué está mal:
- Se puede desactivar un usuario con dependencias activas.
- `MiPerfil` espera campos de pagos distintos a los que backend devuelve.
- `DetalleUsuario` siempre vuelve a `/owner/usuarios`, incluso si entra un técnico.

Qué está incompleto:
- No existe perfil laboral formal.
- No existe historial de anticipos, préstamos operativos o situación contractual.

Qué contradicciones tiene con otros módulos:
- Usuarios no valida que la desactivación esté alineada con tareas, préstamos o nómina.
- El frontend presenta pagos como si tuvieran estado y recibo directo, pero el DTO backend no lo entrega así.

Qué deuda funcional tiene:
- Falta ciclo de vida laboral.
- Falta bloqueo de desactivación por dependencias.

Qué deuda técnica visible tiene:
- `usuarios.service.js` duplica `obtenerEstadisticas`.
- La UI tiene señales de contrato inestable con backend.

## 4.4 Inventario

Qué hace hoy realmente:
- Controla stock maestro de insumos, herramientas y equipos.
- Registra movimientos de entrada, salida, ajuste y préstamo.
- Dispara alertas de stock bajo.

Qué pantallas lo componen:
- `frontend/src/pages/Inventario.jsx`
- `frontend/src/components/inventario/VistaInventario.jsx`
- `frontend/src/components/inventario/VistaHistorial.jsx`
- `frontend/src/components/inventario/FormularioItem.jsx`
- `frontend/src/components/inventario/FormularioAjuste.jsx`
- Residuo: `frontend/src/components/inventario/FormularioEditarLote.jsx`

Qué backend lo soporta:
- `backend/src/modules/inventario/*`
- Modelos `InventarioItem`, `InventarioMovimiento`, `HerramientaPrestamo`, `InventarioLote`

Qué reglas aplica:
- Crear y editar items.
- Ajustar stock.
- Registrar entradas por compra.
- Registrar préstamos y devoluciones.
- Alertar stock bajo.

Qué dependencias tiene:
- Compras.
- Tareas.
- Potencialmente mantenimiento y logística.

Qué entradas consume:
- Item, categoría, unidad, stock mínimo, ajustes y préstamos.

Qué salidas produce:
- Stock actual.
- Historial de movimientos.
- Alertas operativas.

Qué está bien:
- El movimiento de stock está centralizado.
- Compras y verificación de tareas ya impactan inventario.
- Hay diferenciación por categoría.

Qué está mal:
- No existe reserva de inventario.
- No existe disponibilidad real para planificación.
- El modelo de lotes de inventario está deprecado, pero no se ha limpiado completamente.
- No hay interfaz operativa completa para préstamos.

Qué está incompleto:
- No hay devolución de insumos no consumidos.
- No hay kits o combos por tarea.
- No hay control por lote/vencimiento para insumos críticos fitosanitarios, a pesar de existir modelo.

Qué contradicciones tiene con otros módulos:
- Tareas planifica items sin reservar stock.
- El frontend conserva restos del dominio FEFO mientras el backend lo marcó como deprecado.

Qué deuda funcional tiene:
- Falta cerrar el circuito de recursos operativos.
- Para pitahaya amarilla, el control de fitosanitarios y carencias debería tener trazabilidad más fuerte.

Qué deuda técnica visible tiene:
- Dominio híbrido entre stock simplificado y lotes FEFO.
- Componentes muertos y métodos API sin uso visible.

## 4.5 Compras

Qué hace hoy realmente:
- Registra compras confirmadas a proveedor e ingresa stock al inventario.

Qué pantallas lo componen:
- `frontend/src/pages/Compras.jsx`
- `frontend/src/pages/NuevaCompra.jsx`
- `frontend/src/pages/ProveedoresCompras.jsx`
- `frontend/src/pages/DetalleProveedor.jsx`
- Componente de detalle modal de compra

Qué backend lo soporta:
- `backend/src/modules/compras/*`
- `backend/src/modules/proveedores/*`

Qué reglas aplica:
- Factura única.
- Proveedor activo.
- Sin ítems repetidos.
- Validación de cantidades enteras para `UND`.
- Movimiento de inventario dentro de transacción.

Qué dependencias tiene:
- Inventario.
- Proveedores.

Qué entradas consume:
- Proveedor, número de factura, fecha y detalle de ítems.

Qué salidas produce:
- Compra confirmada.
- Entradas de stock.
- Notificaciones.

Qué está bien:
- La transacción de compra está bien defendida.
- El maestro de proveedores está mejor resuelto que varios módulos core.

Qué está mal:
- No existe compra en borrador.
- No existe cuenta por pagar.
- No existe pago a proveedor.
- El técnico puede consultar por backend pero no por UI.

Qué está incompleto:
- No hay recepción parcial.
- No hay conciliación factura vs recepción.
- No hay estado financiero de la compra.

Qué contradicciones tiene con otros módulos:
- Inventario sí refleja la entrada, pero finanzas no refleja la obligación.
- Permisos backend y frontend no están alineados para lectura de compras.

Qué deuda funcional tiene:
- Falta cierre administrativo.

Qué deuda técnica visible tiene:
- El estado único `CONFIRMADA` limita cualquier evolución ordenada.

## 4.6 Ventas

Qué hace hoy realmente:
- Registra entregas de fruta por cliente y por lote.
- Liquida cantidades útiles, devueltas y merma.
- Puede marcar la venta como pagada.

Qué pantallas lo componen:
- `frontend/src/pages/Ventas.jsx`
- `frontend/src/pages/NuevaVenta.jsx`
- `frontend/src/pages/ClientesVentas.jsx`
- `frontend/src/pages/DetalleCliente.jsx`
- Residuo: `frontend/src/pages/DetalleVenta.jsx`

Qué backend lo soporta:
- `backend/src/modules/ventas/*`
- `backend/src/modules/clientes/*`

Qué reglas aplica:
- Disponibilidad por lote.
- Multiorigen por venta.
- No repetir lote dentro de una venta.
- Cuadratura fuerte en liquidación.
- Restricciones de cancelación y pago según estado.

Qué dependencias tiene:
- Clientes.
- Producción derivada de tareas.

Qué entradas consume:
- Cliente, tipo de venta, lotes de origen, gavetas, liquidación, reclasificaciones y forma de pago.

Qué salidas produce:
- Entrega comercial.
- Liquidación.
- Estado comercial de venta.

Qué está bien:
- La lógica de liquidación es la más madura del circuito comercial.
- El manejo multiorigen es reusable.
- Los maestros de clientes están razonablemente cuidados.

Qué está mal:
- La disponibilidad se alimenta con fruta `Completada`, no solo `Verificada`.
- No existe aprobación comercial.
- No existe cuenta por cobrar.
- El pago no va a caja ni banco.

Qué está incompleto:
- No hay cobros parciales.
- No hay vencimientos de cartera.
- No hay conciliación financiera.

Qué contradicciones tiene con otros módulos:
- Ventas asume disponibilidad comercial antes de la validación técnica completa.
- El pago de ventas no conversa con tesorería porque tesorería no existe.

Qué deuda funcional tiene:
- Falta el contexto `Producción Comercial`.
- Falta separar entrega, liquidación, cobro y cierre.

Qué deuda técnica visible tiene:
- Hay una página de detalle huérfana tras la migración a modal.
- La semántica de estados no soporta expansión limpia.

## 4.7 Pagos

Qué hace hoy realmente:
- Consolida nómina semanal en base a tareas verificadas.
- Permite editar montos, excluir detalles, aprobar y descargar recibos.

Qué pantallas lo componen:
- `frontend/src/pages/Pagos.jsx`
- `frontend/src/hooks/usePagos.js`
- `frontend/src/components/pagos/*`

Qué backend lo soporta:
- `backend/src/modules/pagos/*`
- Modelos `NominaSemana` y `NominaDetalle`

Qué reglas aplica:
- Consolidación semanal.
- Borrador y aprobación.
- Ajustes por detalle.
- Recibos PDF.

Qué dependencias tiene:
- Tareas.
- Usuarios.

Qué entradas consume:
- Semana ISO, detalles editados, exclusiones, ajustes, observaciones y método de pago.

Qué salidas produce:
- Nómina semanal.
- Detalle por trabajador.
- Recibos PDF.

Qué está bien:
- El flujo de borrador y aprobación es práctico.
- La trazabilidad por trabajador y por semana ya existe.
- La UI está razonablemente trabajada.

Qué está mal:
- La consolidación se basa en `Verificada`, no en el trabajo realizado.
- La aprobación no equivale a pago real, pero el módulo se llama `Pagos`.
- No existe impacto financiero.

Qué está incompleto:
- No hay anticipos.
- No hay descuentos estructurados.
- No hay estado `Pagada`.

Qué contradicciones tiene con otros módulos:
- El sistema vende “pagos” pero en realidad administra una pre-nómina con recibo.
- No hay enlace con tesorería ni con usuarios desactivables.

Qué deuda funcional tiene:
- Falta separar nómina y tesorería.
- Falta cierre de pago real.

Qué deuda técnica visible tiene:
- Módulo crítico con cobertura de pruebas menor que otros flujos sensibles.

## 4.8 Otros módulos relacionados

Clientes:
- Hace hoy: alta, edición, consulta y desactivación/borrado condicionado.
- Lo bueno: validaciones claras y mejor cuidado de dependencias que en usuarios/fincas/lotes.
- Lo reusable: el patrón de “si tiene documentos, no borrar; si no tiene, permitir baja” puede reutilizarse en otros módulos.

Proveedores:
- Hace hoy: maestro comercial para compras.
- Lo bueno: estado, validaciones y dependencia con compras relativamente bien resueltos.
- Lo reusable: misma lógica de maestros que clientes.

Notificaciones:
- Hace hoy: avisos por cambios relevantes.
- Lo bueno: atraviesa compras, lotes, fincas, cosechas y tareas.
- Límite: informa, pero no impone integridad.

Reportes:
- Hace hoy: parte de los reportes existen, pero reportes de producción ya fueron marcados como deprecados por pruebas.
- Problema: no deben usarse como base de decisiones gerenciales sin rediseño del dominio.

# 5. Flujo completo actual del sistema

Reconstrucción end-to-end del flujo real actual:

1. Se define la estructura productiva.
2. Se crea una cosecha activa por finca.
3. Se crean tareas sobre un lote y una cosecha.
4. Se asignan trabajadores y recursos.
5. El trabajador ejecuta y completa.
6. El técnico o propietario verifica.
7. Si hay insumos, en la verificación se registra la salida de inventario.
8. Si la tarea es cosecha, la fruta queda registrada dentro del detalle de la tarea.
9. Ventas consulta disponibilidad por lote usando esas tareas.
10. Se crea la venta y luego se liquida.
11. Si alguien marca la venta como pagada, solo cambia el estado comercial de la venta.
12. En paralelo, Pagos consolida nómina usando tareas verificadas de la semana.

Qué se registra y quién consume ese dato:

| Paso | Qué se registra | Estado que cambia | Módulo que lo consume después | Integridad |
|---|---|---|---|---|
| 1 | Finca/Lote/Cosecha/Periodo | Activo/Inactivo, Activa/Cerrada | Tareas | Parcial |
| 2 | Tarea creada | `Pendiente` | Tareas, Usuarios | Correcta como base |
| 3 | Asignaciones e items | sigue `Pendiente` o `Asignada` | Tareas, Inventario potencial | Parcial |
| 4 | Inicio real | `En progreso` | Tareas | Correcta |
| 5 | Completar tarea | `Completada` | Ventas y luego Pagos indirectamente | Riesgo alto |
| 6 | Verificar tarea | `Verificada` | Inventario, Pagos | Correcta para inventario, incorrecta para nómina |
| 7 | Movimiento de stock | `SALIDA` | Inventario, Reportes | Correcta |
| 8 | Detalle de cosecha | sigue en tarea | Ventas | Parcial |
| 9 | Venta | `PENDIENTE` | Liquidación y pago comercial | Parcial |
| 10 | Liquidación | `LIQUIDADA` | Pago comercial | Correcta |
| 11 | Pago venta | `PAGADA` | Nadie financiero | Incorrecta |
| 12 | Nómina semanal | `Borrador` -> `Aprobada` | Recibos y consulta de perfil | Parcial |

Diagrama del flujo actual con rupturas:

```text
Producción estructural
  -> Tareas
     -> Asignación de personal
     -> Asignación de items (sin reserva)
     -> Ejecución real
     -> Completada
        -> Cosecha disponible para ventas (ruptura 1)
     -> Verificada
        -> Consumo definitivo de inventario
        -> Nómina semanal por fecha de verificación (ruptura 2)

Compras
  -> Entrada de inventario
  -> No genera cuenta por pagar (ruptura 3)

Ventas
  -> Entrega
  -> Liquidación
  -> Pago comercial
  -> No genera cuenta por cobrar ni movimiento de caja/banco (ruptura 4)

Pagos/Nómina
  -> Aprobación
  -> Recibo PDF
  -> No genera egreso real de tesorería (ruptura 5)
```

Conclusión del flujo actual:
- El flujo actual no es cerrado.
- Sí opera de punta a punta en términos transaccionales mínimos.
- No opera de punta a punta en términos de integridad de negocio, trazabilidad comercial ni cierre financiero.

# 6. Flujos individuales por módulo

## 6.1 Producción

Condiciones previas:
- Usuario propietario.
- Finca existente o por crear.

Flujo feliz:
1. Crear finca.
2. Crear lote dentro de finca.
3. Crear cosecha activa.
4. Crear periodos.
5. Consultar detalle de lote y cosecha.

Variantes:
- Activar o inactivar finca.
- Activar o inactivar lote.
- Cerrar cosecha.

Estados:
- Finca: `Activo/Inactivo`.
- Lote: `Activo/Inactivo`.
- Cosecha: `Activa/Cerrada`.

Errores:
- Nombre repetido de finca.
- Más de una cosecha activa por finca.

Dependencias:
- Tareas.

Puntos ciegos:
- No se valida dependencia al desactivar.
- No se exige cierre íntegro al cerrar cosecha.

Resultado esperado:
- Estructura productiva utilizable por tareas.

Incoherencias detectadas:
- Técnica sin UI de producción.
- Ruta rota desde formulario de cosecha hacia detalle de cosecha activa.

## 6.2 Tareas

Condiciones previas:
- Lote y cosecha activos.
- Tipo de actividad existente.

Flujo feliz:
1. Crear tarea.
2. Asignar trabajadores.
3. Configurar items.
4. Iniciar tarea.
5. Completar tarea con datos reales.
6. Verificar tarea.

Variantes:
- Cancelar tarea.
- Crear novedad/comentario.
- Editar detalles.

Estados:
- `Pendiente`, `Asignada`, `En progreso`, `Completada`, `Verificada`, `Cancelada`.

Errores:
- Fecha programada sin hora.
- Lote/cosecha cruzados entre fincas.
- Tipo inválido.

Dependencias:
- Producción.
- Inventario.
- Usuarios.
- Pagos.
- Ventas.

Puntos ciegos:
- No existe rechazo.
- No existe reserva de stock.
- `periodo_id` inconsistente.

Resultado esperado:
- Registrar la ejecución real de la labor.

Incoherencias detectadas:
- La tarea puede completarse y ya alimentar ventas antes de verificación.

## 6.3 Inventario

Condiciones previas:
- Item existente o por crear.

Flujo feliz:
1. Crear item de inventario.
2. Registrar compra o ajuste.
3. Ver listado y alertas.
4. Consumir por verificación de tarea.

Variantes:
- Prestar herramienta.
- Devolver herramienta.

Estados:
- Item activo/inactivo.
- Préstamo `Prestada`, `Devuelta`, `Dañada`, `Extraviada`.

Errores:
- Ajustes inválidos.
- Item inexistente.

Dependencias:
- Compras.
- Tareas.

Puntos ciegos:
- No hay reservas.
- No hay UI completa para préstamos.
- FEFO quedó a medio retirar.

Resultado esperado:
- Reflejar stock real y movimientos.

Incoherencias detectadas:
- El backend soporta más de lo que el frontend opera.

## 6.4 Compras

Condiciones previas:
- Proveedor activo.
- Items de inventario existentes.

Flujo feliz:
1. Crear compra.
2. Validar factura e items.
3. Confirmar.
4. Registrar entrada a inventario.

Variantes:
- Consultar compras.
- Ver detalle de compra.

Estados:
- Solo `CONFIRMADA`.

Errores:
- Factura duplicada.
- Ítems repetidos.
- Proveedor inactivo.

Dependencias:
- Inventario.
- Proveedores.

Puntos ciegos:
- No existe borrador.
- No existe pago a proveedor.

Resultado esperado:
- Registrar abastecimiento y stock.

Incoherencias detectadas:
- Técnico puede leer por API pero no tiene módulo de UI.

## 6.5 Ventas

Condiciones previas:
- Cliente activo.
- Lote con disponibilidad.

Flujo feliz:
1. Consultar disponibilidad por lote.
2. Crear venta.
3. Liquidar venta.
4. Registrar pago comercial.

Variantes:
- Cancelar venta.
- Reclasificar devoluciones y merma.

Estados:
- `PENDIENTE`, `LIQUIDADA`, `PAGADA`, `CANCELADA`.

Errores:
- Lote repetido.
- Sobreventa.
- Cuadratura inválida de liquidación.

Dependencias:
- Clientes.
- Producción derivada de tareas.

Puntos ciegos:
- No existe aprobación comercial.
- No existe cobro parcial.
- No existe cartera.

Resultado esperado:
- Registrar la operación comercial.

Incoherencias detectadas:
- La disponibilidad comercial no respeta verificación técnica.

## 6.6 Pagos / Nómina

Condiciones previas:
- Trabajadores existentes.
- Tareas verificadas en la semana.

Flujo feliz:
1. Consolidar semana.
2. Revisar detalles.
3. Editar montos y ajustes.
4. Aprobar.
5. Descargar recibos.

Variantes:
- Excluir detalle.
- Eliminar borrador.

Estados:
- `Borrador`, `Aprobada`.

Errores:
- Semana inexistente.
- Detalles incompletos antes de aprobar.

Dependencias:
- Tareas.
- Usuarios.

Puntos ciegos:
- No hay pago real.
- No hay anticipos.
- La semana es única global, no por contexto.

Resultado esperado:
- Consolidar nómina administrativa.

Incoherencias detectadas:
- El módulo se llama pagos, pero no paga nada financieramente.

## 6.7 Usuarios

Condiciones previas:
- Rol válido.

Flujo feliz:
1. Crear usuario.
2. Asignarlo a tareas.
3. Consultar historial de tareas y pagos.
4. Editar o desactivar.

Variantes:
- Perfil propio.
- Usuario fijo vs esporádico.

Estados:
- `Activo`, `Inactivo`, `Bloqueado`.

Errores:
- Email duplicado.
- Cédula duplicada.
- Técnico intentando tocar propietario.

Dependencias:
- Seguridad.
- Tareas.
- Nómina.

Puntos ciegos:
- No valida dependencias para desactivar.

Resultado esperado:
- Gestionar acceso y rol operativo.

Incoherencias detectadas:
- Contratos de datos inconsistentes en perfil propio y navegación incorrecta en detalle.

# 7. Hallazgos críticos transversales

## 7.1 Venta de fruta no verificada

Descripción:
- `ventas.service` toma disponibilidad de tareas de cosecha con estado `Completada` o `Verificada`.

Módulos afectados:
- Tareas.
- Ventas.
- Producción comercial.

Impacto operativo:
- Se puede despachar fruta antes de validación técnica.

Impacto técnico:
- El sistema mezcla estado operativo con estado comercial.

Impacto financiero:
- Riesgo de reclamación, devolución y distorsión de ingresos.

Prioridad:
- Crítica.

Recomendación concreta:
- Crear `registro_produccion` y `aprobacion_para_venta`; ventas debe consumir solo producción aprobada.

## 7.2 Nómina calculada por fecha de verificación

Descripción:
- `pagos.service` consulta tareas con estado `Verificada` dentro de la semana.

Módulos afectados:
- Tareas.
- Pagos/Nómina.
- Usuarios.

Impacto operativo:
- Un trabajo hecho el viernes puede pagarse la semana siguiente si se verificó tarde.

Impacto técnico:
- El dato de negocio está mal anclado al evento equivocado.

Impacto financiero:
- Pagos tardíos o pagos mal ubicados por corte de semana.

Prioridad:
- Crítica.

Recomendación concreta:
- Consolidar por fecha operativa real y mantener fecha de verificación solo como control técnico.

## 7.3 Ausencia de reservas de inventario

Descripción:
- La tarea planifica items, pero no reserva stock.

Módulos afectados:
- Tareas.
- Inventario.
- Compras.

Impacto operativo:
- Sobreasignación de insumos.

Impacto técnico:
- El stock disponible no existe como concepto.

Impacto financiero:
- Compras reactivas, faltantes y desperdicio.

Prioridad:
- Crítica.

Recomendación concreta:
- Incorporar reservas por tarea y políticas de liberación, consumo y reverso.

## 7.4 Desactivación sin dependencias

Descripción:
- Fincas, lotes y usuarios pueden desactivarse sin validación de dependencias activas.

Módulos afectados:
- Producción.
- Usuarios.
- Tareas.
- Ventas.
- Pagos.

Impacto operativo:
- Se desordenan responsabilidades y estructuras activas.

Impacto técnico:
- Se rompen invariantes del dominio.

Impacto financiero:
- Riesgo de pagos o ventas ligados a entidades cerradas impropiamente.

Prioridad:
- Crítica.

Recomendación concreta:
- Crear un servicio transversal de “bloqueos de cierre/desactivación” por entidad.

## 7.5 Ausencia de tesorería real

Descripción:
- No existe caja, banco, cartera ni pagos a proveedor.

Módulos afectados:
- Compras.
- Ventas.
- Pagos/Nómina.

Impacto operativo:
- El sistema no controla flujo de dinero.

Impacto técnico:
- Los estados `PAGADA` o recibos aprobados no significan movimiento financiero real.

Impacto financiero:
- Riesgo máximo de descuadre entre operación y caja.

Prioridad:
- Crítica.

Recomendación concreta:
- Crear un contexto `Tesoreria` con movimientos, cuentas, conciliación y enlace obligatorio a cobros/pagos.

## 7.6 Inconsistencia estructural de `periodo_id`

Descripción:
- El modelo exige `periodo_id`, el servicio permite `null` y el frontend ofrece opción `(General)`.

Módulos afectados:
- Tareas.
- Producción.
- Frontend de creación de tareas.

Impacto operativo:
- Riesgo de tareas mal clasificadas o errores intermitentes según entorno.

Impacto técnico:
- Inconsistencia de contrato entre modelo, servicio y UI.

Impacto financiero:
- Bajo directo, alto indirecto por mala trazabilidad.

Prioridad:
- Alta.

Recomendación concreta:
- Unificar el contrato y migrar datos existentes.

## 7.7 Pagos FE/BE con DTO inconsistente en perfil propio

Descripción:
- `MiPerfil.jsx` espera `estado` y `recibo_pdf_path`; backend devuelve `estado_pago` y no envía recibo en ese DTO.

Módulos afectados:
- Usuarios.
- Pagos/Nómina.
- Frontend de perfil.

Impacto operativo:
- Perfil incompleto o engañoso para trabajador.

Impacto técnico:
- Contrato roto entre frontend y backend.

Impacto financiero:
- Bajo directo, medio en confianza operativa.

Prioridad:
- Alta.

Recomendación concreta:
- Versionar DTOs y alinear el frontend con el backend real.

## 7.8 Backend más permisivo que la UI en compras y producción

Descripción:
- El técnico tiene lecturas o escrituras soportadas en backend que no existen como ruta en frontend.

Módulos afectados:
- Producción.
- Compras.
- Seguridad funcional.

Impacto operativo:
- La matriz de permisos es ambigua.

Impacto técnico:
- Coste de mantenimiento alto por capacidades “fantasma”.

Impacto financiero:
- Medio por errores de operación delegada.

Prioridad:
- Media-Alta.

Recomendación concreta:
- Publicar una matriz de permisos única y alinear FE/BE.

## 7.9 Dominio híbrido y deprecado en inventario y reportes

Descripción:
- `InventarioLote` sigue en modelos mientras el backend declara el dominio simplificado; reportes de producción ya están marcados como deprecados.

Módulos afectados:
- Inventario.
- Reportes.
- Tareas.

Impacto operativo:
- La operación no sabe qué nivel de trazabilidad es realmente soportado.

Impacto técnico:
- Código muerto y contratos ambiguos.

Impacto financiero:
- Medio por mala trazabilidad de insumos críticos.

Prioridad:
- Alta.

Recomendación concreta:
- Eliminar lo muerto o reactivarlo completo; no mantener estados intermedios en dominio.

## 7.10 Falta de contexto de Producción Comercial

Descripción:
- La producción cosechada está embebida en la tarea y salta directo a ventas.

Módulos afectados:
- Tareas.
- Ventas.
- Producción.

Impacto operativo:
- No existe un punto claro para clasificar, bloquear o aprobar fruta.

Impacto técnico:
- Se mezclan responsabilidades operativas y comerciales.

Impacto financiero:
- Alto por errores de disponibilidad y venta.

Prioridad:
- Crítica.

Recomendación concreta:
- Crear un módulo intermedio entre `Tareas` y `Ventas`.

# 9. Ejemplos completos de funcionamiento

## 9.1 Abastecimiento -> inventario -> tarea

Escenario:
- Se compra fertilizante para nutrición del lote `L-03` de pitahaya amarilla.

Cómo funciona hoy:
1. Se crea una compra confirmada al proveedor.
2. `Compras` registra la entrada en inventario.
3. Se crea una tarea de nutrición y se agregan items planificados.
4. La tarea queda lista para ejecutarse.

Qué falla hoy:
- El stock entra bien, pero no se reserva para esa tarea.
- Otra tarea puede comprometer el mismo fertilizante.
- No existe cuenta por pagar al proveedor.

Cómo debería funcionar en V2:
1. Compra en borrador.
2. Confirmación y recepción física.
3. Generación automática de cuenta por pagar.
4. Reserva parcial del stock al aprobar la tarea.
5. Consumo definitivo al verificar.

## 9.2 Tarea -> consumo -> verificación

Escenario:
- Se ejecuta una labor fitosanitaria con control de carencia y reingreso.

Cómo funciona hoy:
1. Se crea la tarea con detalle BPA.
2. Se asigna el insumo fitosanitario.
3. El trabajador completa la tarea.
4. El técnico verifica y ahí se descuenta inventario.

Qué falla hoy:
- Si la tarea queda `Completada` y nadie verifica, el consumo nunca se vuelve definitivo.
- No hay reserva previa.
- No existe rechazo técnico formal si la aplicación fue incorrecta.

Cómo debería funcionar en V2:
1. Reserva del fitosanitario al aprobar la tarea.
2. Registro de ejecución real con lote de insumo y condiciones.
3. Verificación técnica con opción aprobar, rechazar o pedir corrección.
4. Consumo definitivo y trazabilidad por lote de producto.

## 9.3 Cosecha -> producción -> aprobación comercial -> venta

Escenario:
- Se cosecha fruta del lote `L-05` para exportación y nacional.

Cómo funciona hoy:
1. La tarea de cosecha se completa con clasificación simplificada.
2. Si queda `Completada`, ventas ya puede verla como disponibilidad.
3. Se crea la venta.

Qué falla hoy:
- La fruta puede venderse sin validación técnica final.
- No existe estado `Aprobada_para_venta`.
- No existe lote comercial trazable.

Cómo debería funcionar en V2:
1. La cosecha genera un `Registro de Producción` en estado `Registrada`.
2. Técnica valida y pasa a `Verificada`.
3. Comercial aprueba y pasa a `Aprobada_para_venta`.
4. Ventas solo consume registros aprobados.

## 9.4 Venta -> liquidación -> cuenta por cobrar -> cobro

Escenario:
- Se entrega fruta a un cliente exportador con liquidación posterior.

Cómo funciona hoy:
1. Se crea venta `PENDIENTE`.
2. Se liquida y pasa a `LIQUIDADA`.
3. Si se registra pago, pasa a `PAGADA`.

Qué falla hoy:
- No existe cuenta por cobrar.
- No existe cobro parcial.
- No existe ingreso de caja o banco.

Cómo debería funcionar en V2:
1. La entrega crea documento comercial.
2. La liquidación fija saldo.
3. Se genera cuenta por cobrar.
4. Tesorería registra el cobro total o parcial.
5. La venta se marca `Cobrada` solo cuando Tesorería confirma cancelación.

## 9.5 Tareas ejecutadas -> nómina -> pago

Escenario:
- Un trabajador ejecuta tareas martes y miércoles; el técnico verifica el lunes siguiente.

Cómo funciona hoy:
1. La tarea se completa en la fecha real.
2. La nómina semanal busca tareas `Verificada`.
3. Si la verificación cayó en la siguiente semana, el pago se desplaza.

Qué falla hoy:
- La semana de nómina no refleja la semana trabajada.
- Aprobar la nómina no genera pago real.

Cómo debería funcionar en V2:
1. Nómina consolida por fecha operativa.
2. Técnica sigue verificando calidad, pero sin alterar la semana trabajada.
3. Tesorería ejecuta el pago real y registra el egreso.

## 9.6 Usuario esporádico -> asignación -> pago -> desactivación correcta

Escenario:
- Se crea un trabajador esporádico para una semana de cosecha.

Cómo funciona hoy:
1. Se crea como `Esporadico`.
2. Se asigna a tareas.
3. Participa en nómina.
4. Se podría desactivar manualmente en cualquier momento.

Qué falla hoy:
- La desactivación no valida tareas activas ni nóminas pendientes.

Cómo debería funcionar en V2:
1. Perfil laboral temporal con vigencia.
2. Bloqueo de desactivación mientras haya tareas abiertas, préstamos o nómina no pagada.
3. Cierre formal del vínculo operativo al terminar el ciclo.

## 9.7 Préstamo de herramienta -> devolución / daño / pérdida

Escenario:
- Se entrega una tijera de poda a un trabajador para una jornada.

Cómo funciona hoy:
1. El backend soporta préstamo y devolución.
2. El frontend no tiene flujo visible completo.

Qué falla hoy:
- La operación real no está cerrada en UI.
- No hay tablero de herramientas prestadas como módulo operativo principal.

Cómo debería funcionar en V2:
1. Préstamo desde tarea o desde inventario.
2. Estado visible `Prestada`.
3. Devolución normal, dañada o extraviada con movimiento y responsable.
4. Bloqueo de desactivación de usuario si tiene préstamo abierto.

# 10. Rediseño funcional propuesto

Nueva organización de contextos:

1. Estructura Productiva
- Fincas.
- Lotes.
- Campañas/Cosechas.
- Fases o periodos.

2. Operación Agrícola
- Planificación de tareas.
- Asignación.
- Ejecución.
- Verificación técnica.
- Novedades.

3. Inventario y Recursos
- Insumos.
- Herramientas.
- Equipos.
- Reservas.
- Movimientos.
- Préstamos.

4. Producción Registrada
- Resultado de cosecha por tarea.
- Clasificación técnica.
- Bloqueos y observaciones.

5. Producción Comercial
- Aprobación para venta.
- Lotes comerciales.
- Disponibilidad comercial.

6. Compras y Abastecimiento
- Requerimientos.
- Orden/compra.
- Recepción.
- Cuenta por pagar.

7. Ventas y Cartera
- Entrega.
- Liquidación.
- Cuenta por cobrar.
- Cobros.

8. Nómina
- Periodos.
- Consolidación.
- Ajustes.
- Aprobación.

9. Tesorería
- Caja.
- Bancos.
- Ingresos.
- Egresos.
- Conciliación básica.

10. Usuarios y Seguridad
- Accesos.
- Perfil laboral.
- Dependencias operativas.

Qué debe quedarse:
- Auth y RBAC.
- Estructura base de tareas.
- Flujo de compra confirmada con entrada de inventario.
- Flujo base de liquidación de ventas.
- Maestros de clientes y proveedores.

Qué debe dividirse:
- `Pagos` en `Nomina` y `Tesoreria`.
- Producción embebida en tarea hacia `Produccion Registrada` y `Produccion Comercial`.

Qué debe moverse:
- El “pago” de venta debe moverse desde `Ventas` hacia `Tesoreria`.
- El “pago” de nómina debe moverse desde aprobación de nómina hacia tesorería.

Qué debe eliminarse:
- Componentes muertos del dominio FEFO si no se van a usar.
- Página huérfana de detalle de venta si todo será modal.
- Contratos DTO inconsistentes y rutas fantasma.

Qué debe renombrarse:
- `Pagos` actual a `Nomina`.
- `PENDIENTE` de venta a `ENTREGADA` o equivalente.
- `CONFIRMADA` de compra debe convivir con estados financieros posteriores.

Fronteras recomendadas:
- `Tareas` no debe decidir disponibilidad comercial.
- `Ventas` no debe decidir impacto financiero.
- `Nómina` no debe ejecutar egresos.
- `Producción` estructural no debe cerrar campañas sin consultar tareas, producción comercial y ventas.

# 11. Organización visual de pantallas del nuevo dominio

## A. Producción

### A.1 Listado de fincas
- Navegación: `Producción / Fincas`.
- Filtros: estado, ubicación, con campaña activa, texto libre.
- Tabla: `Finca | Hectáreas | Lotes activos | Campaña activa | Tareas abiertas | Estado | Acciones`.
- Panel lateral: KPIs de superficie, lotes bloqueados y campañas por cerrar.
- Botones: `Nueva finca`, `Exportar`, `Desactivar`, `Ver detalle`.
- Modales: crear/editar finca y confirmación de desactivación con dependencias.
- Ejemplo: `Magdalena Norte | 12.5 ha | 8 | Cosecha 2026-1 | 14 | Activa`.

### A.2 Detalle de finca
- Navegación: `Producción / Fincas / Magdalena Norte`.
- Filtros: estado de lote, campaña, técnico responsable.
- Panel resumen: superficie, ubicación, número de lotes, campaña activa, alertas.
- Tabla principal: `Lote | Ha | Plantas | Estado | Tareas abiertas | Producción pendiente | Acciones`.
- Pestañas: `Lotes`, `Campañas`, `Historial`, `Dependencias`.
- Botones: `Nuevo lote`, `Nueva campaña`, `Bloquear finca`.
- Modales: crear lote, crear campaña, ver dependencias.

### A.3 Detalle de lote
- Navegación: `Producción / Fincas / Magdalena Norte / Lote L-03`.
- Filtros: campaña, estado de tarea, rango de fechas.
- Panel resumen: superficie, plantas, fecha de siembra, estado, campaña activa.
- Tabla de operación: `Tarea | Tipo | Fecha | Estado | Responsable | Producción | Acciones`.
- Panel lateral: consumo acumulado, producción registrada, ventas vinculadas, alertas.
- Botones: `Crear tarea`, `Editar lote`, `Inactivar`.
- Modales: edición, vista de dependencias, cierre de lote.

### A.4 Campaña/cosecha activa
- Navegación: `Producción / Campañas / Cosecha 2026-1`.
- Filtros: periodo, lote, estado, técnico.
- Panel resumen: fechas, progreso, tareas abiertas, producción registrada, fruta aprobada, ventas abiertas.
- Tabla: `Periodo | Tareas | Completadas | Verificadas | Producción | Estado`.
- Pestañas: `Resumen`, `Tareas`, `Producción`, `Ventas vinculadas`, `Bloqueos de cierre`.
- Botones: `Crear periodo`, `Ver tablero`, `Cerrar campaña`.
- Modales: crear periodo, confirmar cierre, ver bloqueos.

### A.5 Cierre de campaña
- Navegación: desde detalle de campaña.
- Panel de validación: tareas pendientes, producción sin verificar, fruta no aprobada, ventas abiertas, cartera abierta.
- Tabla: `Regla | Estado | Evidencia | Acción sugerida`.
- Botones: `Resolver pendientes`, `Cerrar campaña`, `Cancelar`.
- Modal: cierre con fecha, motivo y resumen de impacto.
- Ejemplo: `Bloqueado por 3 tareas en progreso y 1 venta liquidada no cobrada`.

## B. Tareas

### B.1 Tablero/listado de tareas
- Navegación: `Tareas`.
- Filtros: finca, lote, campaña, tipo, estado, responsable, fecha.
- Vista: tarjetas por estado y tabla `ID | Tipo | Lote | Fecha operativa | Estado | Asignados | Acciones`.
- KPIs: borrador, planificadas, asignadas, en progreso, completadas, verificadas, rechazadas, canceladas.
- Botones: `Nueva tarea`, `Exportar`, `Ver tablero`.
- Modales: crear tarea rápida y filtros avanzados.

### B.2 Crear tarea
- Navegación: modal o página `Tareas / Nueva`.
- Formulario: finca, lote, campaña, periodo, tipo de labor, prioridad, fecha operativa plan, responsable, cuadrilla.
- Sección técnica: detalle BPA por tipo de actividad.
- Sección recursos: items planificados, herramientas, equipo y disponibilidad/reserva.
- Botones: `Guardar borrador`, `Planificar`, `Asignar y publicar`.
- Validaciones visibles: coherencia finca-lote-campaña, carencia, reingreso y stock disponible.

### B.3 Detalle de tarea
- Navegación: `Tareas / #145`.
- Panel resumen: tipo, lote, campaña, estado, fecha plan, fecha operativa real, creador, asignados.
- Pestañas: `Resumen`, `Ejecución`, `Consumos`, `Novedades`, `Historial`.
- Tabla de recursos: `Item | Planificado | Reservado | Consumido real | Unidad | Estado`.
- Botones: `Editar`, `Asignar`, `Iniciar`, `Completar`, `Verificar`, `Rechazar`, `Cancelar`.
- Modales: asignación, registrar ejecución, verificación, rechazo, novedades.

### B.4 Verificar tarea
- Navegación: desde detalle.
- Panel superior: evidencias, ejecución real, diferencias contra lo planificado.
- Tabla de chequeo: `Regla técnica | Resultado | Observación`.
- Tabla de consumos: `Item | Reservado | Consumido real | Ajuste | Impacto`.
- Botones: `Verificar`, `Rechazar`, `Solicitar corrección`.
- Modal: confirmación con resumen de impactos sobre inventario, producción y nómina.

### B.5 Registrar ejecución
- Navegación: modal desde detalle o vista trabajador.
- Formulario: inicio real, fin real, cuadrilla, observaciones, novedades, evidencias.
- Sección técnica variable por tipo: poda, maleza, nutrición, fitosanitario, enfundado, cosecha.
- Sección de consumos reales: cantidades, lote de insumo, incidencias.
- Botones: `Guardar avance`, `Completar tarea`.
- Validaciones: campos obligatorios según labor y consistencia temporal.

### B.6 Consumo planificado y real
- Navegación: pestaña dentro de tarea.
- Tabla: `Item | Stock real | Reservado global | Disponible | Planificado | Reservado tarea | Real consumido | Diferencia`.
- Panel lateral: alertas de faltante y sugerencia de compra.
- Botones: `Reservar`, `Liberar`, `Ajustar`, `Solicitar abastecimiento`.
- Modal: reserva manual o ajuste por verificación.

## C. Inventario

### C.1 Listado de inventario
- Navegación: `Inventario`.
- Filtros: categoría, activos, stock bajo, con reservas, texto.
- Tabla: `Item | Categoría | Stock real | Reservado | Disponible | Unidad | Estado | Acciones`.
- KPIs: total items, stock bajo, prestados, reservas abiertas.
- Botones: `Nuevo item`, `Ajuste`, `Ver movimientos`.
- Modales: alta de item y ajuste.

### C.2 Detalle de item
- Navegación: `Inventario / Urea`.
- Panel resumen: categoría, fabricante, stock real, reservado, disponible, mínimo.
- Pestañas: `Resumen`, `Lotes`, `Movimientos`, `Reservas`, `Préstamos`.
- Tabla de reservas: `Tarea | Fecha | Cantidad | Estado`.
- Botones: `Editar`, `Ajustar`, `Crear lote`, `Bloquear item`.
- Modales: edición, ajuste, nueva reserva, nuevo lote.

### C.3 Reservas
- Navegación: `Inventario / Reservas`.
- Filtros: tarea, item, estado, fecha.
- Tabla: `Reserva | Item | Tarea | Cantidad | Fecha | Estado | Acciones`.
- Estados visibles: `Activa`, `Consumida`, `Liberada`, `Vencida`.
- Botones: `Nueva reserva`, `Liberar`, `Ver tarea`.
- Modal: detalle de reserva con trazabilidad.

### C.4 Movimientos
- Navegación: `Inventario / Movimientos`.
- Filtros: tipo, item, fecha, referencia.
- Tabla: `Fecha | Tipo | Item | Cantidad | Unidad | Referencia | Usuario`.
- Panel lateral: resumen por tipo y consumo por periodo.
- Botones: `Exportar`, `Ver referencia`, `Ajuste manual`.

### C.5 Préstamos y devoluciones
- Navegación: `Inventario / Herramientas prestadas`.
- Filtros: trabajador, estado, herramienta, tarea.
- Tabla: `Herramienta | Trabajador | Tarea | Fecha salida | Fecha devolución | Estado | Acciones`.
- Botones: `Prestar`, `Registrar devolución`, `Marcar daño`, `Marcar pérdida`.
- Modales: préstamo, devolución, daño/pérdida con costo y responsable.

## D. Compras

### D.1 Listado de compras
- Navegación: `Compras`.
- Filtros: proveedor, estado, fecha, vencimiento, texto.
- Tabla: `Compra | Proveedor | Fecha | Total | Estado operativo | Estado financiero | Saldo | Acciones`.
- KPIs: borradores, confirmadas, parciales, pagadas, vencidas.
- Botones: `Nueva compra`, `Ver proveedores`, `Exportar`.
- Modal: detalle rápido o pago a proveedor.

### D.2 Nueva compra
- Navegación: `Compras / Nueva`.
- Formulario: proveedor, fecha, documento, condición de pago, items, observaciones.
- Tabla de detalle: `Item | Cantidad | Unidad | Costo unitario | Subtotal`.
- Panel lateral: total, impuestos, fecha de vencimiento, impacto de inventario.
- Botones: `Guardar borrador`, `Confirmar compra`, `Anular`.

### D.3 Detalle de compra
- Navegación: `Compras / OC-2026-014`.
- Panel resumen: proveedor, documento, fecha, estado, total, saldo.
- Pestañas: `Detalle`, `Recepción`, `Pagos`, `Movimientos`.
- Tabla de items: `Item | Cantidad | Recibido | Unidad | Costo | Estado`.
- Botones: `Registrar recepción`, `Registrar pago`, `Anular`.
- Modales: recepción parcial, pago, anulación.

### D.4 Estado financiero de compra
- Navegación: pestaña dentro de detalle o listado específico.
- Tabla: `Documento | Total | Pagado | Saldo | Vencimiento | Estado | Acciones`.
- Panel lateral: cuentas por pagar abiertas y vencidas.
- Botones: `Registrar pago`, `Refinanciar`, `Ver tesorería`.

## E. Producción comercial

### E.1 Registros de producción
- Navegación: `Producción comercial / Registros`.
- Filtros: finca, lote, campaña, estado, fecha de cosecha.
- Tabla: `Registro | Lote | Tarea origen | Fecha | Kg/Gavetas | Estado | Acciones`.
- Estados visibles: `Registrada`, `Verificada`, `Aprobada_para_venta`, `Bloqueada`.
- Botones: `Ver detalle`, `Verificar`, `Bloquear`, `Aprobar`.

### E.2 Clasificaciones
- Navegación: `Producción comercial / Clasificaciones`.
- Filtros: tipo de entrega, calidad, causa de rechazo, lote.
- Tabla: `Registro | Exportación | Nacional | Rechazo | Observaciones | Acciones`.
- Panel lateral: saldo comercial por calidad.
- Botones: `Editar clasificación`, `Adjuntar evidencia`, `Reprocesar`.

### E.3 Aprobación para venta
- Navegación: desde detalle de registro.
- Panel superior: origen, verificación técnica, clasificación, alertas fitosanitarias.
- Tabla: `Calidad | Cantidad | Disponible comercial | Bloqueada`.
- Botones: `Aprobar para venta`, `Bloquear lote`, `Enviar a reproceso`.
- Modal: aprobación comercial con usuario, fecha y observación.

## F. Ventas

### F.1 Listado de ventas
- Navegación: `Ventas`.
- Filtros: cliente, estado, fecha, vencimiento, tipo.
- Tabla: `Venta | Cliente | Fecha | Entregado | Liquidado | Cobrado | Estado | Acciones`.
- KPIs: borrador, entregadas, liquidadas, parciales, cobradas, vencidas.
- Botones: `Nueva venta`, `Ver clientes`, `Exportar`.

### F.2 Nueva venta
- Navegación: `Ventas / Nueva`.
- Formulario: cliente, condición de pago, tipo de venta, fecha de entrega.
- Tabla de orígenes: `Registro aprobado | Lote | Calidad | Disponible | Cantidad a entregar`.
- Panel lateral: total estimado, saldo por cobrar proyectado y alertas.
- Botones: `Guardar borrador`, `Registrar entrega`, `Cancelar`.

### F.3 Liquidación
- Navegación: modal desde detalle.
- Tabla principal: `Origen | Entregado | Útil | Devuelto | Merma | Saldo`.
- Tabla de reclasificación: `Tipo | Origen | Destino | Cantidad`.
- Botones: `Guardar liquidación`, `Reabrir`, `Cancelar`.
- Validación visible: la suma debe cuadrar exactamente.

### F.4 Cobros
- Navegación: `Ventas / Cobros`.
- Filtros: cliente, estado de cartera, vencimiento, caja/banco.
- Tabla: `Venta | Cliente | Saldo | Vencimiento | Último cobro | Estado | Acciones`.
- Botones: `Registrar cobro`, `Aplicar nota`, `Ver tesorería`.
- Modal: cobro total/parcial con método, cuenta y soporte.

### F.5 Cuentas por cobrar
- Navegación: `Ventas / Cartera`.
- Panel resumen: total cartera, vencida, por vencer, recuperada.
- Tabla: `Documento | Cliente | Fecha | Total | Saldo | Días vencido | Estado`.
- Botones: `Cobrar`, `Refinanciar`, `Bloquear cliente`.

## G. Nómina

### G.1 Periodos
- Navegación: `Nómina / Periodos`.
- Filtros: semana, finca, campaña, estado.
- Tabla: `Periodo | Fecha inicio | Fecha fin | Trabajadores | Total | Estado | Acciones`.
- Botones: `Consolidar`, `Abrir periodo`, `Exportar`.

### G.2 Consolidación
- Navegación: modal o página `Nómina / Consolidar`.
- Formulario: semana, finca/campaña, política de corte, incluir esporádicos.
- Tabla previa: `Trabajador | Tareas operativas | Días | Base | Ajustes | Total`.
- Botones: `Consolidar`, `Guardar borrador`, `Cancelar`.

### G.3 Detalle de trabajador
- Navegación: `Nómina / Periodo 2026-W14 / Juan Pérez`.
- Panel resumen: tareas, días, horas, base, ajustes, anticipos, saldo.
- Tabla: `Fecha operativa | Tarea | Lote | Tipo | Unidad de pago | Valor`.
- Botones: `Editar`, `Registrar anticipo`, `Ver historial`.

### G.4 Ajustes
- Navegación: pestaña dentro del detalle.
- Tabla: `Concepto | Tipo | Valor | Motivo | Responsable`.
- Botones: `Agregar ajuste`, `Agregar descuento`, `Agregar anticipo`.
- Modal: creación y edición de movimiento de nómina.

### G.5 Aprobación
- Navegación: `Nómina / Periodo`.
- Panel de validación: trabajadores incompletos, dependencias, cambios pendientes.
- Botones: `Aprobar nómina`, `Reabrir borrador`, `Enviar a tesorería`.
- Modal: aprobación con usuario, fecha y observaciones.

### G.6 Pago
- Navegación: `Nómina / Pagos`.
- Tabla: `Trabajador | Total aprobado | Pagado | Saldo | Método | Estado`.
- Botones: `Pagar`, `Emitir recibo`, `Ver egreso`.
- Modal: ejecución de pago en caja/banco.

## H. Tesorería

### H.1 Caja/bancos
- Navegación: `Tesorería`.
- Panel resumen: saldo caja, saldo bancos, ingresos del día, egresos del día.
- Tabla: `Cuenta | Tipo | Saldo actual | Moneda | Estado | Acciones`.
- Botones: `Nueva caja`, `Nueva cuenta`, `Transferencia`, `Conciliar`.

### H.2 Movimientos
- Navegación: `Tesorería / Movimientos`.
- Filtros: cuenta, tipo, fecha, referencia.
- Tabla: `Fecha | Cuenta | Tipo | Monto | Referencia | Módulo origen | Usuario`.
- Botones: `Registrar ingreso`, `Registrar egreso`, `Ver documento`.

### H.3 Pagos a proveedor
- Navegación: `Tesorería / Pagos proveedor`.
- Tabla: `Compra | Proveedor | Saldo | Vencimiento | Cuenta origen | Estado`.
- Botones: `Registrar pago`, `Aplicar abono`, `Ver compra`.
- Modal: egreso financiero vinculado a cuenta por pagar.

### H.4 Cobros de ventas
- Navegación: `Tesorería / Cobros`.
- Tabla: `Venta | Cliente | Saldo | Cuenta destino | Último cobro | Estado`.
- Botones: `Registrar cobro`, `Aplicar nota`, `Ver venta`.
- Modal: ingreso financiero vinculado a cuenta por cobrar.

## I. Usuarios

### I.1 Listado
- Navegación: `Usuarios`.
- Filtros: rol, tipo, estado, con tareas activas, texto.
- Tabla: `Usuario | Rol | Tipo | Estado | Tareas activas | Nómina pendiente | Acciones`.
- Botones: `Nuevo usuario`, `Exportar`, `Desactivar`.

### I.2 Detalle
- Navegación: `Usuarios / Juan Pérez`.
- Panel resumen: rol, tipo, estado, fecha de ingreso, dependencias activas.
- Pestañas: `Perfil`, `Tareas`, `Nómina`, `Préstamos`, `Historial`.
- Botones: `Editar`, `Bloquear`, `Desactivar`.

### I.3 Perfil laboral
- Navegación: pestaña dentro del detalle.
- Campos: modalidad, salario base, unidad de pago, vigencia, supervisor, observaciones.
- Botones: `Editar perfil laboral`, `Cerrar vínculo`, `Registrar anticipo`.

### I.4 Historial operativo
- Navegación: pestaña dentro del detalle.
- Tabla: `Fecha | Módulo | Acción | Referencia | Resultado`.
- Filtros: rango, módulo, tipo de evento.
- Botones: `Exportar`, `Ver detalle`.

### I.5 Restricciones de desactivación
- Navegación: modal al desactivar.
- Tabla: `Dependencia | Cantidad | Evidencia | Acción requerida`.
- Botones: `Resolver pendientes`, `Desactivar`, `Cancelar`.
- Ejemplo: `2 tareas en progreso`, `1 préstamo abierto`, `1 nómina aprobada no pagada`.

# 12. Backlog de correcciones y rediseño

## Fase 1 = integridad crítica

Objetivo:
- Evitar decisiones operativas y financieras incorrectas con la base actual.

Cambios backend:
- Hacer que ventas use solo fruta verificada o, como mínimo transitorio, solo `Verificada`.
- Cambiar nómina para usar fecha operativa real.
- Bloquear desactivación de finca, lote y usuario con dependencias activas.
- Hacer cumplir `puedeCerrar` al cerrar cosecha.
- Corregir inconsistencia de `periodo_id`.
- Crear unique compuesto de lote por finca.

Cambios frontend:
- Corregir rutas rotas de producción.
- Corregir DTO de pagos en `MiPerfil`.
- Corregir navegación de `DetalleUsuario`.
- Alinear visibilidad de acciones según nuevo backend.

Migraciones de datos necesarias:
- Poblar `fecha_operativa` desde `fecha_fin_real` o `fecha_programada` según disponibilidad.
- Normalizar tareas con `periodo_id` nulo.
- Deduplicar lotes si existen repeticiones por finca.

Riesgos:
- Cambios de comportamiento inmediato en ventas y nómina.

Dependencias:
- Pruebas de regresión sobre tareas, ventas y pagos.

## Fase 2 = cierre operativo

Objetivo:
- Cerrar el circuito técnico-operativo sin llegar todavía al cierre administrativo completo.

Cambios backend:
- Crear `registro_produccion`.
- Crear estados de producción.
- Introducir reservas de inventario.
- Crear rechazo y corrección de tarea.
- Completar flujo de préstamos de herramientas.

Cambios frontend:
- Tableros de reservas.
- Pantallas de producción comercial.
- UI completa de préstamos, devoluciones, daño y pérdida.
- Habilitar o retirar definitivamente módulos de técnico en producción/compras.

Migraciones de datos necesarias:
- Backfill de producciones desde `tarea.detalles` de cosecha.
- Backfill de reservas vacías para tareas abiertas.

Riesgos:
- Complejidad alta de migración del dominio de cosecha.

Dependencias:
- Fase 1 cerrada.

## Fase 3 = cierre administrativo

Objetivo:
- Incorporar cuentas por cobrar, cuentas por pagar y tesorería.

Cambios backend:
- Crear `Tesoreria`, `CuentasPorCobrar`, `CuentasPorPagar`.
- Separar `Nomina` de `Tesoreria`.
- Hacer que pagos de ventas y compras pasen por tesorería.
- Añadir estado `Pagada` a nómina o entidad de ejecución de pago.

Cambios frontend:
- Módulo Tesorería.
- Cartera de ventas.
- Estado financiero de compras.
- Flujo de pago real de nómina.

Migraciones de datos necesarias:
- Convertir ventas `LIQUIDADA` no cobradas en cartera abierta.
- Convertir compras confirmadas en obligaciones por pagar según regla de negocio.
- Marcar nóminas aprobadas históricas como “sin conciliación financiera”.

Riesgos:
- Requiere definición operativa y financiera con el negocio.

Dependencias:
- Fase 2 cerrada y políticas administrativas definidas.

## Fase 4 = mejoras gerenciales / reportes / UX

Objetivo:
- Llevar el sistema de operativo confiable a sistema gerencial útil.

Cambios backend:
- Reportes por rendimiento de lote, costo por tarea, consumo por campaña, productividad por trabajador, cartera y CxP.
- Parametrización de periodos, políticas de nómina y métricas de cultivo.

Cambios frontend:
- Dashboards gerenciales.
- Reportes exportables.
- Mejoras de navegación transversal entre módulos.
- Vistas móviles para supervisor de campo y técnico.

Migraciones de datos necesarias:
- Catálogos y tableros históricos.

Riesgos:
- Si se hace antes del cierre operativo y administrativo, solo embellece un dominio roto.

Dependencias:
- Fases 1, 2 y 3 cerradas.

# 13. Conclusión final

Qué tipo de sistema es hoy realmente:
- Es un sistema operativo agrícola centrado en tareas, con compras, ventas y nómina básica alrededor.
- No es aún un sistema integral agronómico-financiero confiable.

Qué le falta para ser un sistema confiable:
- Reglas de cierre fuertes.
- Producción comercial independiente.
- Reservas de inventario.
- Tesorería.
- Cartera y cuentas por pagar.
- Coherencia total entre frontend y backend.

Qué tan lejos está del dominio objetivo:
- Está relativamente cerca en estructura operativa.
- Está a media distancia en disciplina de tareas e inventario real.
- Está lejos en producción comercial, tesorería y cierre administrativo.

Si conviene evolucionar sobre la base actual o rediseñar partes:
- Sí conviene evolucionar sobre la base actual.
- No conviene conservar intactos los contextos de `Pagos`, `Ventas` y producción embebida en tareas.
- Conviene reutilizar autenticación, maestros, tareas base, compras transaccionales y liquidación de ventas.
- Conviene rediseñar con fuerza Producción Comercial, Inventario reservado, Tesorería y reglas de cierre.

Dictamen final:
- La base actual es útil y rescatable.
- La integridad de negocio todavía no es suficiente para confiar en ella como sistema de control total de la operación de pitahaya amarilla.
- La V2 debe construirse como evolución fuerte sobre esta base, no como maquillaje del estado actual.
