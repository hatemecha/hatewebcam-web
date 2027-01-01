# Rendimiento de grabación

Notas de ingeniería sobre decisiones de rendimiento. Para reproducir números, usar `scripts/recording-benchmark.mjs` contra un build de producción (`npm run build` + servir `dist/`).

## Carga inicial y editor diferido

El bootstrap webcam no importa el motor del editor. `src/app/editor-install.ts`
(timeline, Edit Assist, sesión de exportación y Visual FX) se solicita con `import()`
en el primer cambio a Video. Referencia del build de producción sin comprimir:
~312 kB de JS inicial principal + ~45 kB de chunks compartidos, y ~119 kB en el chunk
diferido del editor. La prueba `webcam boot defers the editor chunk until video mode`
falla si el editor se descarga antes de entrar a Video.

## Detector en tiempo real

La grabación reutiliza la última detección del worker cuando está ocupado; no repite lectura de píxeles ni análisis síncrono en la UI. La exportación sigue usando análisis exacto por fotograma.

## Look avanzado y Face Mesh

El look (tono + nitidez) corre en WebGL en vista previa y grabación. Face Mesh en tiempo real usa resolución reducida e intervalo mayor al grabar para evitar caídas a pocos FPS.

Face Mesh corre en un worker con inferencia en CPU (SIMD). Color copia el cuadro en la GPU y lo lee en su worker, sin `getImageData` en el hilo principal. Medido con Chromium headless, perfil Pixel 7 y una cara en movimiento como cámara simulada; no reemplaza una prueba en un teléfono real:

| Caras                                | Antes     | Ahora   |
| ------------------------------------ | --------- | ------- |
| Tareas largas al activar             | 5,8 s     | 0       |
| Primer recuadro                      | 1,6 s     | 0,35 s  |
| Vista previa                         | 21 FPS    | 30 FPS  |
| Movimientos del recuadro por segundo | 4         | 23      |
| Primer recuadro, CPU 4× más lenta    | 3,4 s     | 0,5 s   |
| Descarga del modelo                  | dos veces | una vez |

## Reproducir estrés local

```powershell
npm run build
npx serve dist -l 4175
$env:RECORDING_BENCH_URL = 'http://127.0.0.1:4175/'
$env:RECORDING_BENCH_STRESS = '1'
node scripts/recording-benchmark.mjs
```

Variables opcionales: `RECORDING_BENCH_BROWSER`, `RECORDING_BENCH_BW`, `RECORDING_BENCH_WARM`, dimensiones y ruta de salida (ver script).

## CI y Pages

GitHub Pages se publica solo si el workflow `ci.yml` pasa en `main`.

Los resultados dependen del navegador, GPU, codificador y combinación de efectos activos.
