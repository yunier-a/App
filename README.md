# Nexa

## Desarrollo local

1. Instala dependencias con `npm install`.
2. Inicia el backend con `npm start`.
3. Abre `http://localhost:3000`; el backend sirve también la interfaz para que la sesión segura funcione en el mismo origen.

## Icono en el teléfono

En Android, abre Nexa en Chrome y usa **Añadir a pantalla de inicio** o **Instalar aplicación**. En iPhone, abre Nexa en Safari, toca **Compartir** y elige **Añadir a pantalla de inicio**. Se necesita servir la app por HTTPS para instalarla desde el dominio publicado.

El favicon, el icono del encabezado y el icono ofrecido al instalar la app cambian automáticamente usando la fecha local del dispositivo: primavera (marzo–mayo), verano (junio–agosto), otoño (septiembre–noviembre) e invierno (diciembre–febrero), según el calendario del hemisferio norte. Los iconos de una app ya añadida a la pantalla de inicio pueden quedar guardados por el sistema hasta que se actualice o se vuelva a añadir.

## Apariencia

Abre **Temas** en la barra superior para elegir Aurora, Océano, Atardecer, Bosque o Minimal. Cada paleta cambia los colores y el estilo de las tarjetas; el botón **Tema** alterna entre modo claro y oscuro. La selección se guarda en el dispositivo y navegador actuales.

Sin `DATABASE_URL`, el servidor conserva el modo demo en memoria: no se habilitan cuentas y el contenido se reinicia al apagarlo. Para desarrollar con cuentas y persistencia, configura `DATABASE_URL` con una base PostgreSQL y reinicia el servidor. La conexión sigue la configuración TLS de la URL; usa `DATABASE_SSL=true` para exigir TLS o `DATABASE_SSL=false` solo si tu PostgreSQL local no ofrece TLS.

En Render, crea una base PostgreSQL y añade su URL interna como variable `DATABASE_URL` en el servicio web. El backend aplica al arrancar las migraciones `001_initial.sql` a `006_messaging_features.sql`, y guarda perfiles, sesiones, guardados, suscripciones push, preferencias de perfil, métricas de creador, estado social y mensajería en PostgreSQL. No pegues la URL ni contraseñas en el código o en el repositorio. El modo recomendado es servir la interfaz desde el dominio del backend. Si mantienes una interfaz estática en otro dominio, añade su origen HTTPS exacto a `FRONTEND_ORIGINS`; el backend limita CORS y valida el origen de las operaciones autenticadas.

Si Render muestra errores como `column conversations.title does not exist` o `relation user_messaging_preferences does not exist`, la base conectada aún no recibió la migración de mensajería. Despliega la versión que incluye `migrations/006_messaging_features.sql` y ejecuta `npm run migrate` desde la raíz del servicio Render, donde está configurada `DATABASE_URL`; el comando vuelve a aplicar las migraciones idempotentes. Reinicia el servicio después de confirmar que terminó correctamente.

Esta primera migración conserva hilos y círculos como un estado JSONB para mantener compatibilidad con la demo. Está pensada para una sola instancia del servicio; antes de escalar a varias instancias, el contenido social debe migrarse a tablas por entidad y operaciones transaccionales.

Las cuentas usan contraseñas derivadas con scrypt y sesiones aleatorias almacenadas como hash en PostgreSQL, enviadas mediante cookie HttpOnly. El registro requiere un nombre visible único, correo válido y contraseña de al menos 8 caracteres. Las publicaciones y respuestas nuevas quedan asociadas al nombre visible de la sesión autenticada. Los guardados y edición de biografía/nombre se sincronizan con la cuenta; los datos de muestra existentes se conservan.

## Perfiles

Abre **Mi perfil** desde la barra superior, busca personas por nombre en **Conoce personas** o selecciona el nombre de alguien en un hilo para ver su actividad, formatos y círculos. Con PostgreSQL configurado puedes crear una cuenta, editar nombre, biografía, foto de perfil y portada, seguir otras cuentas, enviar o responder solicitudes de amistad y sincronizar guardados entre sesiones. Las fotos de perfil y portada aceptan JPG, PNG, WEBP, GIF o AVIF de hasta 5 MB cada una y se guardan en Cloudinary en producción.

El feed incluye búsqueda, filtro por formato, enlaces compartibles que llevan directamente al hilo y reacciones **Me gusta**: cada cuenta puede dar un solo like por hilo, incluso en sus propias publicaciones, y al volver a pulsar lo retira. En modo demo, los likes y guardados se conservan en `localStorage`; con una cuenta, los likes se almacenan en PostgreSQL.

Cada cuenta comienza con un **perfil normal**, desde el que puede compartir fotos y videos, conversar y hacer directos. Desde **Mi perfil**, quien lo desee puede activar el **modo creador**; solo entonces se muestra el **Panel de creador**, con seguidores, hilos, me gusta, respuestas, reproducciones válidas y horas de reproducción de los últimos 30 días, además de los hilos con más interacciones. Las reproducciones válidas se registran para cuentas autenticadas cuando el video se reproduce visible durante al menos la mitad o 10 segundos (lo que ocurra primero), excluyen al propio creador y se limitan a una por cuenta y video cada 30 días. El modo se puede desactivar para volver al perfil normal. La monetización no está activa, todavía no hay pagos ni criterios de elegibilidad definidos, y activar el modo no garantiza participar en un programa futuro. Países, edad y umbrales se definirán más adelante; las impresiones y el alcance todavía no se miden.

Con PostgreSQL configurado, la mensajería admite chats privados y grupos, ocultar un chat solo de tu bandeja, restringirlo a solicitudes silenciadas, bloquear cuentas, permisos de quién puede escribirte, indicadores de escritura, confirmaciones de lectura, mensajes fijados y reacciones emoji. Puedes compartir contactos de Nexa, imágenes, videos, archivos PDF/texto/CSV/ZIP/DOCX/XLSX y notas de voz; los enlaces se muestran como enlaces seguros. Los ajustes individuales de notificaciones y sonido se guardan en la cuenta. Las alertas internas de mensajes, respuestas, me gusta, seguidores, amistades y directos se actualizan mientras la app está abierta; las llamadas y videollamadas privadas activas generan un aviso de llamada entrante.

Para avisos aunque Nexa esté cerrada, configura `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` y `VAPID_SUBJECT` como variables privadas del servidor. `VAPID_SUBJECT` debe ser una URL HTTPS de contacto o un correo con prefijo `mailto:`, por ejemplo `mailto:tu-correo@dominio.com`; no debe contener una clave VAPID. Puedes generar el par de claves con `npx web-push generate-vapid-keys`; guarda la clave privada solo en el panel de variables del backend y no la publiques. En Render, verifica que el directorio raíz del servicio contenga `package.json` y `package-lock.json`, y que el comando de compilación instale dependencias (`npm install` o `npm ci`) antes de iniciar el servidor. Ambos archivos incluyen `web-push` como dependencia de producción. La base de datos crea la tabla de suscripciones al iniciar. Al crear una cuenta o iniciar sesión, Nexa solicita automáticamente el permiso del navegador y registra el dispositivo si la persona lo concede; no hay que pulsar un botón en **Alertas**. El permiso del sistema sigue siendo obligatorio y puede rechazarse o cambiarse en los ajustes del navegador. Se necesita HTTPS. En iPhone, hay que añadir Nexa a la pantalla de inicio y usar una versión de iOS compatible con Web Push. Las notificaciones del sistema no deben estar silenciadas. Las suscripciones caducadas se eliminan automáticamente. Los bloqueos ocultan mutuamente el contenido del feed y desactivan seguimientos y mensajes entre las cuentas.

Para habilitar la bandeja de moderación, configura `ADMIN_EMAILS` en el servicio web con uno o varios correos de cuentas registradas, separados por comas. Solo esas cuentas verán **Moderación** y podrán consultar o actualizar el estado de los reportes. Los estados disponibles son pendiente, en revisión, resuelto y descartado. Configura esta variable en el panel de Render; no hace falta incluir correos en el código.

## Medios en producción

Configura `CLOUDINARY_URL` como variable de entorno del backend usando el valor de tu cuenta de Cloudinary, con el formato `cloudinary://...`. No guardes esa credencial en el código ni en el repositorio. En Render, configura la variable en el panel del servicio antes de desplegar. Si el valor falta o tiene un formato inválido, el backend seguirá iniciando, pero no aceptará cargas de medios en producción.

Se aceptan imágenes JPG, PNG, WEBP, GIF y AVIF, videos MP4, WEBM y MOV, y en los chats audio WEBM, OGG, MP3, M4A y WAV, además de PDF, texto, CSV, ZIP, DOCX y XLSX. El límite es de 50 MB por archivo y 10 archivos por carga. Clip corto y video largo aceptan video; Galería / Historia admite imágenes y videos.

## Directos en vivo

Configura `LIVEKIT_URL`, `LIVEKIT_API_KEY` y `LIVEKIT_API_SECRET` como variables privadas del servicio backend en Render. Usa la URL WebSocket segura de LiveKit Cloud, normalmente con formato `wss://...`; nunca publiques la API secret ni la incluyas en el frontend. El servidor genera tokens con permisos separados para anfitriones y espectadores. Estas mismas variables y la migración `006_messaging_features.sql` habilitan llamadas privadas de voz y video; sin ellas, los controles de llamada informan que el servicio no está configurado.

Después de desplegar, inicia sesión y abre **En vivo** para comenzar un directo o entrar a uno existente. El reproductor ocupa la pantalla completa y ofrece chat y reacciones en tiempo real (me gusta, aplausos, gracias y me encanta) para quienes estén conectados a la sala; los comentarios y reacciones solo se muestran mientras dura esa sesión. El navegador debe tener acceso a cámara y micrófono, y la página debe abrirse por HTTPS. El anfitrión puede apagar la cámara, silenciar el micrófono y finalizar el directo; una señal periódica permite marcar como terminadas las transmisiones abandonadas si el anfitrión pierde la conexión.

Web Push es el aviso del navegador/sistema, no un SMS. Con VAPID activo, se envían avisos por mensajes, llamadas y videollamadas, respuestas, me gusta, nuevos seguidores, solicitudes y aceptaciones de amistad, y directos de cuentas seguidas. Cada persona debe iniciar sesión y aceptar el permiso en cada dispositivo; no se puede activar en nombre del usuario. Para SMS se necesitaría integrar un proveedor independiente, verificar el teléfono y obtener consentimiento explícito; este proyecto no envía SMS.
