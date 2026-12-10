# showreel incluido (vendor)

- **Origen:** https://github.com/HeyRenan/showreel, licencia MIT (ver `LICENSE`).
- **Commit:** `059b973da7db3f94d77ad6b10afc23c0845587fc` (2026-10-07), versión 1.7.0.

## Qué se copió

- `showreel/scripts/` (sin `__tests__/` ni `preflight.sh`)
- `showreel/lib/`
- `showreel/skills/showreel/references/`. `rec.mjs --grammar` lee de aquí `rec-cookbook.md`.

No se copió el `SKILL.md` de showreel. Tutorial Studio tiene sus propias skills.

## Parches

Cada parche está marcado en el código con un comentario `tutorial-studio:`.

1. **`scripts/ensure-deps.mjs`: carpeta de dependencias configurable.**
   - `DEPS_DIR` respeta la variable `SHOWREEL_DEPS_DIR`.
   - Tutorial Studio la apunta a `~/.tutorial-studio/showreel-deps` para que Chromium no se vuelva a descargar con cada actualización del plugin.
2. **`scripts/ensure-deps.mjs`: npm en Windows.**
   - `npm` es `npm.cmd` en Windows y `execFileSync` no lo encuentra sin shell.
   - Se agregó `runNpm()`, que en Windows usa `execSync`.
3. **`scripts/ensure-deps.mjs`: instalación de Chromium en Windows.**
   - Se ejecuta `node node_modules/playwright/cli.js install …` en lugar del shim `.bin/playwright`, que en Windows es `.cmd`.
4. **`scripts/ensure-deps.mjs`, `scripts/rec-page.mjs` y `lib/browser.mjs`: import en Windows.**
   - `import("C:\\…\\index.mjs")` falla en Windows: Node lee `C:` como esquema de URL.
   - Se agregó `playwrightImportUrl()`, que devuelve una URL `file://`, y ambos `import()` la usan.

## Actualizar showreel

1. Clona el repositorio de showreel.
2. Copia de nuevo las carpetas listadas arriba.
3. Vuelve a aplicar los parches. Búscalos con `grep -rn "tutorial-studio:"`.
4. Verifica que `PLAYWRIGHT_VERSION` no cambió de forma incompatible.
5. Corre la prueba: `/tutorial-studio:preparar prueba`.
