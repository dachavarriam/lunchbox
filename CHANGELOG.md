# Changelog

Registro de trabajo de seguridad/privacidad (rama `security-upgrades`) y de las mejoras funcionales que le siguieron (rama `functional-upgrades`) — ambas ya fusionadas a `main`. Sirve de base para documentación formal más adelante.

## [Unreleased]

### 2026-12-09 — el toast "Agregado" tapaba el botón flotante de "Ver pedido"

- **fix(ux):** `.toast` y `.floating-cart` quedaban casi a la misma altura (`bottom: 25px` vs `22px`), así que cada vez que se agregaba un platillo el aviso "Agregado: …" aparecía encima del botón flotante del carrito, tapando el conteo y el total. Ahora, solo cuando el carrito flotante está presente en la página (`body:has(.floating-cart)`), el toast sube lo suficiente para no superponerse — en escritorio y en el nav móvil con barra inferior. En Admin/Cocina, donde no existe carrito flotante, el toast no cambió de posición.
  Archivos: `app/globals.css`.
  Verificado en vivo (viewport móvil 375×812): se agregó un platillo y el toast quedó claramente arriba del botón "Ver pedido", sin tapar el conteo ni el total.

### 2026-12-06 — pago con tarjeta en producción, cancelación/reembolso real, y limpieza de UX pendiente

Cierre de la integración de Cybersource/BAC (semanas de 404 en `/pts/v2/payments`) y respuesta al repaso completo de flujo/UX pedido tras eso.

- **fix(pagos):** la causa raíz de los 404 era el header `Accept` — Cybersource exige `application/hal+json` en `/pts/v2/payments` y `/pts/v2/payments/{id}/refunds`, y el código mandaba `application/json` para todo. Se encontró instalando el SDK oficial de Cybersource e interceptando su request real con axios, y se confirmó contra el Swagger oficial fusionado. `cybersourceRequest` ahora recibe el `Accept` correcto por endpoint.
  Verificado con una transacción real en producción: `201 AUTHORIZED`.
  Archivos: `worker/cybersource.ts`.
- **feat(pagos):** Unified Checkout ya no pide dirección de facturación (`captureMandate: { billingType: "NONE", requestEmail: false, requestPhone: false, requestShipping: false }`) — Pipiro solo necesita los datos de la tarjeta, no una dirección que nunca se usa.
  Archivos: `worker/cybersource.ts`.
- **feat(pagos):** Turnstile en el formulario de pago con tarjeta, y rate limit adicional por IP (3× el límite por usuario) en `payment-batches`, `capture-context` y `card_charge` — el límite por usuario no frena tarjetas robadas probadas desde la misma conexión con cuentas distintas.
  Archivos: `worker/index.ts`, `app/card-payment-form.tsx`, `app/use-turnstile.ts` (reutilizado de login).
- **feat(cancelación):** reescritura completa de la política. Antes: cancelar quedaba bloqueado después del corte. Ahora: **cancelar siempre es posible**; solo cambia cómo se reembolsa — automático a la tarjeta vía `refundPayment` (nueva función, usa `/pts/v2/payments/{id}/refunds`) si es antes del corte, o manual por Administración (abre un `support_request` y queda auditado como `order.refund_manual_required`) si ya es tarde o el pedido está en preparación.
  Archivos: `worker/cybersource.ts` (`refundPayment`), `worker/index.ts` (`POST /api/demo/orders/:id/cancel`), `worker/email.ts` (plantilla `payment_refunded`).
- **feat(ux):** checkbox de alergias con menos fricción — se oculta si el estudiante no tiene alergias registradas, y si ya se confirmó una vez queda pre-marcado (`localStorage`, `pipiro:allergy-ack:v1`) en vez de repetir la fricción en cada pedido.
- **feat(ux):** "Repetir pedido" — repite el último pedido de un estudiante (mismos platillos, opciones y notas) desde su historial.
- **fix(ux):** se reemplazaron todos los `window.confirm`/`window.alert` restantes por diálogos propios de Pipiro (`useConfirmDialog`), incluyendo cancelar pedido, desactivar platillo y eliminar perfil.
- **chore:** se quitó de producción la UI de transferencia bancaria (conciliación manual, subir comprobante) ahora que la tarjeta es el método real; el código se archivó primero en la rama `archive/bank-transfer-ui` por si se retoma.
  Archivos: `app/admin-view.tsx`, `app/prototype-app.tsx` (se quitó `ReceiptUploader`).
- **feat(ux):** línea de Subtotal/ISV (0% por ahora) en el resumen del carrito, para no tener que agregarla después como un cambio visible cuando sí se cobre impuesto.
- `pnpm test` (18 pruebas), `tsc --noEmit` y build sin errores nuevos.

### 2026-12-08 — tipografía más legible, preferencias de notificación y panel de preparación diaria

- **fix(a11y):** 185 reglas de `font-size` en `app/globals.css` estaban entre 7px y 11px — por debajo del mínimo de 11pt que recomienda Apple HIG para cualquier texto legible. Se subieron a 11-13px, salvo 4 insignias circulares de un solo número/ícono (conteo del carrito, flujo de entrega, columna de KDS) donde el tamaño diminuto es intencional.
  Archivos: `app/globals.css`.
- **feat(notificaciones):** preferencias por categoría × canal en "Mi cuenta" — el guardián elige si "Entrega confirmada" y "Respuestas de soporte" le llegan también por correo y/o push (los avisos de pago siempre llegan, no son opcionales). Nuevo `app_users.notification_prefs_json`; `NULL`/ausente significa "todo activado", así que las cuentas existentes no cambian de comportamiento hasta que alguien decida apagar algo.
  Archivos: `migrations/0024_notification_preferences.sql`, `worker/index.ts` (`GET`/`PUT /api/demo/notifications/preferences`, gating en `order_delivered`), `worker/cms.ts` (gating en `support_response`), `app/prototype-app.tsx`, `app/pipiro-shared.tsx`.
  Verificado en vivo: se desmarcó "Push" de entrega, se confirmó el `PUT` y que quedó guardado en D1.
- **feat(admin):** panel "Qué preparar" en Resumen — agrega `order_items` por platillo (y opciones) para el día de entrega que elija Administración, agrupado por Desayuno/Almuerzo, con cantidad total, número de pedidos y las notas de personalización. Antes había que leer pedido por pedido para saber cuánto comprar/cocinar de cada cosa.
  Archivos: `worker/cms.ts` (`GET /api/demo/admin/prep-summary`), `app/admin-view.tsx`.
  Verificado en vivo con un pedido de prueba para el día siguiente: agregó bien las cantidades y mostró la nota de cambio ("sin cebolla").
- `pnpm test` (18 pruebas), `tsc --noEmit` y build sin errores nuevos.

### 2026-11-30 — platillos sin foto: fondo neutro en vez de color arbitrario

- **fix(ux):** las tarjetas de platillo (cuadrícula "Elige tu almuerzo" y el modal de detalle) aplicaban un degradado de color (sunset/avocado/terracotta/etc.) a **todo** platillo, con o sin foto — cuando sí había foto el color quedaba oculto detrás, pero cuando no, se veía un bloque de color sin ningún propósito. Ahora el degradado solo aplica si hay foto; sin foto se usa un fondo crema plano (`#f8f3ec`) con el ícono de cubiertos en gris (`var(--muted)`), sin etiquetas. Verificado visualmente en local con las dos variantes (con/sin foto) una junto a otra.
  Archivos: `app/prototype-app.tsx`, `app/globals.css`.

## 2026-11 — rama `audit-hardening-nov` (fusionada a `main`)

### 2026-11-02 — hallazgos de la pasada final + ajuste de UX en login

A partir de la auditoría final (ver abajo) y de una revisión del usuario de la pantalla de login en vivo:

- **fix(seguridad):** los headers de seguridad (CSP, `X-Frame-Options`, HSTS, `Referrer-Policy`, `Permissions-Policy`) solo se aplicaban a las páginas HTML — las respuestas JSON de `/api/*` y los endpoints que sirven comprobantes/fotos no los llevaban. Se extrajo el enrutador a `handleRequest()` y `fetch()` ahora aplica los headers a **todo** lo que devuelve, sin excepción. Verificado en vivo: `GET /api/public/config` ya trae el header `content-security-policy` completo.
  Archivos: `worker/index.ts`.
- **fix(seguridad):** `GET /_vinext/image` (el optimizador de imágenes de Cloudflare Images) no tenía rate limiting — cada combinación de ancho/formato/calidad es una transformación real y facturable, así que era el único endpoint público sin límite. Ahora tiene el mismo limitador de D1 que el resto (120 solicitudes / 10 min por IP).
  Archivos: `worker/index.ts`.
- **fix(ux):** el widget de Turnstile aparecía *entre* el botón de Google y el formulario de correo (y entre el campo de correo y su botón de enviar) — se sentía como "el jamón de un sándwich", según el usuario, en vez de un paso claro antes de poder continuar. Se movió para que aparezca **después** de cada acción (debajo del botón de Google; debajo de "Enviar código"), nunca interrumpiendo entre dos elementos relacionados. Sin cambio funcional — el botón sigue deshabilitado hasta resolver el reto.
  Archivos: `app/google-login-button.tsx`, `app/email-login-form.tsx`.
- `pnpm test` (11 pruebas), `tsc --noEmit` y `pnpm run lint` sin errores nuevos.

### Checklist de seguridad/privacidad global

A petición del usuario, se creó `~/.claude/CLAUDE.md` (fuera de este repo, aplica a cualquier proyecto futuro con Claude Code) con un checklist de seguridad y privacidad para apps/sitios web, construido cruzando los hallazgos de esta sesión con varios posts de Instagram sobre seguridad de "vibe coding". Es un documento vivo con una sección de "Registro de aprendizajes" para que crezca con cada proyecto en vez de reiniciar desde cero cada vez.

## [Unreleased] — rama `data-minimization-kds` (continuación)

### 2026-10-26 (continuación) — bitácora de accesos sensibles + cerrar el hueco de "entregado sin foto"

El usuario pidió cerrar, de los hallazgos de la revisión anterior, los tres que consideró más importantes: registrar quién revisa datos sensibles, registrar inicios/cierres de sesión (cuidando la privacidad), y quitarle a Cocina la posibilidad de marcar pedidos como entregados sin foto ahora que Entrega ya está operando.

- **feat(auditoría):** `createSession` (usada tanto por Google como por el login por correo) ahora registra en `audit_log` quién inició sesión, cuándo y con qué método (`login.google` / `login.email_otp`), igual que `logout` y `session.revoked` (cuando cierras otra sesión desde "Mi cuenta"). **Decisión de privacidad deliberada: no se guarda la IP** — el objetivo es "quién entró y cuándo", no un historial de ubicaciones/dispositivos; el `user_agent` ya vivía en `auth_sessions`, no se duplicó aquí. Solo se registran eventos exitosos (no intentos fallidos, que ya cubre el rate limiting y registrarlos crearía un historial de "quién intentó entrar como X" sin necesidad real).
- **feat(auditoría):** Admin ahora registra en `audit_log` cuando revisa: la lista de clientes y sus saldos de crédito (`customer_list.viewed`), un comprobante de pago (`payment_receipt.viewed`), o una foto de evidencia de entrega (`delivery_photo.viewed`).
- **feat(admin):** nuevo endpoint `GET /api/demo/admin/audit-log` y panel "Bitácora de actividad" en Configuración — sin esto, todo lo anterior quedaría escrito en D1 pero invisible; ahora Admin puede realmente investigar "¿quién entró y qué revisó?".
- **privacidad:** `audit_log` se purga automáticamente a los 180 días (vía el cron existente) — bitácora de verdad, no una retención indefinida de quién hizo qué.
- **fix(seguridad):** `POST /api/demo/kds/deliver-all` (marcar pedidos "empacados" como entregados en lote, **sin** evidencia fotográfica) quedó restringido a solo `admin` (antes también lo podía usar `kitchen`) y ahora exige sesión reciente (<30 min), igual que las demás acciones que pueden actuar sin dejar prueba de lo que realmente pasó. El botón "Confirmar entregados" se quitó de la pantalla de Cocina — la única forma de marcar un pedido como entregado desde Cocina/Entrega ahora es con foto, por pedido, vía la pantalla de Entrega. El endpoint queda solo como respaldo de Admin para una emergencia operativa, no como atajo de uso diario.
- Verificado en vivo: una sesión de solo `kitchen` recibe 403 en `deliver-all`; una sesión de `admin` reciente puede usarla; una sesión de `admin` con 2 horas de antigüedad recibe `reauth_required`; un login real por OTP generó la fila `login.email_otp`; un logout generó `logout`; ver la lista de clientes generó `customer_list.viewed`; el panel "Bitácora de actividad" se ve y lista todo correctamente, incluyendo acciones antiguas que ya existían (pagos, platillos, etc.) con una etiqueta legible.
  Archivos: `worker/auth.ts` (`createSession`, `logout`, `sessions/:id/revoke`), `worker/cms.ts` (lecturas sensibles + `GET /api/demo/admin/audit-log`), `worker/index.ts` (restricción de `deliver-all`, `pruneAuditLog`), `app/admin-view.tsx` (`AuditLogPanel`), `app/kitchen-view.tsx` y `app/prototype-app.tsx` (quitar `deliverAllPacked`), `app/globals.css`.
- `pnpm test` (11 pruebas), `tsc --noEmit` y `pnpm run lint` sin errores nuevos.

## [Unreleased] — rama `data-minimization-kds`

### 2026-10-26 — revisión de código visible en el navegador + exceso de datos a Cocina/Entrega

El usuario pidió revisar específicamente qué se puede ver con "inspeccionar código fuente" en el navegador y qué podría explotar personal con malas intenciones.

- **Código/bundles públicos:** revisados en producción (HTML de `/login`, bundle JS principal, `sw.js`). Sin comentarios, sin `TODO`/`console.log`/`debugger`, sin rutas ni datos internos filtrados. `/api/public/config` ya no expone la cuenta bancaria sin sesión (confirmado en vivo). Separación de bundles Admin/Cocina sigue sin poder descargarse desde el dominio del Cliente.
- **fix(datos):** `GET /api/demo/kds` reutilizaba el mismo cargador de pedidos que usa Administración (`loadDemoOrders`), así que Cocina y Entrega recibían en la respuesta JSON el correo del padre, método de pago, referencia bancaria, `receipt_object_key`, motivo de rechazo/cancelación, etc. — ninguno de esos campos se usa ni se muestra en esas pantallas (confirmado leyendo el mapeo cliente en `app/prototype-app.tsx`). Ahora esa respuesta solo trae los campos que el ticket realmente necesita (estudiante, aula, platillo, alergia, tiempos, cola de impresión). Verificado en vivo: Cocina se ve idéntico, la respuesta ya no trae ningún dato financiero ni de contacto.
  Archivos: `worker/index.ts` (`GET /api/demo/kds`).
- `pnpm test` (11 pruebas), `tsc --noEmit` y `pnpm run lint` sin errores nuevos.

## [Unreleased] — rama `final-audit`

### 2026-10-23 — auditoría final de seguridad y privacidad (tras Seguridad + Funcional)

Revisión de cierre pedida explícitamente para revisar cómo quedó la plataforma después de los bloques de Seguridad y Funcional. Se encontraron y corrigieron 3 problemas concretos; el resto son notas de endurecimiento sin cambios de código (ver mensaje al usuario con el detalle completo).

- **fix(csp):** `img-src` no incluía `blob:` — la vista previa de foto nueva de `DeliveryOrderCard` (`URL.createObjectURL`) se habría bloqueado en producción por CSP. Nunca se probó en navegador durante el trabajo de "Funcional" (solo se probó el upload real vía `curl`, no el `<img>` de vista previa). Verificado ahora en vivo: una imagen cargada como blob URL carga correctamente bajo el CSP actual, sin violaciones en consola.
  Archivos: `worker/index.ts` (`contentSecurityPolicy`).
- **fix(privacidad):** el código OTP en texto plano quedaba para siempre en `notification_outbox.payload_json` una vez enviado el correo (nunca se limpiaba). Ahora, al marcar un mensaje `login_otp` como `sent`, también se limpia `payload_json`. Cubierto con una prueba nueva.
  Archivos: `worker/email.ts`, `tests/email-outbox.test.mjs`.
- **hardening:** `TURNSTILE_SECRET_KEY` y `RESEND_API_KEY` ya están configurados en producción (confirmado por el usuario durante el trabajo de Seguridad) pero no estaban en `secrets.required`, así que si alguno se borrara por error en el dashboard de Cloudflare, el login y el OTP fallarían **en silencio** (Turnstile sin aplicar, correos sin enviarse) en vez de fallar fuerte. Se agregaron a la lista de requeridos para que una futura ausencia se note de inmediato.
  Archivos: `wrangler.jsonc`, `tests/rendered-html.test.mjs`.
- `pnpm test` (11 pruebas), `tsc --noEmit` y `pnpm run lint` sin errores nuevos.

## [Unreleased] — rama `functional-upgrades` (fusionada a `main`)

### 2026-10-22 — bloque "Funcional": catálogo CSV (ya real) y rol delivery con evidencia fotográfica

- **Catálogo CSV:** se revisó el pendiente "CSV import real (solo parser del lado del cliente)" y resultó estar **desactualizado** — `app/admin-view.tsx`'s `applyImport()` ya llama a los endpoints reales `POST`/`PATCH /api/demo/admin/dishes` (`worker/cms.ts`) por cada fila; el parseo CSV solo ocurre en el navegador para mostrar una vista previa antes de aplicar. Verificado en vivo: un platillo creado vía ese endpoint persiste en D1 local. No se tocó código; se actualizó la nota en "Pendiente" para reflejar la realidad.
- **feat(delivery):** el rol `delivery` (ya invitable desde Administración) ahora tiene una pantalla real, y la entrega exige evidencia fotográfica:
  - Nueva tabla `delivery_confirmations` (foto + lista de pedidos incluidos + quién y cuándo).
  - Nuevo endpoint `POST /api/demo/delivery/confirm` (rol `admin` o `delivery`): toma la misma selección de "pedidos empacados del día más próximo" que ya usaba `kds/deliver-all`, pero exige una foto (mismo validador de firma de archivo que los comprobantes de pago: JPEG/PNG/WebP/HEIC/HEIF, hasta 5 MB), la guarda en el bucket `PAYMENT_RECEIPTS` bajo el prefijo `delivery-photos/`, y además de marcar los pedidos como entregados, registra la confirmación. `GET /api/demo/kds` ahora también es legible por el rol `delivery` (antes solo admin/cocina).
  - La pantalla de Cocina (`/cocina`) ahora distingue: si la sesión tiene **únicamente** el rol `delivery` (no `kitchen` ni `admin`), ve una pantalla de Entrega (`DeliveryView`, en `app/kitchen-view.tsx`) en vez del tablero KDS — lista los pedidos empacados, pide tomar/elegir una foto y confirmar. El botón "Confirmar entregados" de la vista normal de Cocina **no se tocó** (sigue disponible para cocina/admin sin pedir foto, para no interrumpir la operación actual mientras no haya personal con rol delivery asignado).
  - Admin ganó un panel nuevo ("Evidencia de entregas", en Configuración) que lista las confirmaciones con fecha, quién entregó y cuántos pedidos, con un enlace "Ver foto" a `GET /api/demo/admin/delivery-confirmations/:id/photo` (streaming directo del objeto R2, sin exponerlo públicamente).
  - Verificado en vivo de extremo a extremo: avancé un pedido real hasta `packed`, inicié sesión real (OTP) como usuario con rol `delivery`, confirmé la entrega con una foto de prueba vía `POST /api/demo/delivery/confirm` — el pedido quedó `delivered`, la fila en `delivery_confirmations` quedó correcta, y `GET` del admin devolvió exactamente los mismos bytes de la foto subida. Confirmé además el aislamiento de roles en ambas direcciones: una sesión con rol `kitchen` (sin `delivery`) recibe 403 en `/api/demo/delivery/confirm`, y una sesión con rol `delivery` (sin `kitchen`) recibe 403 en `/api/demo/kds/deliver-all`. La pantalla `DeliveryView` se verificó visualmente en el navegador con datos reales.
  Archivos: `migrations/0022_delivery_confirmations.sql` (nuevo), `worker/index.ts` (`/api/demo/delivery/confirm`, roles de `/cocina` y `/api/demo/kds`), `worker/cms.ts` (`/api/demo/admin/delivery-confirmations*`), `app/kitchen-view.tsx` (`DeliveryView`), `app/prototype-app.tsx` (`confirmDelivery`, selección de vista por rol), `app/admin-view.tsx` (`DeliveryConfirmationsPanel`), `app/globals.css`.
- `pnpm test` (10 pruebas), `tsc --noEmit` y `pnpm run lint` sin errores nuevos (1 warning preexistente de estilo de Next.js por usar `<img>` para la vista previa local de la foto, correcto en este caso ya que es un blob del propio dispositivo, no una imagen remota optimizable).

### 2026-10-22 (continuación) — fix: la foto de entrega es por pedido, no por lote

- El diseño original (arriba) confirmaba la entrega de **todos** los pedidos empacados del día con **una sola foto compartida** — igual que ya hacía `kds/deliver-all`. Al revisarlo en vivo con el usuario, quedó claro que eso no sirve: dos hermanos del mismo salón (el caso real de prueba) quedaban con la misma foto genérica, que no prueba nada por pedido individual ni se le puede mostrar a cada familia como comprobante de SU pedido.
  **Corregido:** ahora cada pedido empacado se confirma —y se fotografía— por separado.
  - `delivery_confirmations` pasó de "una fila por lote con lista de IDs" a **una fila por pedido** (`order_id UNIQUE`).
  - El endpoint cambió de `POST /api/demo/delivery/confirm` (lote) a `POST /api/demo/delivery/confirm/:orderId` (un pedido, valida que esté `packed` y con pago aprobado, 404/409 si no).
  - La pantalla de Entrega (`DeliveryView`) ahora es una tarjeta por pedido, cada una con su propio "Tomar foto" + "Confirmar entrega" — no un botón único para todo el lote.
  - **Nuevo:** `GET /api/demo/orders/:id/delivery-photo`, acotado al `guardian_user_id` del pedido, para que la familia vea la foto de la entrega de *su propio* pedido desde "Mis pedidos" (enlace "Ver foto de entrega" cuando `status === 'delivered'`). Sirve tanto como comprobante para el padre como de referencia si hay un reclamo después.
  - El panel de Admin ("Evidencia de entregas") ahora muestra el número de pedido y el nombre del estudiante en vez de un conteo de lote.
  - Verificado en vivo de nuevo con los dos hermanos de prueba: confirmé la entrega de uno con una foto — el otro quedó intacto (`packed`), con su propia tarjeta esperando su propia foto. Confirmé que el padre ve `has_delivery_photo: true` solo en el pedido ya confirmado, que puede descargar exactamente esos bytes desde `/api/demo/orders/:id/delivery-photo`, y que un padre *distinto* (sesión real, no relacionado con ese pedido) recibe 404 al intentar verla — no revela ni que existe.
  Archivos: `migrations/0022_delivery_confirmations.sql` (reescrita antes de compartirse), `worker/index.ts`, `worker/cms.ts`, `app/kitchen-view.tsx`, `app/prototype-app.tsx`, `app/admin-view.tsx`, `app/pipiro-shared.tsx`, `app/globals.css`.
- `pnpm test` (10 pruebas), `tsc --noEmit` y `pnpm run lint` sin errores nuevos.

## [Unreleased] — rama `security-upgrades` (fusionada a `main`)

### 2026-10-22 (continuación 4) — primer despliegue real y ajustes post-deploy

- Desplegado con `vinext deploy` a los tres dominios de producción. Login con Google + Turnstile probado en vivo por el usuario — funcional.
- **fix(csp):** la consola mostró un bloqueo real: `static.cloudflareinsights.com/beacon.min.js` (Cloudflare Web Analytics, inyectado automáticamente por la zona) violaba `script-src`. Primer intento: agregar la ruta exacta `.../beacon.min.js` — seguía bloqueado, porque Cloudflare carga el script como `.../beacon.min.js/<token>` (el token va en la ruta, no en `?query`), y el CSP hace coincidencia exacta de ruta, no por prefijo. Verificado en vivo que seguía fallando antes de corregirlo. Solución final: permitir el origen completo `https://static.cloudflareinsights.com`. Su beacon postea a `/cdn-cgi/rum` del propio dominio, ya cubierto por `connect-src 'self'`.
  Archivos: `worker/index.ts` (`contentSecurityPolicy`).
- El resto de los errores de consola reportados **no son de Pipiro**: avisos de "Unrecognized feature" en Permissions-Policy vienen de `accounts.google.com`; los de `TrustedTypePolicy`/`content_script_bin.js`/`tag_assistant_api_bin.js` son de una extensión de Chrome del usuario (parece Tag Assistant); los de `hagen/brunhild.challenges.cloudflare.com`, fuentes WOFF y "No available adapters" son internos al iframe del propio widget de Turnstile, con su propia política, no la nuestra.
- Se aprovechó para arreglar el único error de tipos preexistente en la rama (`body.subject` perdía su narrowing de tipo dentro de un callback de `.flatMap`) y para agregar `.dev.vars*` a `.gitignore` (el README ya prometía que no se versionaría, pero no estaba excluido).
- Se investigó colapsar `DEMO_MODE` como parte de esta limpieza y se descartó: `/api/demo/*` es toda la API real de la app, no datos de prueba — apagar esa variable apaga el sitio completo. El verdadero atajo sin login en `worker/auth.ts` ya exige `DEMO_MODE` **y** un host privado (localhost/LAN/Tailscale) a la vez, algo que un dominio de producción nunca puede cumplir.

### 2026-10-22 (continuación 5) — Seguridad/cuentas: cuenta bancaria, sesiones activas, login por correo

- **fix(privacidad):** el número de cuenta bancaria para transferencias (expuesto en `/api/public/config`, sin requerir sesión) ahora solo se incluye si la petición trae una sesión válida (`resolveSession`). Antes cualquiera que visitara el dominio público podía leerlo sin iniciar sesión.
  Archivos: `worker/index.ts` (`/api/public/config`).
- **feat(cuenta):** nuevo diálogo "Mi cuenta" en la superficie de familias: lista las sesiones activas del usuario (dispositivo/navegador aproximado, primera vez vista, última actividad, cuál es la actual) y permite cerrar cualquiera de las otras. Dos endpoints nuevos, `GET /api/auth/sessions` y `POST /api/auth/sessions/:id/revoke`, ambos acotados por `user_id` (probado en vivo contra D1 local, incluyendo un intento real de revocar la sesión de otro usuario, que fue correctamente rechazado). `auth_sessions` ahora guarda `user_agent` y refresca `last_seen_at` de forma perezosa (como máximo una vez al día por sesión) para no escribir en cada request.
  Archivos: `migrations/0020_session_user_agent.sql` (nuevo), `worker/auth.ts` (`createSession`, `GET/POST /api/auth/sessions*`), `app/prototype-app.tsx` (`AccountDialog`), `app/globals.css`.
- **feat(login):** login por correo con código de un solo uso (OTP), como alternativa a Google para quien no usa o no quiere usar Gmail. Flujo: `POST /api/auth/email/start` (correo + Turnstile) genera un código de 6 dígitos, lo guarda **solo como hash** en `email_otp_codes` (vence a los 10 minutos) y lo encola para envío inmediato por correo; `POST /api/auth/email/verify` (correo + código) lo valida en tiempo constante, bloquea después de 5 intentos fallidos, y en caso de éxito crea la sesión reutilizando exactamente la misma lógica de vinculación/invitación que ya usaba el login de Google (cuentas nuevas solo se crean automáticamente en la superficie de familias; Admin/Cocina exigen invitación previa). Ambos endpoints están limitados por IP y por correo (reutilizando el rate limiter de D1) y devuelven siempre la misma respuesta genérica de error, para no revelar si un correo tiene cuenta o no.
  - El widget de Turnstile se extrajo a un hook compartido (`useTurnstile`) para que el botón de Google y el formulario de correo mantengan widgets independientes sin duplicar la lógica de carga del script.
  - `worker/email.ts` ahora soporta plantillas con contenido dinámico (antes solo texto fijo) para poder incluir el código en el cuerpo del correo.
  - Verificado de extremo a extremo contra D1 local: código generado, hash verificado correctamente, reintento con código equivocado rechazado de forma genérica, reutilización del mismo código rechazada tras consumirlo, bloqueo tras 5 intentos fallidos (incluso con el código correcto), y la sesión creada resuelve correctamente contra `/api/auth/session`.
  Archivos: `migrations/0021_email_otp_codes.sql` (nuevo), `worker/auth.ts` (`/api/auth/email/start`, `/api/auth/email/verify`), `worker/email.ts` (plantillas dinámicas), `worker/index.ts` (`ctx` pasado a `handleAuthApi`), `app/use-turnstile.ts` (nuevo), `app/email-login-form.tsx` (nuevo), `app/login-methods.tsx` (nuevo), `app/google-login-button.tsx`, `app/login/page.tsx`, `app/globals.css`.
- `pnpm test` (10 pruebas), `tsc --noEmit` y `pnpm run lint` sin errores nuevos.

### 2026-10-22 (continuación 6) — reautenticación para acciones de Admin de alto riesgo

- **feat(seguridad):** las sesiones de Admin duran 7 días, pero un puñado de acciones especialmente sensibles ahora exige que el *login* (no solo la sesión) haya ocurrido en los últimos 30 minutos — si no, el servidor responde `401 { error: "reauth_required" }` y el panel manda al administrador de vuelta a `/login` (Google u OTP) antes de dejarlo continuar; al volver a entrar se crea una sesión nueva y la acción ya puede completarse. No hay contraseña que re-pedir (el login es Google o el OTP por correo recién construido), así que "reautenticar" aquí significa "sesión reciente", no "vuelve a escribir tu clave".
  - Acciones cubiertas: invitar personal con rol `admin` o `kitchen` (no `delivery`, que es de menor privilegio), aprobar/rechazar/marcar discrepancia en pagos, cancelar un pago/pedido, y crear o editar una cuenta bancaria para transferencias.
  - `resolveSession` ahora calcula `fresh` directamente en SQL (`auth_sessions.created_at > datetime('now', '-30 minutes')`); el bypass de modo demo (solo hosts privados) se considera siempre "fresco" porque no hay sesión real que expirar.
  - Verificado en vivo contra D1 local: con una sesión de prueba de 2 horas de antigüedad, las 4 acciones de alto riesgo devuelven `401 reauth_required`; tras refrescar `created_at` a "ahora", las mismas peticiones tienen éxito; invitar con rol `delivery` nunca pide reautenticación; una lectura normal (`GET /api/demo/admin/staff`) nunca se bloquea.
  Archivos: `worker/auth.ts` (`requireFreshAuth`, `resolveSession`), `worker/cms.ts` (los 5 puntos de inserción), `app/admin-view.tsx` (`throwIfReauthRequired`, redirección a `/login`), `app/login/page.tsx`, `app/globals.css` (`.login-notice`).
- `pnpm test` (10 pruebas), `tsc --noEmit` y `pnpm run lint` sin errores nuevos.

### 2026-10-22

- **fix(service-worker):** el service worker ya no cachea respuestas de `/api/*`. Antes guardaba en Cache Storage cualquier GET exitoso del mismo origen, incluyendo datos de alergias y estudiantes (`/api/demo/bootstrap`), analíticas de Administración y las imágenes de comprobantes de pago. Ahora solo se cachean el app shell estático (`/`, `/manifest.webmanifest`, íconos) y los bundles compilados bajo `/assets/`. Se incrementó la versión de caché (`v6` → `v7`) para forzar, en el siguiente arranque, la purga de cualquier dato sensible que ya estuviera cacheado en dispositivos existentes.
  Archivos: `public/sw.js`.
- **fix(auth):** al cerrar sesión se elimina toda la Cache Storage del navegador y el borrador de pedido guardado en `localStorage` (`pipiro:order-draft:v1`), para que un dispositivo compartido no arrastre datos de la sesión anterior.
  Archivos: `app/prototype-app.tsx`.
- Verificado en navegador: tras el cambio, `/api/demo/bootstrap` ya no aparece en ninguna entrada de Cache Storage; la rutina de limpieza de logout purga correctamente una caché de prueba con datos de una versión anterior.
- `tsc --noEmit` y `pnpm run lint` sin errores nuevos (queda un error preexistente en `worker/index.ts:794`, no relacionado con este trabajo).

- **fix(auth):** la sesión expira a los 7 días en vez de 30.
  Archivos: `worker/auth.ts` (`SESSION_SECONDS`).
- **refactor(bundle-split):** Admin y Cocina ya no comparten bundle con el Cliente. Antes toda la UI (familias, Administración, KDS) vivía en un solo archivo (`app/prototype-app.tsx`, ~3000 líneas) y Vite generaba un único chunk JS, así que cualquiera que visitara el dominio público del Cliente podía descargar también el código fuente de Administración y Cocina (formularios de CMS, conciliación de pagos, analíticas de ventas, gestión de personal, etc.), aunque los datos siguieran protegidos por la API.
  - Se extrajeron tipos/helpers/datos de demo compartidos a `app/pipiro-shared.tsx`.
  - `AdminView` y sus paneles (analíticas, bancos, crédito, soporte, personal, importación CSV, editor de platillos, calendario) se movieron a `app/admin-view.tsx`.
  - `KitchenView` se movió a `app/kitchen-view.tsx`.
  - `PrototypeApp` ahora carga Admin/Cocina con `React.lazy()` + `Suspense`, por lo que Vite los compila en chunks JS separados (`admin-view-*.js`, `kitchen-view-*.js`), confirmado en `dist/client/assets/` tras el build.
  - En `worker/index.ts` se bloquea servir esos dos chunks desde un host que no sea el suyo (`restrictedAssetBlocked`), para que ni siquiera conociendo el nombre exacto del archivo se puedan descargar desde el dominio del Cliente. En hosts privados de desarrollo (localhost/LAN/Tailscale) esta restricción no aplica, igual que el resto del modo demo.
  - Verificado: build de producción genera los chunks separados; en el navegador, visitar `/admin` y `/cocina` carga correctamente sus vistas vía import dinámico; visitar `/` no solicita esos chunks.
  - Se actualizó `tests/rendered-html.test.mjs`: las aserciones sobre contenido de Admin/Cocina ahora verifican los archivos nuevos en vez de `prototype-app.tsx`, se agregó una aserción que confirma que esas cadenas ya NO aparecen en `prototype-app.tsx`, y un test nuevo que verifica en producción simulada que los chunks de Admin/Cocina devuelven 404 desde el host equivocado.
  Archivos: `app/pipiro-shared.tsx` (nuevo), `app/admin-view.tsx` (nuevo), `app/kitchen-view.tsx` (nuevo), `app/prototype-app.tsx`, `worker/index.ts`, `worker/auth.ts` (export de `isPrivateDemoHost`), `tests/rendered-html.test.mjs`.
- `pnpm test` (build + suite de 6 pruebas) y `pnpm run lint` sin errores nuevos.

- **feat(rate-limit):** límites de frecuencia respaldados en D1, sin configuración de Cloudflare: por IP en `/api/auth/google/start` (15/10 min), por usuario en `/api/demo/orders` (30/10 min), `/api/demo/payment-batches` (15/10 min), subida de comprobantes (10/10 min) y `/api/demo/support` (5/10 min). Contadores de ventana fija, incremento+lectura atómico en una sola sentencia SQL (`INSERT ... ON CONFLICT ... RETURNING`), verificado directamente contra D1 local. Limpieza de contadores viejos agregada al cron existente.
  Archivos: `migrations/0019_rate_limit_counters.sql` (nuevo), `worker/rate-limit.ts` (nuevo), `worker/auth.ts`, `worker/index.ts`.
- **feat(turnstile):** verificación server-side de Cloudflare Turnstile en `/api/auth/google/start`, detrás de `TURNSTILE_SITE_KEY`/`TURNSTILE_SECRET_KEY` — mientras no estén configuradas, se omite la verificación y el botón de Google funciona exactamente igual que antes. El sitekey se expone vía `/api/public/config` (es público por diseño) y un componente cliente nuevo carga el widget solo si hay sitekey configurado.
  Archivos: `worker/turnstile.ts` (nuevo), `app/google-login-button.tsx` (nuevo), `app/login/page.tsx`, `app/globals.css`, `worker/auth.ts`, `worker/index.ts`, `wrangler.jsonc` (var `TURNSTILE_SITE_KEY`).
- **feat(csp):** header `Content-Security-Policy` en todas las páginas. `script-src`/`style-src` necesitan `'unsafe-inline'` porque la hidratación SSR de este framework inyecta scripts inline con datos por-solicitud (no se pueden hashear ni mover a un archivo estático) y la app usa `style={{...}}` inline extensamente. Verificado en navegador sin violaciones en `/`, `/admin`, `/cocina`, `/login`; queda fijado con una aserción de prueba.
  Archivos: `worker/index.ts` (`contentSecurityPolicy`, `securePageResponse`).
- **feat(email):** procesador de `notification_outbox` para `channel = 'email'` vía el **Email Service nativo de Cloudflare** (`send_email` binding), no un proveedor externo — así quedó todo dentro de Cloudflare, sin API key que proteger. Mientras el dominio no esté dado de alta con `wrangler email sending enable solomexicohn.com`, cada envío falla con `E_SENDER_DOMAIN_NOT_AVAILABLE`/`E_SENDER_NOT_VERIFIED`; el procesador ya maneja eso como un reintento normal, así que no rompe nada mientras tanto. Verificado con pruebas unitarias contra la implementación real: no-op sin binding, resolución de destinatario vía `user_id`, reintentos hasta agotar intentos, manejo de destinatario faltante.
  Archivos: `worker/email.ts` (nuevo), `tests/email-outbox.test.mjs` (nuevo), `worker/index.ts`, `wrangler.jsonc` (binding `send_email` con nombre `EMAIL`, var `EMAIL_FROM`), `package.json` (el script `test` ahora corre toda la carpeta `tests/` con `--experimental-strip-types`).
- `pnpm test` (10 pruebas), `tsc --noEmit` y `pnpm run lint` sin errores nuevos.

### 2026-10-22 (continuación) — Turnstile con el widget real

- El usuario creó el widget en el dashboard de Cloudflare (sitekey `0x4AAAAAAFhI35fmBflkEJWx`); quedó puesto en `wrangler.jsonc` (`TURNSTILE_SITE_KEY`). El Secret Key **no pasó por este chat** — el usuario lo guardó él mismo con `wrangler secret put TURNSTILE_SECRET_KEY` en su propia terminal. ✅ Hecho.
- **feat(turnstile):** siguiendo el patrón recomendado por Cloudflare, la verificación ahora valida también `action` (`"login"`, puesto en el widget y comprobado en el servidor) y `hostname` (debe ser uno de los tres dominios de Pipiro, más el host actual en hosts privados de desarrollo) — no solo `success === true`. Esto evita que un token resuelto en otra página se reuse contra este endpoint.
  Archivos: `worker/turnstile.ts` (`expectedTurnstileHostnames`, firma nueva de `verifyTurnstileToken`), `worker/auth.ts`, `app/google-login-button.tsx` (`action: "login"` en el widget).
- Probado en navegador con el sitekey real: el widget de Turnstile carga y se renderiza correctamente en `/login` sin errores de consola, y el botón "Continuar con Google" queda deshabilitado (sin `href`) hasta que se resuelve el reto — confirma que el gateo del lado cliente funciona. No se forzó la resolución del reto (sería pelear contra la propia protección anti-bot de Turnstile); la prueba de extremo a extremo con un humano real queda para el usuario.

### 2026-10-22 (continuación 2) — vuelta a Resend; Cloudflare Email Sending requiere plan pagado

- `wrangler email sending enable solomexicohn.com` falló (`Unauthorized [code: 2036]`) por el CLI; el usuario lo intentó también desde el dashboard y ahí quedó claro que **Email Sending requiere el plan Workers Paid** ($5/mes, incluye 3,000 correos/mes, luego $0.35 por cada 1,000 — [precio oficial](https://developers.cloudflare.com/email-service/platform/pricing/)). Lo que el usuario ya tenía activo (**Email Routing**, gratis) no sirve para este caso: solo recibe correo y puede reenviar a direcciones ya verificadas o responder a un correo entrante — no puede mandar un aviso nuevo a un Gmail de familia que nunca escribió primero.
- Decisión final: **volver a Resend** (plan gratis: 3,000 correos/mes, 100/día, 1 dominio — suficiente para el piloto). Revertido `worker/email.ts` a la API REST de Resend, quitado el binding `send_email` de `wrangler.jsonc`.
  Archivos: `worker/email.ts`, `wrangler.jsonc`, `tests/email-outbox.test.mjs`, `worker-configuration.d.ts`.
- `pnpm test` (10 pruebas), `tsc --noEmit` y `pnpm run lint` sin errores nuevos.

### 2026-10-22 (continuación 3) — dominio verificado y llave guardada

- El usuario verificó en Resend **`pipiro.solomexicohn.com`** directamente (no un subdominio separado). Confirmado que no hay conflicto: los registros que agregó Resend (DKIM en `resend._domainkey.pipiro`, SPF en `rsend.pipiro`/`send.pipiro`, DMARC en `_dmarc`) son subniveles distintos al registro que enruta ese host al Worker — conviven sin problema. Se decidió **dejarlo así**, sin re-verificar un subdominio aparte: para un solo flujo de correo transaccional (no hay mezcla con correo masivo ni con otro remitente) la razón de aislar reputación que da Resend no aplica realmente aquí, y re-verificar habría sido trabajo extra sin beneficio real.
  `EMAIL_FROM` ajustado a `Pipiro <pedidos@pipiro.solomexicohn.com>` para coincidir.
  Archivos: `wrangler.jsonc`, `tests/email-outbox.test.mjs`, `worker-configuration.d.ts`.
- `RESEND_API_KEY` ya se guardó como secreto del Worker (confirmado: "Uploaded secret RESEND_API_KEY"), sin pasar por el chat.
- `pnpm test` (10 pruebas), `tsc --noEmit` y `pnpm run lint` sin errores nuevos.

### Pendiente / próximos pasos identificados — estado al cierre de la rama `functional-upgrades`

Ambos puntos de esta lista ya se resolvieron en `functional-upgrades` (ver arriba, sección "bloque Funcional"); se deja el historial para referencia. Ver `CHANGELOG.md` más arriba para lo que sigue pendiente de verdad (push/merge a `main`, auditoría final, Cybersource/BAC, etc.).
