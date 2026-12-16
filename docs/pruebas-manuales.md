# Registro de pruebas manuales

Pruebas hechas con hardware real (guitarra, cámara, micrófono, teléfono), en orden. Cada entrada:
qué se probó, con qué equipo, qué se observó, y qué cambió en el código por eso. Las pruebas
automáticas viven en `lib/*.test.ts` (`node --test lib/*.test.ts`); esto es lo que solo se puede
ver con una guitarra en la mano. Las limitaciones que quedan y el trabajo futuro están en
[camara-limitaciones.md](camara-limitaciones.md).

**Equipo de las pruebas** (salvo que se diga otra cosa): PC Windows 11 con Chrome; cámara web USB
(1280×720, ~15 fps con poca luz); interfaz de audio Focusrite (guitarra en la entrada 2, canal
derecho); guitarra eléctrica tipo Stratocaster, diapasón oscuro con marcadores de punto. Pieza con
poca luz y una lámpara blanca.

---

## Transcripción audio → tablatura (experimento, `/tablatura?debug`)

### 2026-11-05 — Primera prueba con guitarra real
- **Probado:** grabar unas notas sueltas a 80 BPM con la guitarra por la Focusrite.
- **Observado:** salían 1-2 notas, todas incorrectas, aunque la Focusrite mostraba señal.
- **Causa:** la Focusrite pone el instrumento en la entrada 2 (canal derecho) y Chrome entrega el
  estéreo sin mezclar cuando se desactiva la cancelación de eco; la grabación leía solo el canal
  izquierdo (la entrada de micrófono, vacía).
- **Cambio:** la grabación mezcla a mono antes de analizar (`components/RecordTabModal.tsx`).

### 2026-11-05 — Segunda prueba (3 tomas guardadas en WAV con `?debug`)
- **Observado:** casi no detectaba notas; la grabación sonaba bien; la toma parecía empezar tarde.
- **Análisis de las tomas:** la señal estaba sana (pico 0,35-0,45). Fallaban dos cosas: las cuerdas
  siguen sonando bajo la nota siguiente (sin un tono único: Pitchy daba 20-50 Hz) y el pulsado nuevo
  solo subía el volumen 1,4-1,6× (el umbral era 1,6×). El "empieza tarde" era la reacción normal
  (~0,4 s después de la cuenta).
- **Cambio:** detección rehecha: inicios por flujo espectral (SuperFlux), tono de cada pulsado por
  lo que el pulsado añadió al espectro, corrección de octava, y la grilla anclada a la primera nota.
  Con eso dos tomas dieron E2 · C3 · E3 · G3 · C4.
- **Decisión (2026-11-07):** sigue siendo impreciso para uso real y nadie querría transcribir así;
  queda como experimento detrás de `?debug`, no como función.

---

## Revisión de digitación por cámara

### 2026-11-08 — Paso 1: cámara + esqueleto de la mano (`/dev/camera`)
- **Medido:** aceleración GPU; inferencia ~28 ms con la mano en cuadro, 5-15 ms sin mano; 15 fps a
  1280×720 (límite de la cámara con poca luz, no de la app).
- **Observado:** funciona y es rápido; con piel clara y bien iluminada el esqueleto blanco casi no se
  veía; la mano que rasguea sale borrosa (exposición larga).
- **Cambio:** esqueleto celeste; se pide 30 fps a la cámara; controles de exposición en el Paso 2.

### 2026-11-08 — Paso 2: calibración y lectura de cuerda/traste
- **Observado:**
  - "Lee bastante bien"; a veces confunde la cuerda vecina (difícil mantener la guitarra quieta).
  - El pulgar, escondido tras el mástil, hacía saltar el esqueleto.
  - Permitía una calibración imposible (puntos del traste cruzados: forma de corbatín).
  - Faltaban ayudas visuales para saber qué es la cejuela y qué alambre tocar.
  - Un acorde de Do se leyó con las cuerdas espejadas: los clics se hicieron empezando por la 1ª cuerda.
- **Cambio:** el orden de los clics ya no importa (la 6ª cuerda es el borde de arriba en pantalla);
  se rechazan formas imposibles con su motivo; traste de calibración elegible (5/7/12); dibujo guía
  de qué tocar; pulgar oculto.

### 2026-11-08 — Calibración en el traste 12
- **Observado:** lectura menos precisa que calibrando en el 5; la cuadrícula comprimía los trastes
  hacia la cejuela. El selector de traste no respondía.
- **Causa:** el mástil se modelaba como rectángulo, pero las cuerdas se abren (≈35 mm en la cejuela,
  ≈44 mm en el traste 12); la apertura se leía como perspectiva. En prueba sintética: un traste de
  error a mitad del mástil. El selector estaba deshabilitado mientras se calibraba.
- **Cambio:** modelo de mástil en abanico; selector siempre activo; texto de los clics corregido.

### 2026-11-08 — Seguimiento del mástil (Paso 2b)
- **Observado:** "se ve fantástico", calza mejor con el mástil real; a 15 fps funciona; solo se
  tuerce con movimientos violentos; se pierde en momentos razonables.
- **Cambio:** los clics de calibración se ocultan al terminar (quedaban donde estuvo el mástil).

### 2026-11-08 — Punto de presión del dedo
- **Observado:** con 0,3 (hacia el nudillo) la lectura caía una cuerda más abajo. Se probó el
  deslizador: con **0,15** la mayoría de los dedos de un Do leían la cuerda y traste correctos.
- **Hipótesis del usuario (confirmada en el código):** se pisa con la punta, y desde una cámara de
  frente los dedos suben desde el borde de la 1ª cuerda, así que retroceder hacia el nudillo baja una cuerda.
- **Cambio:** valor por defecto 0,15.

### 2026-11-09 — Paso 3: comparación con el acorde (`/acordes` → "Revisar con cámara")
- **Acordes probados:** Am, G, D (y F en la lista).
- **Observado:**
  - Desfase sistemático de una cuerda hacia la 1ª en todos los fallos: Am índice cuerda 1 en vez de
    2; G anular 5 en vez de 6; G meñique 2 en vez de 1; D índice 2 en vez de 3.
  - La punta del dedo se detecta a distinta altura del dedo (el modelo no espera manos tras un mástil).
  - Esqueleto con temblor.
  - El mástil digital gira en sentido antihorario cuando la mano lo tapa mucho, sin mover la guitarra.
  - No gustó el círculo punteado grande en el diagrama.
  - El recuadro negro antes de activar la cámara era muy alto y el texto quedaba abajo.
- **Cambio:** ajuste de similitud (sin giro falso; en prueba con ruido: 25 px de deriva antes, <1 px
  después); toda la mano suavizada; puntos en los nudillos; punto gris del tamaño normal en el
  diagrama; recuadro 16:9 con el texto centrado.

### 2026-11-09 — Después de los cambios del Paso 3
- **Observado:** el dedo 3 se ve claramente en la 6ª cuerda pero se lee en la 5ª (mismo desfase).
  Pidió suavizado extra contra el temblor, quitar los contornos y "fijar" el dedo correcto.
- **Cambio:** fijación de dedos (estricta: solo desde una lectura exacta, se suelta al moverse una
  cuerda completa); detección de temblor en el suavizado; sin contornos en el esqueleto.
- **Resultado:** "se ve y se siente un poco mejor".
- **Pendiente:** el desfase de una cuerda (paso "Ajustar dedos", o detección de cuerdas para saber
  si es el mapeo de cuerdas o el paralaje de la punta).

### 2026-11-09 — Teléfono (Xiaomi antiguo) en producción (plainchord.vercel.app)
- **Observado:** la cámara va lenta; los puntos de calibración son demasiado pequeños para tocarlos;
  es casi imposible mantener el teléfono quieto mientras se toca la pantalla.
- **Cambio:** en dispositivos táctiles la revisión muestra un aviso ("funciona en un computador con
  cámara web") en lugar de la cámara, sin pedir permiso de cámara.

### 2026-11-09 — Espacios entre trastes "a veces sí, a veces no"
- **Observado:** la lectura de cada espacio entre trastes era irregular.
- **Causa probable:** error de los clics, distorsión del lente gran angular y trastes lejanos de pocos
  píxeles (la escala del mástil no influye: dos clics la fijan).
- **Cambio:** medición de los alambres de los trastes tras calibrar (`lib/fretDetection.ts`). En
  prueba sintética: error ≤0,15 traste hasta el 18, frente a hasta 2,1 trastes solo con el modelo.
- **Pendiente:** probarlo con la cámara real.

### 2026-11-09 — Medición de trastes y cejilla, con la cámara real
- **Equipo:** la misma cámara USB de escritorio (no hay notebook en las pruebas).
- **Medición de trastes:** "funcionó muy bien".
- **Exposición manual:** esta cámara no la ofrece al navegador (no se puede cambiar).
- **Superposición en el diagrama:** cuando un dedo equivocado cae en el lugar que el acorde le da a
  otro dedo, el punto gris tapaba el punto del diagrama y rompía la figura. Ideas del usuario: un
  color intermedio (amarillo, "lugar correcto, dedo equivocado") o mantener el punto del diagrama
  sin marcarlo como correcto. Se eligió la segunda (no agrega nada nuevo que aprender).
- **Cejilla (probada antes de la medición de trastes):** se fijó con el índice en la cuerda más
  grave y luego permitió moverlo por todo el traste sin soltarse.
- **Causa:** se aceptaba la punta del índice en cualquier cuerda de la cejilla; la cámara solo ve la
  punta, y en una cejilla real la punta termina sobre la cuerda superior de la barra (la 6ª en Fa).
- **Cambio:** en una cejilla la punta debe estar en la cuerda superior de la barra; al deslizarla
  hacia abajo se suelta la fijación y se marca como cuerda equivocada. En el diagrama, los dedos
  equivocados sobre lugares del acorde ya no se dibujan encima.

### 2026-11-09 — Cejilla con la regla nueva, desfase de cuerda y uso del modal
- **Cejilla:** "funciona mejor ahora" con la punta exigida en la cuerda superior de la barra.
- **Diagrama:** dejar el punto del diagrama sin marca cuando un dedo equivocado cae ahí "siempre se lee bien".
- **Desfase de una cuerda:** con los trastes ya medidos, el usuario lo atribuye a los límites de la
  detección de la mano (la punta se ubica a distinta altura del dedo), no al mapeo del mástil.
  Mejorarlo de verdad pediría trabajo manual: etiquetar imágenes de manos pisando cuerdas y
  reentrenar o ajustar un modelo (trabajo futuro, fuera del alcance de la demo).
- **Uso:** para cambiar de acorde había que cerrar la revisión, editar la progresión, abrirla,
  activar la cámara y calibrar de nuevo.
- **Cambio:** la progresión se edita dentro del modal (mismo campo que en /acordes, sin cerrar la cámara).
- **Texto:** las lecturas en español estaban en primera persona ("no lo veo…"); ahora impersonales
  ("no se ve…"), como lo escribiría una persona.
- **Aviso de React en desarrollo:** "hydration mismatch" por `crossorigin="anonymous"` en el
  `<video>`. El HTML del servidor no lo trae: lo agrega una extensión del navegador antes de que
  React hidrate. Silenciado solo en ese elemento.

### 2026-11-11 — Grabaciones propias medidas (acordes quietos, webcam)
- **Qué:** 14 videos de 10-15 s (1080p, 30 fps) en `Desktop/Plainchorddatavideos` (fuera del
  repositorio): C, Am, G, D de frente con la toma habitual, con otra toma de la mano y en ángulo
  3/4, más un C y un G armados mal a propósito. G con la digitación del usuario (medio en la 6ª,
  índice en la 5ª, meñique en la 1ª). Medidos con `scripts/own-videos/evaluate.mjs`, que repite el
  pipeline de la app fotograma a fotograma (calibración, trastes medidos, seguimiento del mástil,
  suavizado, estabilizador y fijación). Se mide la segunda mitad de cada video.
- **Resultado** (fotogramas con el acorde completo leído "bien"):

  | Acorde | De frente | Otra toma | 3/4 |
  |---|---|---|---|
  | Am | 100 % | 90 % | 100 % |
  | C | 76 % | 100 % | 100 % |
  | D | 0 % (medio: traste 3 en vez de 2, en la 1ª) | 0 % | 100 % |
  | G | 0 % (medio: 5ª en vez de 6ª) | 0 % (meñique no visto) | 0 % (medio: cuerda equivocada) |

  C y G armados mal: **nunca** se leyeron como bien (en el C, el anular se marca en la cuerda
  equivocada).
- **Lectura:** las cuerdas interiores se leen bien; fallan los dedos en las cuerdas de los bordes
  (6ª y 1ª) vistos de frente. El ángulo 3/4 arregló el D pero no el G: el dedo en la 6ª cuerda se
  lee en la 5ª en los tres videos de G. Es el punto débil concreto.
- **Punto de presión:** probado 0 / 0,05 / 0,15 / 0,25 en todos los videos; 0,15 sigue siendo el
  mejor y ninguno arregla D ni G. No es un ajuste.
- **Error encontrado en la medición:** sin seguimiento del mástil la cuadrícula se sale del
  mástil al rasguear (la guitarra se mueve); hay que replicarlo para medir.

### 2026-11-12 — Mismas grabaciones con el refinador de punta
- **Qué:** las 14 grabaciones del 2026-11-11, repetidas por el código de la app con el refinador
  (`lib/fingerRefiner*.ts`) y la regla del alambre. Detalle y método en
  [camara-limitaciones.md](camara-limitaciones.md).
- **Resultado** (acorde completo leído bien; red que no vio ese acorde):

  | Acorde | De frente | Otra toma | 3/4 |
  |---|---|---|---|
  | Am | 100 % | 4 % (medio en la cuerda de al lado) | 100 % |
  | C | 100 % | 95 % | 100 % |
  | D | 100 % | 100 % | 100 % |
  | G | 100 % | 31 % (meñique tapado) | 100 % |

  Promedio 85 % (antes 56 %). C y G armados mal: nunca aceptados.
- **Con el modelo final** (entrenado con todas las grabaciones, el que va en la app): 93 %; fallan
  en parte D y G con la otra toma (54 % y 59 %).
- **No probado todavía:** cámara en vivo en el navegador.

### 2026-11-12 — Refinador en vivo (localhost, cámara USB)
- **Carga:** el modelo y el runtime llegan con estado 200 (pestaña Red, filtro `onnx`).
- **Lectura:** el G "se detecta mucho más fácil que antes" (antes no se leía nunca de frente).
- **Cambio:** aviso bajo el video cuando la corrección de puntas no carga (`camera.refinerFailed`);
  la revisión sigue funcionando con las puntas de MediaPipe.
- **Sin revisar aún:** fluidez del video y demora al cambiar de acorde.

### 2026-11-19 — Demo en clase (sala de clases, de pie)
- **Luz:** la iluminación de la sala era mala y el modelo leyó poco bien.
- **Calibración:** de pie y estirando el brazo hacia el mouse, lejos de la pantalla, los dos puntos
  del traste 12 no se distinguían (astigmatismo); los clics se hicieron a ojo. En la casa, sentado y
  cerca de la pantalla, no había pasado.
- **Pendiente a considerar:** ayuda para apuntar los clics (por ejemplo, una lupa al calibrar), o
  calibrar en el traste 5 o 7 cuando la pantalla queda lejos.

### 2026-11-24 — Aviso de luz (localhost, cámara web)
- **Probado:** revisión con cámara con la luz de la pieza encendida y apagada.
- **Observado:** con la luz apagada aparece el aviso de poca luz (`camera.light.dark`); con luz no
  aparece nada.
- **No reproducible en casa:** un ambiente con poca luz. La única fuente es una lámpara de
  escritorio y la exposición automática de la cámara la compensa siempre (la imagen se ve clara);
  esta cámara no ofrece controles manuales de exposición.
- **Borrosa y lavada (`/dev/camera`, fila "Luz"):** con huella en la lente o una bolsa plástica,
  "borrosa" apareció solo un par de segundos; "lavada" nunca, ni con la lámpara directo a la lente
  (imagen blanca: brillo 255, contraste 0). Causa: sin mano a la vista el aviso medía la imagen
  entera y solo revisaba oscuridad. Los números sí lo detectaban: nitidez 0,01 con la huella, 0,00
  con el reflejo, 0,41 en la pieza oscura pero nítida.
- **Cambio:** sin mano a la vista también se revisan contraste y nitidez, esta última con un umbral
  más bajo (0,1 en vez de 0,3) porque una pared lisa baja la nitidez de la imagen entera.
- **Repetido tras el cambio:** con grasa de la frente en la lente, "borrosa" aparece bien. Con la lente
  limpia a veces decía "borrosa" sin estarlo: el umbral cerca de la mano o el mástil bajó de 0,3 a
  0,2, y "borrosa" y "lavada" pasan a ser una nota gris discreta; "poca luz" sigue en rojo.

### 2026-11-24 — Lupa al calibrar (localhost, cámara web)
- **Probado:** calibrar con la lupa (círculo a 3× junto al cursor, video en vivo, con espejo y sin
  espejo) en la revisión con cámara y en `/dev/camera`.
- **Observado:** funciona bien; la cruz cae donde cae el clic. La cámara es gran angular y hace ver
  el mástil más lejos, así que el aumento pasó a ser un ajuste ("Lupa": 2× a 6×, 3× por defecto, o
  "Desactivada"; guardado en el navegador).
- **También:** el aviso de poca luz pasó de rojo a un rojo mezclado con gris, para que no alarme.

### 2026-11-25 — Puntos de destino sobre el mástil (localhost, cámara web)
- **Probado:** tras calibrar, elegir acordes en la revisión con cámara, con y sin cejilla (F).
- **Observado:** los anillos blancos caen sobre el mástil con un tamaño acorde a la separación de las
  cuerdas; la cejilla se ve bien como cápsula. Sin número de dedo a propósito: el diagrama al lado
  ya lo muestra y un número no se leería a ese tamaño.

### 2026-11-25 — Bloqueo amplio, rescate y ajustes de la mano (localhost, `/dev/camera`)
- **Probado:** con un acorde elegido, el "área de bloqueo amplia" y el rescate (punto tapado
  comparado con la foto del mástil vacío); luego el suavizado y la confianza mínima de mano.
- **Observado:** el área amplia al principio también iniciaba el bloqueo: un dedo que venía desde
  el traste equivocado quedaba bloqueado antes de estar en su sitio. Se dejó en un solo sentido:
  el bloqueo empieza solo con una lectura exacta y el área amplia solo lo sostiene. Sigue sin estar
  claro si se siente mejor; más permisivo se siente bien.
- **Error encontrado:** la mano que rasguea (la que no se lee) se dibujaba sin suavizar, por eso
  temblaba con el puño quieto y los controles del filtro no cambiaban nada. Ahora se suaviza igual.
  Solo afectaba al dibujo, no a las lecturas.
- **Ajustes elegidos:** beta del filtro 0,02 → 0,015 (corte mínimo sin cambios, 1,2 Hz) y
  confianza mínima de mano 0,5 → 0,7, porque a veces el antebrazo se tomaba por una mano. Falta
  probar 0,7 con poca luz.
- **Después:** los valores nuevos no dieron problemas; cambiar la confianza reinicia el modelo un
  momento. El área amplia y el rescate fueron difíciles de evaluar: una vez detectó de golpe algo
  sobre la guitarra, sin poder repetirlo. Resultado no concluyente.
- **También:** las dos líneas de la palma (muñeca a nudillos del índice y del meñique) pasaron a
  dibujarse tenues, porque al tocar la palma queda detrás del mástil y tapaban los dedos. Mejor así.
- **Revertido:** con confianza 0,7 la mano tardaba en aparecer y costaba que la tomara, con sábanas
  beige detrás (poco contraste con la piel). Vuelve a 0,5: con poca luz pasaría lo mismo.

---

### 2026-12-14 — Temblor de las puntas con la imagen congelada (localhost, `/dev/camera`)
- **Probado:** acorde de Re sostenido, imagen de la cámara congelada (el mismo cuadro en cada iteración), con una lectura temporal de cuánto se mueve cada dedo en 2 s en tres etapas: punta del modelo de mano, después del suavizado One Euro y después del refinador. Unidades: espacios entre cuerdas y entre trastes; desde 0,65 una lectura puede cambiar sola.
- **Antes:** sobre una imagen idéntica, el modelo de mano se movía hasta 1,38 cuerdas (dedo 2, en la 1.ª cuerda); el suavizado lo dejaba en 0,53, pero el refinador lo devolvía a 0,72, sobre el umbral. Todo el movimiento era entre cuerdas (≤ 0,09 trastes). El refinador recibía los puntos crudos del modelo, así que su recorte seguía esa deriva.
- **Cambio:** el refinador lee la mano suavizada (la misma desde la que ya se medía su corrección).
- **Después:** final 0,20 / 0,13 / 0,12 cuerdas en los dedos 1 a 3, igual al suavizado (0,19 / 0,12 / 0,10); el meñique, que no se usa en Re, 0,34. Sin cambios entre punto refinado y sin refinar.
- **Ojo:** `/dev/camera` tiene activos el rescate y el bloqueo amplio, que hacen que un dedo quede «en su lugar» con más facilidad; la tabla mide antes del bloqueo, pero lo de que ya no pasa a incorrecto hay que confirmarlo en la revisión real.

## Revisión combinada cámara + micrófono

### 2026-11-16 — Paso 1: micrófono por rasgueo (modo demo)
- **Probado:** `/acordes?demo`, revisión con cámara, botón "Rasguear C (demo)" con la cámara activa.
- **Observado:** cada rasgueo sintetizado se reconoce como C; la cámara no se pone más lenta con el
  micrófono encendido (el análisis de acorde corre una vez por rasgueo, no continuo).
- **No probado todavía:** guitarra real por la Focusrite (un resultado por rasgueo, mismo acorde dos
  veces seguidas), selector de entrada de audio, micrófono de la sala.

### 2026-11-16 — Pasos 1 y 2 con guitarra real (Focusrite), acorde C
- **Probado:** micrófono por rasgueo y veredicto combinado, en `/acordes` sin `?demo`, entrada
  Focusrite elegida en Ajustes; levantar dedos, apagar cuerdas y otros errores a propósito.
- **Observado:** cuando el error se oye claramente, la app también lo detecta. Errores sutiles que sí
  detectó: levantar el dedo 2 en C, y rasguear con los dedos en el borde izquierdo del traste
  (trasteo). Errores mínimos que todavía pasan como C: rasguear sin el dedo 1 (queda la 2ª al aire:
  suena Cmaj7, "casi gemelo" de C que el detector acepta a propósito). Ese caso es el objetivo del
  Paso 3 (revisión por cuerda).
- **Cambio:** la tarjeta "Último rasgueo" pasa bajo el video; la columna derecha se llenaba y dejaba
  cada vez menos espacio para desplazarse.

### 2026-11-16 — Paso 3: revisión por cuerda, 4 rasgueos de C grabados (Focusrite, `?debug`)
- **Probado:** C bien, C sin el dedo 1, C con el dedo 2 sobre la cuerda 3 (G), C sin el dedo 3. Clips
  de ~3,4 s guardados con `?debug` (en `Plainchorddatavideos/Strums`, fuera del repo) y vueltos a
  analizar sin conexión en la ventana juzgada y en ventanas posteriores.
- **Observado, con los umbrales de los tests sintéticos (sin ajustar):**
  - C bien: ninguna cuerda marcada; la 2 y la 1 quedan "no se puede distinguir" (octavas de otras).
  - Sin el dedo 1: la cuerda 2 sale "al aire". El acorde completo igual se reconocía como C (0,922
    contra Cmaj7 0,897): solo la revisión por cuerda lo detecta.
  - Dedo 2 sobre la G: la cuerda 4 sale "al aire" y la 3 "no suena" (se oyó Dm7).
  - Sin el dedo 3: la cuerda 5 sale "al aire". En la ventana juzgada la 3 salía además "no suena"
    (falso): en ese clip la ventana empezaba justo en el rasgueo, con la púa aún cruzando las cuerdas.
    Desde 0,1 s después, las cuatro tomas se leen bien.
- **Cambio:** el juicio espera 450 ms después del inicio del rasgueo en vez de 300
  (`lib/strumDetect.ts`). Más tarde no conviene: el C bien caía bajo el umbral del acorde completo
  un segundo después del rasgueo.

---

### 2026-12-14 — Micrófono en la revisión con cámara, uso real (producción)
- **Observado (usuario, sin medición formal):** el veredicto por rasgueo dentro del modal de cámara funciona bien en el uso diario; en sus palabras, "da un poco de miedo" lo preciso que es.
- **Pendiente:** registrar algún error a propósito con la misma configuración, para dejar evidencia de qué detecta además de la impresión.

## Detección de acordes con micrófono común (KPI-03, PE-10)

### 2026-11-18 — Micrófono de la cámara web, 28 acordes × 3 rasgueos (producción)
- **Probado:** tarjeta "Último rasgueo" de la revisión con cámara (cámara apagada, solo micrófono), micrófono de la webcam sobre el monitor a ~75 cm; rasgueo mixto con dedos y púa.
- **Resultado:** 74 de 84 rasgueos (88 %, meta ≥ 85 % cumplida); 24 de 28 acordes en al menos 2 de 3.
- **Fallos:** Am 1/3 (tomado como C7), A7 1/3 (mejor candidato, apenas bajo el umbral), Am7 1/3 (C, C7 o Cadd9; tiene las mismas notas que C6), D7 2/3 (rasgueo débil con dedos), Dm7 0/3 (tomado como F; mismas notas que F6).
- **Observado:** las cejillas de B y los acordes sus se reconocen con facilidad. En "Tocar junto" Am y Am7 también cuestan; un rasgueo fuerte ayuda.
- **Diferencia con la señal directa (83 %, 14/10):** cambió el método de lectura (por rasgueo, 450 ms después), así que la mejora no se atribuye solo al micrófono. G7, B y Bb, que fallaban en octubre, pasaron 3/3.

### 2026-11-18 — Teléfono Android (producción)
- **Probado:** afinador con guitarra real (afinar la guitarra completa) y una progresión en "Tocar" con el micrófono del teléfono.
- **Resultado:** ambos funcionan sin dificultad. No se midió el porcentaje con el protocolo de 28 acordes × 3 rasgueos.

### 2026-12-14 — Señal directa (Focusrite), segunda medición, 28 acordes × 3 rasgueos (producción)
- **Probado:** el mismo protocolo que la medición con la webcam (tarjeta "Último rasgueo" de la revisión con cámara, cámara apagada, lectura por rasgueo 450 ms después), con la guitarra conectada a una sola entrada de la Focusrite. La pastilla se cambió entre mástil y puente varias veces durante la sesión (no se mantuvo fija).
- **Resultado:** 80 de 84 rasgueos (95 %, meta ≥ 85 % cumplida), contando el primer intento de cada acorde; 26 de 28 acordes en al menos 2 de 3 (27 con la repetición de C7). Si se cuenta la repetición de C7 tras afinar, 82 de 84 (98 %).
- **Fallos:** G7 1/3 (tomado como G; pasa con un rasgueo firme por todas las cuerdas, y con la pastilla del puente el resultado mejoró). C7 1/3 en el primer intento con la guitarra levemente desafinada; tras ajustarla con el afinador de PlainChord pasó 3/3.
- **Observado:** Am, A7, Am7, D7 y Dm7, que fallaban con el micrófono de la webcam, pasaron 3/3. Un F mal digitado igual se reconoció como F.
- **Diferencia con la señal directa de octubre (83 %, 14/10):** cambió el método de lectura (por rasgueo, 450 ms después), así que la mejora no se atribuye solo a la señal.

## Navegación con teclado (KPI-05)

### 2026-11-18 — 13 tareas solo con teclado, Firefox de escritorio
- **Probado:** inicio, menú, preferencias, tema, campo de progresión, sección de tonalidades, afinador, tocar junto, revisión con cámara, glosario, tablatura, guía y pie de página, solo con Tab, Mayús+Tab, Enter, Espacio, flechas y Esc.
- **Resultado:** 10 tareas completas y 3 parciales; foco visible en todo momento.
- **Fallas, corregidas el mismo día y vueltas a probar en localhost:**
  - El campo de progresión usaba Tab para autocompletar y alternar sugerencias, así que el foco no salía del campo (trampa de teclado). Ahora Esc descarta las sugerencias y el siguiente Tab sale; se muestra "Esc para cancelar".
  - En el historial de tablaturas, Enter sobre eliminar abría la tablatura en vez de borrarla. Además, en Firefox el borrado tardaba un segundo en verse; ahora la fila se quita al instante.
  - La ventana de una técnica no recibía el foco, así que las flechas movían la página. Ahora lo recibe, Esc lo devuelve a la nota y Tab pasa a la técnica siguiente en vez de saltar al pie de página.
- **Limitación:** la calibración de la cámara exige hacer clic en cuatro puntos del video; no tiene alternativa con teclado.
- **Observado:** abrir un menú no cierra el que está abierto (hay que cerrarlo con Esc antes). El permiso de micrófono y cámara es una ventana de Firefox, alcanzable con teclado por un recorrido poco evidente. El riel bajo la tablatura permite avanzar y retroceder en ella con el teclado.

## Estrés en el cliente

### 2026-11-18 — Tablatura de 1 200 compases, Chrome de escritorio (producción)
- **Probado:** archivo Guitar Pro 7 propio, generado con alphaTab (`estres-1200.gp`, 255 KB, sin canción: ejercicio con corcheas, bend, vibrato, slide, hammer-on y acordes en ciclo). Se importó en /es/tablatura, se recorrió entera, se reprodujo y se abrió la ventana de una técnica. Medido con PerformanceObserver (tareas largas y eventos) y los intervalos entre fotogramas (monitor de 144 Hz).
- **Resultado:** de importar a ver la tablatura, 1,94 s; tareas largas durante la carga de 306, 611 y 106 ms (la mayor, 0,6 s); 59 MB de memoria, 63 MB al reproducir.
  - Recorrer los 1 200 compases en 15 s: 120 fotogramas por segundo, p95 de 14 ms, máximo de 21 ms, ninguna tarea larga.
  - Reproducción (15 s): 115 fotogramas por segundo, máximo de 21 ms, ninguna tarea larga; el cursor sigue la nota.
  - Clic en una nota con técnica: la ventana se abre en 136 ms. Detener la reproducción: 168 ms. Ambos bajo los 200 ms que Google considera buena respuesta (INP).
- **Criterio (sin bloqueos, p95 ≤ 1 s):** cumplido. La única pausa notable es la de 0,6 s al importar, una sola vez.
- **Ojo al medir:** con la ventana de Chrome tapada por otra, el navegador baja la animación a 1 fotograma por segundo y la medición sale falsa; hay que tenerla al frente.

### 2026-11-18 — 30 minutos de micrófono en "Tocar" (producción, Chrome de escritorio)
- **Probado:** /es/acordes con G - D - Em - C, "Tocar" escuchando 30,6 min seguidos con el micrófono de la webcam; rasgueos al inicio y al final, ruido de la pieza entre medio. Muestra cada 30 s (61 muestras) de memoria, fotogramas y tareas largas.
- **Resultado:** 144 fotogramas por segundo en las 61 muestras (el máximo del monitor), p95 de 7 ms y máximo de 14 ms; ninguna tarea larga. La memoria oscila entre 24 y 55 MB por la recolección de basura y termina en 30 MB, sin crecer con el tiempo. Al final seguía escuchando y avanzando por la progresión (llegó a Em).
- **Criterio (sin bloqueos, p95 ≤ 1 s):** cumplido.
- **Servidor (k6 con 200 usuarios):** no se ejecutó. PlainChord no tiene lógica de servidor: Vercel solo entrega archivos estáticos desde su CDN, así que la prueba mediría la red de Vercel y consumiría la transferencia del plan Hobby.

## Afinador

### 2026-12-12 — Aguja al apagarse la cuerda (localhost, guitarra real)
- **Observado antes:** en la segunda mitad de la nota la aguja temblaba y se apagaba pronto. Causa: cada cuadro bajo la claridad mínima (0,85) borraba la mediana y la lectura, y la aguja saltaba al centro y volvía; además la mediana era de 8 cuadros (≈ 55 ms en un monitor de 144 Hz).
- **Cambio:** `PitchSmoother` en `lib/tuning.ts`: mediana de los últimos 200 ms, la lectura se mantiene 250 ms sin cuadros buenos, y mientras hay una nota en pantalla también cuentan cuadros más débiles (claridad ≥ 0,6) si caen a menos de 50 cents de ella. Una nota nueva sigue exigiendo 0,85.
- **Resultado:** la aguja se mantiene quieta hasta que la cuerda deja de sonar; el usuario lo da por bueno.
- **Observado:** durante un rato no marcó nada; el cable del micrófono estaba mal enchufado y metía ruido. Al ajustarlo funcionó. Con ruido, el afinador no arranca una nota en vez de mostrar una falsa.

### 2026-12-15 — Preferir la interfaz de audio (producción, laptop, Focusrite Scarlett)
- **Cambio (642af1e):** sin una entrada elegida, la app abre la predeterminada y cambia a una interfaz de audio si hay una conectada (por nombre: Focusrite, Behringer UMC, PreSonus, iRig…). Ya no hace falta dejar la Focusrite como predeterminada de Windows.
- **Resultado:** funciona; con la predeterminada en el micrófono de la laptop, la app toma la Scarlett.
- **Observado:** al cambiar a «predeterminada», la app volvió a la Scarlett. Para la demo es lo que conviene; para otros usuarios queda por decidir si una elección explícita de la predeterminada debería respetarse. No se cambia hasta después de la defensa.

## Pruebas pendientes
- Micrófono por rasgueo con un teléfono (la Focusrite y la webcam ya se probaron).
- Con el refinador en vivo: D de frente, fluidez del video y demora al cambiar de acorde.
- Editar la progresión dentro del modal con la cámara activa (¿se mantiene la calibración?).
- Otra cámara y otra luz, para la demo (la del lugar de la demo, si se conoce).
- Aviso de luz: repetir "borrosa" y "lavada" tras el cambio; una sala con poca luz real.
