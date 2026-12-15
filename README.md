# Calculadora de recibo CFE

Herramienta estática en español para estimar recibos domésticos de CFE a partir de:

- lectura anterior y actual del medidor
- fecha de corte del recibo anterior y fecha de la lectura actual
- tarifa impresa (`1`, `1A`–`1F` o `DAC`)
- ciclo mensual o bimestral
- mes de inicio de la temporada de verano en la localidad

Todo el cálculo corre en el navegador. No hay backend ni envío de datos.

## Demostración local

```bash
npm install
npm run dev
```

## Pruebas y build

```bash
npm test
npm run lint
npm run build
npm run preview
```

## Publicación en GitHub Pages

1. Sube el repositorio a GitHub.
2. En **Settings → Pages**, elige origen **GitHub Actions**.
3. El flujo [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) ejecuta lint, pruebas, build y despliegue.
4. La app usa `base: './'` para funcionar en la raíz o en un subdirectorio del repositorio.

## Metodología

1. **Consumo observado** = lectura actual − lectura anterior.
2. **Promedio diario** = consumo observado ÷ días transcurridos.
3. **Proyección** = promedio diario × días del periodo (hasta el próximo corte).
4. **Bloques** mensuales oficiales se duplican en facturación bimestral.
5. **Cuotas** mensuales: para periodo mensual se usan las vigentes 15 días antes del corte; para bimestral, 30 días antes (Manual de disposiciones DOF).
6. **Verano**: seis meses consecutivos desde el mes de inicio local. Periodos mixtos usan umbrales de 15/16, 30/31 y 45/46 días.
7. **Mínimo**: 25 kWh mensuales (50 kWh en bimestre).
8. **IVA**: 16% sobre energía y cargos opcionales capturados.
9. **DAC**: no se reclasifica automáticamente por un solo periodo. CFE usa el **promedio móvil de los últimos 12 meses** frente al límite de alto consumo de la tarifa. Con historial opcional se puede estimar ese promedio: 12 consumos mensuales o 6 totales bimestrales (`suma / 12`). El ritmo actual del periodo se compara con el umbral diario de referencia (`límite mensual / 30`) en la barra de cupos.

### Ejemplo de aceptación

- Lecturas: 1000 → 1200 entre el 30 de junio y el 16 de julio de 2026  
- Resultado: **200 kWh en 16 días** = **12.5 kWh/día**  
- Proyección bimestral (60 días) a 12.5 kWh/día = **750 kWh**  
- Tarifa 1B, todo en verano: **250 básico + 200 intermedio + 300 excedente**

## Fuentes de datos

La app no consulta CFE en tiempo de ejecución: usa una **fotografía estática** dentro del repo, que un flujo de GitHub Actions mantiene al día automáticamente (ver [Sincronización automática de tarifas CFE](#sincronización-automática-de-tarifas-cfe)).

- **Precios publicados** (cuotas domésticas 1–1F y DAC por región): archivos **generados** `src/data/rates/rates-YYYY.ts` (uno por año, contrato en [`src/data/rates/schema.ts`](src/data/rates/schema.ts)) y el registro `src/data/rates/index.ts`. Cada archivo lleva `asOf`, la fecha de la última sincronización que cambió sus datos.
- **Estructura** que casi nunca cambia (cupos de kWh por bloque, límites de alto consumo DAC, temperaturas mínimas de verano, etiquetas): TypeScript escrito a mano en `src/data`.

Fuentes oficiales (únicas que deben usarse):

| Qué | Dónde | Cadencia |
| --- | --- | --- |
| Cuotas domésticas 1, 1A–1F | Una página por tarifa: [1](https://app.cfe.mx/Aplicaciones/CCFE/Tarifas/TarifasCRECasa/Tarifas/Tarifa1.aspx), [1A](https://app.cfe.mx/Aplicaciones/CCFE/Tarifas/TarifasCRECasa/Tarifas/Tarifa1A.aspx), [1B](https://app.cfe.mx/Aplicaciones/CCFE/Tarifas/TarifasCRECasa/Tarifas/Tarifa1B.aspx), [1C](https://app.cfe.mx/Aplicaciones/CCFE/Tarifas/TarifasCRECasa/Tarifas/Tarifa1C.aspx), [1D](https://app.cfe.mx/Aplicaciones/CCFE/Tarifas/TarifasCRECasa/Tarifas/Tarifa1D.aspx), [1E](https://app.cfe.mx/Aplicaciones/CCFE/Tarifas/TarifasCRECasa/Tarifas/Tarifa1E.aspx), [1F](https://app.cfe.mx/Aplicaciones/CCFE/Tarifas/TarifasCRECasa/Tarifas/Tarifa1F.aspx); respaldo: oficio **TFSB Domésticas y Factor de Ajuste** en [Acuerdos SHCP](https://app.cfe.mx/Aplicaciones/CCFE/Tarifas/TarifasCRECasa/Acuerdos/AcuerdosCasa.aspx) | Una vez al año (el oficio trae los 12 meses) |
| Cuotas DAC de las **seis regiones** (cargo fijo + energía) | [Tarifa DAC](https://app.cfe.mx/Aplicaciones/CCFE/Tarifas/TarifasCRECasa/Tarifas/TarifaDAC.aspx), sección **6.- Cuotas aplicables**; respaldo: oficio **Tarifa DAC {mes} {año}** en Acuerdos SHCP | Cada mes |
| Límites de alto consumo (kWh/mes que disparan DAC) | Misma página Tarifa DAC, tabla por tarifa 1–1F | Casi nunca |
| Reglas de facturación (verano, mixto, mínimo, IVA) | [Manual de disposiciones (DOF)](http://www.diputados.gob.mx/LeyesBiblio/regla/n365.pdf) | Rara vez |

Qué publica el portal (y por tanto qué hay en los archivos generados):

- **DAC:** solo los meses cuyas tablas tienen datos. El selector puede listar un mes antes de que CFE publique sus cuotas; ese mes se omite.
- **Tarifa 1:** los 12 meses, sin verano.
- **1A–1F:** el portal solo muestra la temporada que corresponde al mes de inicio de verano elegido (febrero–mayo). Combinando los inicios se obtienen verano para febrero–octubre y fuera de verano para enero–abril y agosto–diciembre. **Fuera de verano de mayo a julio nunca se publica** para 1A–1F; la app usa en esos meses la Tarifa 1 del mismo mes (en todos los meses visibles de 2026, fuera de verano 1A–1F es idéntico a Tarifa 1).

### Lectura manual (solo como respaldo)

Si el flujo automático falla y hace falta comprobar un número a mano:

- **DAC:** en Tarifa DAC elige año y, en **6.- Cuotas aplicables**, el mes. Salen dos tablas: Baja California y Baja California Sur (cargo fijo + energía verano + fuera de verano) y Central, Noroeste, Norte y Noreste, Sur y Peninsular (mismo cargo fijo + una sola energía, `energyNonSummer = null`).
- **Domésticas:** en cada página `Tarifa1*.aspx` elige año, en 1A–1F el **mes de inicio de verano** y luego el mes de consulta. El texto muestra “2.1 Temporada de verano” o “2.2 Temporada fuera de verano” con básico / intermedio (o intermedio bajo/alto en 1C–1F verano) / excedente y los cupos (“primeros N”, “siguientes N”).

La misma lista de fuentes aparece en la calculadora y en `#/tariffs`.

## Limitaciones

- No afiliado a CFE. El aviso-recibo oficial prevalece.
- CFE asigna tarifa y verano por **localidad**; no publica un catálogo completo abierto. Por eso la herramienta pide confirmar tarifa y mes de inicio de verano con tu recibo.
- DAP, adeudos, créditos y convenios municipales no se estiman automáticamente (puedes capturar un cargo opcional conocido).
- Los precios DAC cambian mensualmente; las domésticas, cuando SHCP publica un nuevo TFSB. La sincronización automática los recoge dos veces por semana; entre una publicación de CFE y la siguiente sincronización la app puede ir unos días atrasada.

## Privacidad

Los datos del formulario no salen del navegador. No hay cookies de seguimiento ni llamadas de red durante el cálculo.

## Actualizar tarifas

Los precios **no se editan a mano**: los escribe `npm run sync:cfe-rates` (ver la sección siguiente). Lo que sí se edita a mano, y solo cuando el resumen de la sincronización lo señala:

- **Cupos de kWh por bloque** (`blocksBySeason`) y **límites de alto consumo DAC** (`dacLimitKwhMonth`) en `src/data/tariffs-YYYY.ts`. El resumen avisa con “kWh allowance drift” o “DAC high-consumption limit drift”; corrige el valor, ajusta las pruebas y publica.
- Notas y textos que mencionen fechas o meses concretos.

### Correr la sincronización en local

```bash
# Escribe src/data/rates/rates-YYYY.ts e index.ts si algo cambió
npm run sync:cfe-rates

# Solo ver qué cambiaría (no escribe archivos de tarifas)
npm run sync:cfe-rates -- --dry-run

# Otro directorio de salida o un año concreto
npm run sync:cfe-rates -- --out /tmp/cfe-rates --year 2026

# Pruebas offline de los scripts (fixtures HTML reales del portal)
npx vitest run scripts
```

Tarda unos 2–3 minutos (unas 350 peticiones con una pausa breve entre cada una). Siempre deja `artifacts/cfe-monitor/report.json` y `artifacts/cfe-monitor/summary.md`. Código de salida `0` = revisado (imprime `changed=true|false`); `1` = no se pudo revisar (descarga, parseo, estructura o una comprobación de cordura), y en ese caso no escribe nada.

`asOf` solo cambia cuando cambian los datos de ese año: una corrida sin novedades deja los archivos idénticos byte a byte (sin diff en git).

Si se borran meses DAC del portal que ya estaban en un archivo, se conservan y el resumen lo indica.

### Nuevo año

No requiere trabajo manual: el script revisa todos los años del selector del portal que sean **≥ el año más reciente ya generado**. Cuando CFE publique 2027, la siguiente corrida crea `rates-2027.ts`, lo añade a `index.ts` y abre el PR. Un año que el selector ya lista pero sin ninguna tabla publicada se omite. Si aparece en Acuerdos SHCP el oficio TFSB de un año que el portal aún no muestra, el resumen lo avisa.

Revisa en ese PR si cambiaron cupos o límites DAC (aparecen como *drift*) y si `src/data` necesita la estructura del año nuevo.

## Sincronización automática de tarifas CFE

El flujo [`.github/workflows/cfe-rates-sync.yml`](.github/workflows/cfe-rates-sync.yml) corre **lunes y jueves a las 14:23 UTC** (y con **Run workflow**):

1. Instala dependencias y corre las pruebas de `scripts/`.
2. `npm run sync:cfe-rates`: descarga del portal CFE (formularios ASP.NET) DAC 1–12 y las siete tarifas domésticas con los inicios de verano 2–5, aplica comprobaciones de cordura y escribe los archivos generados. Sube `artifacts/cfe-monitor/` como artefacto del run.
3. **Sin cambios:** termina en verde y cierra el issue `CFE rate sync failing` si estaba abierto.
4. **Con cambios:** corre `npm run lint && npm test && npm run build`, hace commit en la rama `bot/cfe-rates` (force-push, siempre la misma rama), abre o actualiza el PR **“Update CFE rates (AAAA-MM-DD)”** con el resumen como descripción y, salvo que `CFE_AUTO_MERGE` sea `false`, lo fusiona (squash) y lanza `deploy-pages.yml` en `main` (los merges hechos con `GITHUB_TOKEN` no disparan los flujos de push).
5. **Fallo** (pruebas, descarga, parseo, estructura, comprobaciones, o lint/test/build sobre los datos nuevos): abre el issue **`CFE rate sync failing`** con etiqueta `cfe-data` (o comenta en él si ya está abierto) con el resumen y el enlace al run, y el job termina en rojo. Si falló lint/test/build, el PR queda abierto sin fusionar.
6. Siempre, al final, vuelve a habilitar el propio flujo por API para que la regla de 60 días sin actividad de GitHub no lo desactive.

Las notificaciones llegan como avisos normales de GitHub (issues y PRs); no hace falta configurar SMTP ni secretos.

Comprobaciones que bloquean la escritura: un precio de energía ≤ 0 o > 50 $/kWh, un cargo fijo DAC fuera de (0, 1000], un mes DAC con menos de seis regiones o más de un cargo fijo, una tarifa 1A–1F sin verano de febrero a octubre o sin fuera de verano en enero–abril y agosto–diciembre, Tarifa 1 sin los 12 meses, bloques publicados distintos de los que espera la app, o dos inicios de verano que muestren precios distintos para el mismo mes y temporada.

El certificado de `app.cfe.mx` llega sin su intermedio; el script lo descarga de la URL “CA Issuers” del propio certificado y verifica la cadena completa (nunca desactiva la verificación TLS).

### Configuración única del repositorio

- **Settings → Actions → General → Workflow permissions:** marca **“Allow GitHub Actions to create and approve pull requests”**. Sin esto el paso que abre el PR falla (y se abre el issue).
- **Variable opcional `CFE_AUTO_MERGE`** (Settings → Secrets and variables → Actions → *Variables*): ponla en `false` para que el flujo solo abra el PR y lo deje para revisión manual. Sin la variable, o con cualquier otro valor, fusiona automáticamente cuando lint, pruebas y build pasan.
- Si `main` tiene protección de rama con revisiones obligatorias, el merge automático fallará y se abrirá el issue: usa `CFE_AUTO_MERGE=false` o permite el bypass para `github-actions[bot]`.

### Cómo se cierra el issue

Se cierra solo en la siguiente corrida correcta. Según el resumen del issue:

- **Fallo de red o del portal:** suele resolverse solo; puedes relanzar con **Run workflow**.
- **Cambió la estructura del sitio:** actualiza los parsers en `scripts/cfe-monitor/` (y sus fixtures HTML) y haz merge.
- **Comprobación de cordura:** revisa el número en el portal; si es correcto, ajusta la comprobación en `scripts/cfe-monitor/sync.ts`.
- **Lint/test/build:** revisa el PR abierto de `bot/cfe-rates`; las pruebas de la app pueden fijar valores que cambiaron.

Notas: los cron de GitHub usan UTC, solo corren en la rama por defecto y a veces se retrasan; usa **workflow_dispatch** para una prueba inmediata.
