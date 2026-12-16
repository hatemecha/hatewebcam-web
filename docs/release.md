# Proceso de release

hatewebcam se publica como sitio estático en GitHub Pages y como GitHub Release a partir de un tag del mismo commit desplegado.

## Esquema de versiones

- `0.1.0-beta.N`: betas públicas.
- `0.1.0-rc.N`: candidatas previas a la versión estable.
- `0.1.0`: primera versión estable.

Los tags usan el prefijo `v` (`v0.1.0-rc.1`). No se reutilizan ni mueven tags ya publicados.

## Antes de etiquetar

1. Sincronizar `dev` y `main` con `origin`.
2. Confirmar que la matriz de navegadores está verde en el commit de release:
   - Firefox en Ubuntu (`browser-matrix.yml`).
   - WebKit en macOS (`browser-matrix.yml`).
   - Chromium en `ci.yml`.

   La matriz se dispara en pushes a `dev`. Si hace falta validar `main` antes de etiquetar, ejecutarla manualmente con `gh workflow run browser-matrix.yml --ref main` y esperar ambos jobs.

3. Actualizar la versión en:
   - `package.json`
   - `package-lock.json` (raíz y entrada del paquete)
   - `README.md` y `README.en.md`
   - `CHANGELOG.md` con una sección nueva para la versión
   - `PRODUCT.md` si cambia el estado público del producto
4. Revisar que `THIRD_PARTY_NOTICES.md` y `vendor/README.md` reflejen las versiones reales de las dependencias vendorizadas.
5. Ejecutar las comprobaciones locales sobre el árbol final:

```bash
npm ci
npm run format:check
npm run lint
npm run typecheck
npm test
npm run test:browser -- --workers=2
npm run build
npm audit
npm audit --omit=dev --audit-level=high
```

## Publicación

1. Integrar el commit de release en `main` y pushear.
2. Esperar a que `CI` termine en verde en `main`; ese workflow despliega GitHub Pages con el mismo artefacto verificado.
3. Verificar en <https://hatemecha.github.io/hatewebcam-web/> que la versión mostrada coincide con la nueva.
4. Crear el tag sobre el commit exacto de `main` ya desplegado y pushearlo:
   ```bash
   git fetch origin
   git tag v0.1.0-rc.1 <commit-de-main>
   git push origin v0.1.0-rc.1
   ```
5. Publicar el GitHub Release como pre-release (`--prerelease`) con las notas de la versión, las limitaciones de navegador conocidas y el resultado de la matriz:
   ```bash
   gh release create v0.1.0-rc.1 --verify-tag --title "hatewebcam 0.1.0-rc.1" --prerelease --notes-file notas.md
   ```

El workflow de CI no crea tags ni releases: ambas acciones son manuales para que el tag apunte siempre al commit que ya pasó por verificación y deploy.

## Después de publicar

- Confirmar que el release figura como pre-release (salvo la versión estable) y que el tag apunta al mismo commit que el despliegue de Pages.
- Registrar en `CHANGELOG.md` y en las notas cualquier limitación de navegador que siga abierta para la próxima versión.
