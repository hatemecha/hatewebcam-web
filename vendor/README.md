Runtime vendor assets
=====================

These files are loaded by the app at runtime so the local app does not depend on CDN requests.

- Font Awesome 6.5.1: `fontawesome/` (`all.min.css` plus solid, regular and brands webfonts). See `fontawesome/LICENSE.txt`.
- Archivo (variable), Instrument Sans (variable) and DM Mono webfonts: `fonts/`, licensed under SIL OFL 1.1. See `fonts/OFL-*.txt`.
- MediaPipe Face Mesh 0.4.1633559619: `mediapipe/face_mesh/`, licensed under Apache-2.0. See `mediapipe/LICENSE`.
- MediaPipe Tasks Vision 1.0.1 WASM runtime: `mediapipe/tasks-vision/wasm/`, matching the `@mediapipe/tasks-vision` npm dependency, licensed under Apache-2.0. See `mediapipe/LICENSE`.
- MediaPipe Pose Landmarker Lite model: `mediapipe/pose_landmarker/pose_landmarker_lite.task`, licensed under Apache-2.0. See `mediapipe/LICENSE`.
- MediaPipe Selfie Segmenter model: `mediapipe/image_segmenter/selfie_segmenter.tflite`, licensed under Apache-2.0. See `mediapipe/LICENSE`.
- Mediabunny 1.49.0: `mediabunny/`, licensed under MPL-2.0. See `mediabunny/LICENSE`.

Keep license files with each vendored package when updating.
