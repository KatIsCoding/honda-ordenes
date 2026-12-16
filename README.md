# Honda — Gestión de Órdenes

Mobile-first PWA para escanear órdenes de trabajo Honda, extraer el **N° Orden** en el dispositivo con PaddleOCR (`@paddleocr/paddleocr-js`) y gestionar las imágenes de cada orden.

## Funcionalidades

- **PWA instalable** (Android e iOS): manifest, service worker, íconos, instrucciones de instalación en iOS y prompt nativo en Android.
- **Escaneo con cámara**: overlay que encuadra la **orden completa** y marca con un recuadro dorado dónde debe quedar el recuadro «N° Orden» (etiqueta + número). Se guarda/subee la foto completa del documento y solo se recorta la zona marcada para el OCR.
- **N° Orden = grupo y orden**: el número leído es el nombre del grupo y de la orden. Cada grupo admite como máximo **2 imágenes**.
- **Zoom de cámara**: control deslizante y botones de zoom en la vista en vivo. Solicita permiso de zoom nativo en `getUserMedia` (`zoom: true`), lee `track.getCapabilities().zoom` y arranca en el mínimo real del dispositivo (p. ej. `0.6×` para gran angular si Chrome Android lo expone). Si el lente activo no ofrece un mínimo menor a `1×` y hay varias cámaras traseras, sondea cada lente trasera disponible para elegir la de menor zoom mínimo (o etiqueta gran angular) y recuerda la elección; si el navegador no concede o no soporta zoom nativo, aplica zoom digital por recorte central tanto en la vista previa como en la foto capturada.
- **Paso 1 con botón de volver**: la pantalla «Escanear órdenes» permite regresar al panel sin perder el acceso al resto de la app.
- **PaddleOCR 100 % local**: `@paddleocr/paddleocr-js` con PP-OCRv6 tiny (`PP-OCRv6_tiny_det` + `PP-OCRv6_tiny_rec`) en un Web Worker. Detecta las líneas de texto del recorte, las reconoce y luego la app elimina programáticamente la etiqueta «N° Orden» y extrae los dígitos.
- **Temporizador de lectura**: muestra el tiempo transcurrido durante el procesamiento y el tiempo total con el chip `PaddleOCR · PP-OCRv6` al terminar.
- **Revisión**: se confirma el N° Orden y las imágenes (1 o 2) antes de guardar.
- **Alternativas compatibles con iOS/Android**: si la cámara en vivo no está disponible o se niega el permiso, se puede usar la cámara del dispositivo (`capture="environment"`) o la galería, y alinear/recortar la foto manualmente antes de leer.
- **Panel de órdenes** con búsqueda, ejecución de tareas y vista previa de imágenes.

## Desarrollo

Requiere [Bun](https://bun.sh).

```bash
bun install
bun dev
```

Para probar la PWA en producción (service worker + precache):

```bash
bun run build
NODE_ENV=production bun src/index.ts
```

> La cámara en vivo (`getUserMedia`) requiere HTTPS o `localhost`. En producción el proyecto está pensado para servirse detrás de TLS (Traefik en `docker-compose.yml`).

## Pruebas

```bash
bun test src/lib src/api
```

Pruebas unitarias del parser de N° Orden, de la limpieza de la etiqueta «N° Orden», de la geometría de la guía/recorte y del almacenamiento de grupos de orden (límite de 2 imágenes, sin tocar las tablas legacy).

## Notas técnicas

- **Modelo de datos**:
  - Tablas nuevas: `order_groups` (clave `order_number`, que es a la vez nombre del grupo y de la orden), `order_group_images` (id, `order_number`, nombre, `position` 1–2) y `order_group_tasks` (estado de ejecución por N° Orden).
  - El límite de 2 imágenes por grupo se valida en la app y también en SQLite (`CHECK` de posición + trigger `order_group_images_max_count`).
  - Las tablas legacy (`invoices`, `images`, `tasks`) se conservan intactas: la app nueva no las modifica, migra ni elimina.
  - La API nueva es `/api/order-groups` (GET/POST), `DELETE /api/order-groups/:orderNumber` y `/api/tasks/:orderNumber`; al eliminar una orden se borran sus imágenes nuevas del disco.
- **PaddleOCR**: usa el worker precompilado de `@paddleocr/paddleocr-js` servido en `/paddle-worker.js`. Los modelos PP-OCRv6 tiny (`PP-OCRv6_tiny_det` + `PP-OCRv6_tiny_rec`, ~6 MB) y el runtime ONNX Runtime 1.24 (`ort-wasm-simd-threaded.jsep`) se sirven desde `/paddle/models/*` y `/paddle-ort/*`.
  - El servidor los busca primero en `paddle-assets/` (poblado con `bun run prepare-paddle`; el `Dockerfile` ya lo ejecuta al construir la imagen) o en su caché local de `data/`. Si faltan, los transmite en streaming al cliente mientras los cachea en segundo plano (sin esperar a bufferizar todo el archivo) y además los precalienta al arrancar, evitando timeouts de fetch en móvil.
  - El service worker cachea el worker y los recursos de PaddleOCR tras la primera carga para que funcionen sin conexión en escaneos posteriores, y elimina la caché antigua de SmolVLM (`honda-vlm-cache`) al actualizarse.
  - El texto reconocido se ordena por línea/posición, se une y se procesa con el parser que quita «N° Orden» y extrae los dígitos del número.
- **Ejecución de órdenes**: el ejecutor abre la página de la orden una sola vez, inicia sesión una vez y sube todas las imágenes registradas en el grupo a ese mismo N° Orden, omitiendo las que ya estén adjuntas. Si alguna imagen falla, reintenta solo las pendientes.
- **Recorte**: la guía de cámara define un marco de documento (aspecto ~0.78) y un recuadro indicador en la posición del «N° Orden»; a partir de la foto completa se recorta esa zona (con margen) y se prepara para PaddleOCR (ancho mínimo 960 px, máximo 1600 px, con borde claro de 20 px).
- Las fotos se normalizan a JPEG (máx. 2560 px de lado mayor) antes de subirlas; solo se sube la foto completa, nunca el recorte.
