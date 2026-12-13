# Seguridad de dependencias

Registro de las alertas de seguridad de dependencias (Dependabot en GitHub y `npm audit`): qué se revisó, si afecta a quien usa PlainChord, qué se hizo y qué queda pendiente. Una entrada por revisión, con fecha.

Criterio general: PlainChord procesa todo en el navegador y no tiene servidor propio con datos de usuarios, así que lo primero en cada alerta es ver si el código vulnerable llega al navegador del usuario o si solo corre en herramientas de desarrollo (lint, compilación).

---

## 2026-11-16

**Estado al revisar:** Dependabot mostraba 2 alertas abiertas (23 ya cerradas). `npm audit` mostraba además una tercera, aún no publicada en GitHub.

| Alerta | Gravedad | De dónde viene | ¿Llega al usuario? |
|---|---|---|---|
| minimatch: posible denegación de servicio con patrones glob (#26) | Moderada | `typescript-eslint` → `@typescript-eslint/typescript-estree` → minimatch 10.2.6. Solo herramientas de lint. | No. Solo corre al revisar el código propio con ESLint, con patrones que define el proyecto. |
| deepmerge: `mergeObject()` permite contaminar el prototipo del objeto devuelto (#25) | Baja | `meyda` 5.6.3 declara `@rollup/plugin-node-resolve` como dependencia normal (debería ser de desarrollo), y ese plugin trae deepmerge 4.3.1. | No. Es un plugin de empaquetado de Rollup; la app nunca lo ejecuta, y el código de detección de acordes no lo usa. |
| zod: consumo excesivo de memoria al validar colecciones muy grandes | Alta | `eslint-config-next` → `eslint-plugin-react-hooks` → zod 4.6.2. Solo herramientas de lint. | No. |

**Qué se hizo:**

- `npm audit fix` (solo actualizaciones compatibles, sin `--force`): zod 4.6.2 → 4.6.7 (alerta resuelta) y typescript-eslint 8.70.0 → 8.72.2, más ajustes menores de otras dependencias de lint. Solo cambió `package-lock.json`.
- Verificado después: ESLint da exactamente los mismos resultados que antes (31 errores y 60 avisos, todos previos a este cambio).

**Qué queda abierto y por qué:**

- **minimatch (#26):** el arreglo existe en minimatch 11.0.1 en adelante, pero la última versión de typescript-eslint (8.72.2) sigue pidiendo minimatch 10. Forzarlo con `overrides` arriesga romper el lint por un cambio de versión mayor, para un riesgo que solo existe en desarrollo. Se espera a que typescript-eslint publique una versión que use minimatch corregido; revisar con `npm audit` en la próxima sesión.
- **deepmerge (#25):** no hay versión corregida (todas las versiones desde la 4.2.0 están afectadas). La única "solución" que ofrece npm es bajar meyda a 5.6.2, lo que toca la librería de detección de acordes por un código que no se ejecuta. Se acepta el riesgo. En GitHub se puede descartar la alerta con el motivo "El código vulnerable no se usa realmente" (*Vulnerable code is not actually used*).

---

## 2026-12-12

**Estado al revisar:** al hacer push, GitHub avisó de 3 alertas de Dependabot (1 alta, 2 moderadas). Revisadas con `npm audit` (la CLI de GitHub no está instalada en este equipo, así que no se vieron los números de alerta). `npm audit` mostraba 8 paquetes afectados, que se reducen a dos librerías:

| Alerta | Gravedad | De dónde viene | ¿Llega al usuario? |
|---|---|---|---|
| cross-spawn: inyección de comandos y argumentos en Windows al lanzar archivos por lotes (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f) | Crítica en npm (alta en GitHub) | `eslint` 9.39.5 → cross-spawn 7.0.6. Solo herramientas de lint. | No. Solo corre en el equipo de desarrollo, con comandos que define ESLint. |
| minimatch: denegación de servicio con patrones glob (GHSA-g3hv-75wg-m249, la #26 pendiente desde el 16/11) y `minimatch.escape()` que no escapa bien (GHSA-c859-jr93-m5j4) | Moderada | `typescript-eslint` → `@typescript-eslint/typescript-estree` → minimatch 10.2.6. Solo lint. | No. |

**Qué se hizo:**

- `npm audit fix` (sin `--force`): typescript-eslint pasó a 8.75.0, que ya pide minimatch ^11.0.1 (queda minimatch 11.0.13), y cross-spawn pasó a 7.1.2. Solo cambió `package-lock.json`.
- Verificado después: `npm audit` da 0 vulnerabilidades; ESLint da los mismos resultados que antes (31 errores y 60 avisos, todos previos); las 395 pruebas pasan.

**Qué queda abierto:**

- **minimatch (#26):** resuelto; typescript-eslint publicó la versión que se esperaba.
- **deepmerge (#25):** `npm audit` ya no la marca (deepmerge 4.3.1 sigue instalado por meyda). Si sigue abierta en GitHub, vale el mismo descarte que el 16/11: el código vulnerable no se usa.
