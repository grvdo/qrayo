# QRAYO.

Transferencia óptica de imágenes entre dos pantallas mediante una secuencia de códigos QR animados. Un dispositivo muestra los códigos en bucle y el otro los lee con la cámara: durante el envío la comunicación es óptica y no usa Wi-Fi, Bluetooth, cuentas ni servidores.

Versión en línea: **https://qrayo.netlify.app**

---

## Qué es QRayo

QRayo es una aplicación web estática que mueve una imagen de una pantalla a otra. La imagen se fragmenta en bloques, los bloques se codifican en una secuencia de códigos QR con redundancia y el dispositivo receptor los reconstruye leyendo la pantalla emisora con su cámara. El proyecto no tiene backend: todo el procesamiento ocurre en el navegador.

## Probar la versión web

Abre **[https://qrayo.netlify.app](https://qrayo.netlify.app)** en los dos dispositivos. No hace falta instalar nada ni crear una cuenta.

## Cómo funciona el proceso

1. **Selección.** Eliges una imagen (máximo 10 MiB medidos antes de comprimir) y, si quieres, un nivel de compresión.
2. **Compresión local.** Si el formato lo permite (JPEG, PNG o BMP), QRayo recodifica la imagen a WebP en tu propio navegador: prueba varias combinaciones de escala y calidad y conserva la más liviana que cumpla el objetivo del perfil elegido. Si ningún resultado pesa menos que el original, se conserva el original sin cambios.
3. **Empaquetado.** El archivo se combina con sus metadatos (nombre, tipo MIME, tamaño y hash SHA-256) en un contenedor de bytes.
4. **Fragmentación.** Un codificador tipo fountain divide el contenedor en bloques de 420 bytes y genera cuadros: los primeros `k` cuadros llevan cada bloque tal cual y los siguientes son combinaciones XOR de varios bloques, derivadas de forma determinista del número de sesión y del número de cuadro. Cada cuadro lleva un CRC32 para detectar lecturas corruptas.
5. **Emisión.** Cada cuadro se codifica en Base45 (RFC 9285), un formato que aprovecha el modo alfanumérico del QR para perder menos espacio, y se dibuja como un código QR. La secuencia avanza cada 180 ms en el ritmo Rápido o cada 280 ms en Estable.
6. **Recepción.** El dispositivo receptor abre la cámara, decodifica cada cuadro con un lector de QR y valida su CRC. Un decodificador fountain va resolviendo bloques: cuando un cuadro con varios bloques mezclados ya tiene resueltos todos menos uno, deduce el que falta y propaga la solución en cadena. Los cuadros duplicados se ignoran.
7. **Verificación y guardado.** Al completar todos los bloques, el receptor recalcula el SHA-256 del archivo reconstruido y lo compara con el hash enviado. Si coincide, ofrece guardar la imagen con su nombre original; si no coincide, descarta el archivo y lo notifica.

La imagen completa no cabe en un solo código QR: por eso se fragmenta y se envía como secuencia. Los cuadros redundantes existen para recuperar los cuadros que la cámara no llegó a leer sin repetir toda la transmisión desde el principio.

## Cómo usarlo paso a paso

### Enviar

1. Abre QRayo y quédate en la pestaña **Enviar**.
2. Suelta una imagen en la zona de carga o búscala con **Elegir imagen**.
3. Elige el nivel de compresión si el propuesto no te conviene. Verás el peso resultante antes de emitir.
4. Pulsa **Crear secuencia QR**. La tarjeta de salida empieza a mostrar códigos que cambian solos.
5. Sube el brillo de la pantalla y orienta el emisor hacia la cámara del receptor. Puedes pausar la secuencia, cambiar el ritmo o volver a generarla.

### Recibir

1. En el otro dispositivo, entra en la pestaña **Recibir** y pulsa **Activar cámara**.
2. El navegador pedirá permiso de cámara: acéptalo. Sin ese permiso no hay escaneo.
3. Apunta la cámara a la pantalla emisora y mantén el código dentro del marco. El progreso sube conforme se resuelven fragmentos.
4. Al llegar al 100 %, pulsa **Guardar imagen**. El archivo queda verificado y listo.

### Colocación de los dispositivos

- Pantalla emisora con brillo alto y sin reflejos sobre ella.
- Distancia en la que el código se vea nítido y ocupe buena parte del encuadre; en teléfonos suele bastar con acercar la cámara hasta llenar el marco.
- Ambos dispositivos lo más quietos posible: apóyalos si puedes.
- Si la cámara llega a mitad de la secuencia, no hace falta empezar de nuevo: quédate hasta completar, los cuadros redundantes cubren lo perdido.
- La aplicación debe estar abierta en los dos dispositivos; el emisor emite en bucle hasta que lo pausas.

## Uso local

Requisito: Node.js LTS. Verificado con Node 24 y npm 11 en Windows.

```bash
npm install
npm run dev
```

`npm run dev` arranca el servidor de desarrollo en `http://localhost:5173` (interfaz de Vite). En Windows también puedes ejecutar `run.bat`, que instala las dependencias si faltan y arranca el mismo servidor.

Comandos adicionales:

| Comando | Qué hace |
| --- | --- |
| `npm run build` | Compila a `dist/` (comprobación de TypeScript + empaquetado con Vite) |
| `npm run preview` | Sirve la compilación en `http://localhost:4173` |
| `npm run test:codec` | Prueba de ida y vuelta del códec con 0 %, 10 % y 30 % de cuadros perdidos |

Para probar el escaneo desde un teléfono hace falta un contexto seguro: `localhost` sirve solo en el propio ordenador, así que publica la compilación (`dist/`) en un hosting estático con HTTPS. No abras desde el teléfono la dirección HTTP local del PC esperando que el navegador habilite la cámara.

## Requisitos y limitaciones

- Navegador moderno que ofrezca `getUserMedia`, `createImageBitmap`, `crypto.subtle` y codificación WebP. Probado como PWA web en navegadores actuales; no hay aplicación nativa.
- El permiso de cámara exige HTTPS o `localhost`.
- Entrada máxima: 10 MiB por imagen, contados antes de comprimir.
- La compresión depende de que el navegador sepa crear WebP; si no puede, se envía el archivo original.
- La duración de una transferencia depende del peso final de la imagen, del ritmo elegido, del enfoque y de la estabilidad de la cámara. La estimación mostrada en pantalla cubre solo la primera pasada de fragmentos; los cuadros redundantes añaden tiempo adicional y no están incluidos en la estimación.
- Si durante la recepción aparece una sesión distinta (por ejemplo, el emisor generó la secuencia con otra imagen), el receptor descarta el progreso anterior y empieza la nueva sesión.
- No hay control de brillo de pantalla, ajuste de distancia ni reintento automático: el receptor simplemente acumula cuadros hasta completar.

## Privacidad y conexión

- Las imágenes se leen, comprimen, fragmentan, verifican y guardan íntegramente en el navegador. El código de la aplicación no hace ninguna llamada de red con datos: no hay backend, ni subidas, ni analítica, ni rastreo.
- Para abrir la aplicación la primera vez hace falta conexión: la página y sus recursos se descargan del hosting, y las tipografías se cargan desde Google Fonts. La versión compilada registra un service worker que guarda en caché los recursos estáticos propios; tras esa primera visita con conexión, la app puede volver a abrirse sin conexión y, si el servicio de tipografías no responde, el navegador usa fuentes del sistema.
- La transferencia en sí es óptica: no necesita Wi-Fi, datos móviles ni ningún enlace entre los dos dispositivos, solo que ambas pantallas y cámaras funcionen.
- Los enlaces del pie de página a redes sociales se abren solo si los seleccionas; la aplicación no consulta esos dominios por su cuenta.

## Compresión

- Formato de salida: WebP con pérdida, generado por el codificador nativo del navegador a través de `canvas.toBlob`. Al ser una conversión con pérdida, no hay garantía de fidelidad píxel a píxel respecto del original.
- Perfiles disponibles (lado largo máximo / calidades probadas / objetivo de peso respecto del original):

| Perfil | Lado largo | Calidades WebP | Objetivo de peso |
| --- | --- | --- | --- |
| Equilibrada | 2048 px | 0.88 / 0.82 / 0.76 | hasta el 82 % del original |
| Ligera (inicial) | 1440 px | 0.76 / 0.66 / 0.56 | hasta el 56 % |
| Muy ligera | 960 px | 0.60 / 0.50 / 0.40 | hasta el 32 % |

- Para cada perfil se prueba cada escala con cada calidad y se elige el resultado más pesado que cumpla el objetivo; si ninguno lo cumple, se elige el más liviano de todos. Si incluso así no pesa menos que el original, se conserva el original.
- GIF, SVG y WebP se conservan tal cual, y los PNG animados se detectan por su firma interna para no aplanar la animación.
- El trabajo de recodificación lo hace el navegador con sus codificadores y con los recursos que el sistema decida asignarle: QRayo no puede elegir ni garantizar el uso de GPU, y no promete un tamaño concreto de salida. En imágenes grandes la compresión puede tardar más.

## Tecnologías y estructura

Tecnologías confirmadas en el repositorio:

- React 18 con TypeScript, empaquetado con Vite 6.
- `@zxing/browser` para la lectura continua de QR desde la cámara.
- `qrcode.react` para dibujar los códigos QR.
- `lucide-react` para los iconos.
- Códec propio sin dependencias, cargado como archivo vendido (`public/vendor/codec.js`), con codificación fountain, CRC32, Base45 y contenedor con metadatos.
- PWA: manifiesto web y service worker de caché de recursos estáticos (solo en la compilación de producción).

Estructura del repositorio:

```
qrayo/
├─ index.html                Página única; carga el códec y la aplicación
├─ run.bat                   Arranque rápido en Windows
├─ test-codec.cjs            Prueba del códec en Node
├─ public/
│  ├─ vendor/codec.js        Códec de cuadros QR (basado en QRtransfer, MIT)
│  ├─ vendor/LICENSE         Licencia MIT del códec original
│  ├─ sw.js                  Service worker de caché
│  ├─ manifest.webmanifest   Manifiesto PWA
│  └─ icons/icon.svg         Icono
└─ src/
   ├─ App.tsx                Interfaz, compresión, emisión y recepción
   ├─ main.tsx               Arranque de React y registro del service worker
   ├─ style.css              Estilos
   └─ env.d.ts
```

## Créditos y licencias

- El códec de cuadros QR (`public/vendor/codec.js`) está basado en [QRtransfer de odcpw](https://github.com/odcpw/QRtransfer) y conserva su licencia MIT: el aviso de copyright y el texto completo están en [`public/vendor/LICENSE`](public/vendor/LICENSE), y el resumen de atribución en [`NOTICE.md`](NOTICE.md).
- El resto del proyecto se distribuye bajo la licencia MIT: consulta [`LICENSE`](LICENSE).
- Las dependencias (`react`, `react-dom`, `@zxing/browser`, `qrcode.react`, `lucide-react`, `vite`, `typescript` y demás) mantienen sus respectivas licencias, consultables en el repositorio de cada una.

## Redes

- Instagram · @grv.do
- Facebook · @grv.do
- TikTok · @grv.do
