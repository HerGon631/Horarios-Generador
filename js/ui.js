import { parseCSVText, buildTargetWeekSales } from "./csv-mapper.js";
import { crearSolicitudIncidencia, resolverIncidencia } from "./incidencias.js";
import { generateSchedule } from "./engine.js";
import { exportSchedulePDF, exportScheduleCSV, groupByEtiqueta } from "./export.js";
import { saveStaffMember, saveGeneratedSchedule } from "./firestore-sync.js";

const DIAS_LABEL = ["MIÉ", "JUE", "VIE", "SÁB", "DOM", "LUN", "MAR"];
const DIAS_KEYS = ["MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO", "LUNES", "MARTES"];

export const appState = {
  activeView: "ventas",
  areaId: "default",
  session: null,
  salesWeek: [],
  staffList: [],
  incidencias: [],
  templates46h: [],
  fechasSemanaMap: {
    MIERCOLES: "2026-12-30", JUEVES: "2026-12-31", VIERNES: "2027-01-01",
    SABADO: "2027-01-02", DOMINGO: "2027-01-03", LUNES: "2027-01-04", MARTES: "2027-01-05"
  },
  ultimoResultado: { asignaciones: [], coberturaPorDia: {} },
  meta: { razonSocial: "", division: "", sucursal: "", departamento: "", numDepto: "", numSemana: "", rangoFechas: "" }
};

export function initUI(container, navButtons) {
  navButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.activeView = btn.dataset.view;
      navButtons.forEach((b) => b.classList.toggle("active", b === btn));
      renderView(container);
    });
  });
  renderView(container);
}

export function renderView(container) {
  const views = { ventas: renderVentas, personal: renderPersonal, reglas: renderReglas, horarios: renderHorarios, exportar: renderExportar };
  (views[appState.activeView] || renderVentas)(container);
}

function renderVentas(container) {
  container.innerHTML = `
    <section class="card">
      <h2>Ventas de la semana (CSV flexible)</h2>
      <p class="muted">Mapea al menos <strong>Día</strong> e <strong>Importe</strong>. Unidades, pedidos y ticket promedio son opcionales.</p>
      <input id="csv-file" type="file" accept=".csv,text/csv" />
      <div id="csv-mapper-area" class="grid-2 hidden" style="margin-top:12px;">
        <label>Día: <select id="map-dia"></select></label>
        <label>Importe: <select id="map-importe"></select></label>
        <label>Unidades: <select id="map-unidades"></select></label>
        <label>Pedidos: <select id="map-pedidos"></select></label>
        <label>Ticket Promedio: <select id="map-tp"></select></label>
        <button id="btn-procesar-csv" class="btn-primary" type="button">Procesar semana</button>
      </div>
      <div id="ventas-preview" style="margin-top:14px;"></div>
    </section>`;

  let parsed = null;
  container.querySelector("#csv-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    parsed = parseCSVText(await file.text());
    const fill = (id, opt) => {
      const el = container.querySelector(id);
      el.innerHTML = (opt ? `<option value="">-- No usar --</option>` : "") + parsed.headers.map((h) => `<option value="${h}">${h}</option>`).join("");
    };
    fill("#map-dia", false); fill("#map-importe", false); fill("#map-unidades", true); fill("#map-pedidos", true); fill("#map-tp", true);
    container.querySelector("#csv-mapper-area").classList.remove("hidden");
  });

  container.querySelector("#btn-procesar-csv").addEventListener("click", () => {
    if (!parsed) return;
    const res = buildTargetWeekSales(parsed.rows, {
      dia: container.querySelector("#map-dia").value,
      importe: container.querySelector("#map-importe").value,
      unidades: container.querySelector("#map-unidades").value || null,
      pedidos: container.querySelector("#map-pedidos").value || null,
      ticketPromedio: container.querySelector("#map-tp").value || null
    });
    appState.salesWeek = res.dias;
    container.querySelector("#ventas-preview").innerHTML = `<p><strong>Total:</strong> $${res.totalImporte.toLocaleString("es-MX")} (ignoradas: ${res.ignoredRows})</p>`;
  });
}

function renderPersonal(container) {
  const esGestor = appState.session?.role === "gestor";
  container.innerHTML = `
    <section class="card">
      <h2>Alta de colaborador</h2>
      <form id="staff-form" class="grid-2">
        <label>Nombre: <input id="st-nombre" required /></label>
        <label>Etiqueta:
          <select id="st-etiqueta">
            <option>Administrativo</option><option>Auxiliar</option><option>Apoyo</option><option>Capacitación</option>
          </select>
        </label>
        <button class="btn-primary" type="submit">Guardar colaborador</button>
      </form>
      <div id="st-msg" class="muted" style="margin-top:8px;"></div>
    </section>

    <section class="card">
      <h2>Solicitud de incidencias</h2>
      <form id="inc-form" class="grid-2">
        <label>Colaborador:
          <select id="inc-staff">
            ${appState.staffList.map((s) => `<option value="${s.id}">${s.nombre} (${s.etiqueta || "Auxiliar"})</option>`).join("")}
          </select>
        </label>
        <label>Tipo:
          <select id="inc-tipo">
            <option value="vacaciones">Vacaciones</option><option value="incapacidad">Incapacidad</option>
            <option value="horario">Solicitud de horario</option><option value="descanso">Solicitud de descanso</option>
          </select>
        </label>
        <label>Inicio: <input id="inc-inicio" type="date" required /></label>
        <label>Fin: <input id="inc-fin" type="date" required /></label>
        <label>Detalle: <input id="inc-detalle" /></label>
        <label>Comprobante (Incapacidad): <input id="inc-file" type="file" accept=".pdf,image/*" /></label>
        <button class="btn-primary" type="submit">Enviar solicitud</button>
      </form>
      <div id="inc-msg" class="muted" style="margin-top:8px;"></div>
    </section>

    <section class="card">
      <h3>Incidencias (${appState.incidencias.length})</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Staff</th><th>Tipo</th><th>Fechas</th><th>Estado</th><th>Acción</th></tr></thead>
          <tbody>
            ${appState.incidencias.map((inc) => `
              <tr>
                <td>${inc.staffId}</td><td>${inc.tipo}</td><td>${inc.fechaInicio} → ${inc.fechaFin}</td><td>${inc.estado}</td>
                <td>${esGestor ? `
                  <button data-act="ok" data-id="${inc.id}" data-tipo="${inc.tipo}">${inc.tipo === "incapacidad" ? "Validar" : "Autorizar"}</button>
                  ${inc.tipo !== "incapacidad" ? `<button data-act="no" data-id="${inc.id}" data-tipo="${inc.tipo}">Denegar</button>` : ""}
                ` : "Solo gestor"}</td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </section>`;

  container.querySelector("#staff-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    await saveStaffMember({ nombre: container.querySelector("#st-nombre").value.trim(), etiqueta: container.querySelector("#st-etiqueta").value, areaId: appState.areaId, activo: true });
    container.querySelector("#st-msg").textContent = "Colaborador guardado.";
    e.target.reset();
  });

  container.querySelector("#inc-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = container.querySelector("#inc-msg");
    try {
      await crearSolicitudIncidencia({
        staffId: container.querySelector("#inc-staff").value, areaId: appState.areaId,
        tipo: container.querySelector("#inc-tipo").value, fechaInicio: container.querySelector("#inc-inicio").value,
        fechaFin: container.querySelector("#inc-fin").value, detalle: container.querySelector("#inc-detalle").value.trim(),
        archivo: container.querySelector("#inc-file").files?.[0] || null, creadoPorUid: appState.session?.uid || "anon"
      });
      msg.textContent = "Solicitud registrada.";
      e.target.reset();
    } catch (err) { msg.textContent = `Error: ${err.message}`; }
  });

  container.querySelectorAll("button[data-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nuevoEstado = btn.dataset.act === "no" ? "denegada" : btn.dataset.tipo === "incapacidad" ? "validada" : "autorizada";
      await resolverIncidencia({ incidenciaId: btn.dataset.id, tipo: btn.dataset.tipo, nuevoEstado, session: appState.session });
      renderPersonal(container);
    });
  });
}

function renderReglas(container) {
  container.innerHTML = `
    <section class="card">
      <h2>Reglas y Plantilla 46h</h2>
      <ul>
        <li>Semáforo activo solo en Diurno, Diurno-Mixto / Mixto-Diurno y Diurno-Nocturno / Nocturno-Diurno.</li>
        <li>Rojo: &gt; 8 h efectivas (+1 h comida) · Amarillo: &lt; 8 h efectivas · Verde: 8 h efectivas.</li>
        <li>Incapacidad absorbe descanso y no se puede denegar; vacaciones no consumen descanso.</li>
      </ul>
      <p>IDs en Firestore: <strong>${appState.templates46h.length}</strong> (si está en 0, usa IDs base al generar).</p>
    </section>`;
}

function renderHorarios(container) {
  const grupos = groupByEtiqueta(appState.ultimoResultado.asignaciones);
  const bloques = Array.from(grupos.entries()).map(([etiqueta, items]) => `
    <h3>${etiqueta} (${items.length})</h3>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Colaborador</th><th>ID</th>${DIAS_LABEL.map((d) => `<th>${d}</th>`).join("")}</tr></thead>
      <tbody>${items.map((emp) => `
        <tr><td>${emp.nombre}</td><td>${emp.idHorario}</td>
        ${DIAS_KEYS.map((k) => `<td class="shift-cell flag-${emp.dias?.[k]?.flag || "off"}">${emp.dias?.[k]?.text || "OFF"}</td>`).join("")}</tr>`).join("")}
      </tbody>
    </table></div>`).join("");

  container.innerHTML = `
    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <h2>Propuesta de horarios</h2>
        <div style="display:flex;gap:8px;">
          <button id="btn-generar" class="btn-primary" type="button">Generar horario</button>
          <button id="btn-guardar-sched" type="button">Guardar en Firebase</button>
        </div>
      </div>
      <div id="sched-msg" class="muted" style="margin-top:6px;"></div>
      ${bloques || `<p class="muted">Pulsa "Generar horario" para calcular la semana.</p>`}
    </section>`;

  container.querySelector("#btn-generar").addEventListener("click", () => {
    appState.ultimoResultado = generateSchedule({
      staffList: appState.staffList, incidencias: appState.incidencias,
      templates46h: appState.templates46h, salesWeek: appState.salesWeek, fechasSemanaMap: appState.fechasSemanaMap
    });
    renderHorarios(container);
  });

  container.querySelector("#btn-guardar-sched").addEventListener("click", async () => {
    const semanaId = appState.meta.numSemana || "2026-W53";
    await saveGeneratedSchedule({ semanaId, areaId: appState.areaId, meta: appState.meta, ...appState.ultimoResultado });
    container.querySelector("#sched-msg").textContent = `Guardado en schedules/${semanaId}_${appState.areaId}`;
  });
}

function renderExportar(container) {
  const m = appState.meta;
  container.innerHTML = `
    <section class="card">
      <h2>Exportar horario (PDF con firmas y CSV)</h2>
      <div class="grid-2">
        <label>Razón Social: <input id="m-razon" value="${m.razonSocial}" /></label>
        <label>División: <input id="m-division" value="${m.division}" /></label>
        <label>Sucursal: <input id="m-sucursal" value="${m.sucursal}" /></label>
        <label>Departamento: <input id="m-depto" value="${m.departamento}" /></label>
        <label>N° Depto: <input id="m-num-depto" value="${m.numDepto}" /></label>
        <label>Semana: <input id="m-semana" value="${m.numSemana}" /></label>
        <label>Rango de fechas: <input id="m-rango" value="${m.rangoFechas}" /></label>
      </div>
      <div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap;">
        <button id="btn-exp-pdf" class="btn-primary" type="button">Exportar PDF (Horizontal + Firmas)</button>
        <button id="btn-exp-csv" type="button">Exportar CSV (UTF-8)</button>
      </div>
    </section>`;

  const sync = () => {
    appState.meta = {
      razonSocial: container.querySelector("#m-razon").value.trim(),
      division: container.querySelector("#m-division").value.trim(),
      sucursal: container.querySelector("#m-sucursal").value.trim(),
      departamento: container.querySelector("#m-depto").value.trim(),
      numDepto: container.querySelector("#m-num-depto").value.trim(),
      numSemana: container.querySelector("#m-semana").value.trim(),
      rangoFechas: container.querySelector("#m-rango").value.trim()
    };
  };

  container.querySelector("#btn-exp-pdf").addEventListener("click", () => { sync(); exportSchedulePDF({ meta: appState.meta, asignaciones: appState.ultimoResultado.asignaciones }); });
  container.querySelector("#btn-exp-csv").addEventListener("click", () => { sync(); exportScheduleCSV({ meta: appState.meta, asignaciones: appState.ultimoResultado.asignaciones }); });
}
