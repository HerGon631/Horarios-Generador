import { parseCSVText, buildTargetWeekSales } from "./csv-mapper.js";
import { crearSolicitudIncidencia, resolverIncidencia, filtrarIncidenciasActivas } from "./incidencias.js";
import {
  generateScheduleProposal,
  findBestTemplateForManualDraft,
  computeWorkloadScores,
  extractStartSlots,
  normalizeDistributionRules,
  ETIQUETA_ORDER,
  buildWeekDays
} from "./engine.js";
import { buildDefaultTemplates46h, parseTemplatesCSV, getTotalHours, evaluateShiftDuration, normalizeShiftText } from "./templates-46h.js";
import { buildScheduleDocumentHTML, openSchedulePrintOrPDF, groupByEtiqueta } from "./export.js";
import {
  saveStaffMember,
  deleteStaffMember,
  saveTemplate,
  deleteTemplate,
  updateIncidencia,
  saveGeneratedSchedule,
  deleteSavedSchedule,
  saveUserPreferences
} from "./firestore-sync.js";

const BASE_DIAS = ["MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO", "LUNES", "MARTES"];
const PICO_LAPSOS = ["06-09", "09-12", "12-15", "15-18", "18-21", "21-23"];

let distClearLockUntil = 0;

export function shouldAcceptRemoteDistPrefs(remotePrefs = {}) {
  if (Date.now() < distClearLockUntil) {
    const remoteTs = Number(remotePrefs?.updatedClientAt || 0);
    return remoteTs >= distClearLockUntil;
  }
  return true;
}

function defaultSalesWeek() {
  return BASE_DIAS.map((dia) => ({
    dia, importe: 0, unidades: 0, pedidos: 0, ticketPromedio: 0, pesoVenta: 0,
    horasPico: "", operacionInicio: "06:00", operacionFin: "22:30",
    servicioInicio: "07:00", servicioFin: "22:00", tiendaInicio: "07:00", tiendaFin: "23:00"
  }));
}

function calcDaysBetween(inicio, fin) {
  if (!inicio || !fin) return 0;
  const a = new Date(`${inicio}T12:00:00`);
  const b = new Date(`${fin}T12:00:00`);
  const diff = Math.round((b - a) / 86400000) + 1;
  return diff > 0 ? diff : 0;
}

function calcVacationDaysExcludingOff(inicio, fin, staffId) {
  if (!inicio || !fin) return { totalDias: 0, diasHabiles: 0, diasOff: 0 };
  const emp = appState.staffList.find((s) => s.id === staffId);
  const offDayKey = emp?.defaultOffDay || "";
  const dayKeys = ["DOMINGO", "LUNES", "MARTES", "MIERCOLES", "JUEVES", "VIERNES", "SABADO"];
  const cur = new Date(`${inicio}T12:00:00`);
  const end = new Date(`${fin}T12:00:00`);
  if (end < cur) return { totalDias: 0, diasHabiles: 0, diasOff: 0 };

  let diasHabiles = 0;
  let diasOff = 0;
  while (cur <= end) {
    if (offDayKey && dayKeys[cur.getDay()] === offDayKey) diasOff++;
    else diasHabiles++;
    cur.setDate(cur.getDate() + 1);
  }
  return { totalDias: diasHabiles + diasOff * 2, diasHabiles, diasOff };
}

function isDiurnaOrMixtaDiurna(tpl) {
  const txt = `${tpl?.id || ""} ${tpl?.descripcion || ""}`.toUpperCase().replace(/[_\s]+/g, "-");
  return txt.includes("DIURNA") || txt.includes("DIURNA-MIXTA") || txt.includes("MIXTA-DIURNA");
}

function getTemplateSemaphoreClass(tpl) {
  if (tpl.colorOverride === "yellow") return "tpl-yellow";
  if (tpl.colorOverride === "red") return "tpl-red";
  if (tpl.colorOverride === "green") return "";
  if (!isDiurnaOrMixtaDiurna(tpl)) return "";

  const activeHours = BASE_DIAS.map((d) => getTotalHours(tpl.dias?.[d] || "OFF")).filter((h) => h > 0);
  if (!activeHours.length) return "";
  const avg = activeHours.reduce((a, b) => a + b, 0) / activeHours.length;
  if (avg < 9) return "tpl-yellow";
  if (avg > 9) return "tpl-red";
  return "";
}

function buildDaysFromTemplateForStaff(tpl, staffId, days) {
  const activeInc = filtrarIncidenciasActivas(appState.incidencias || []).filter((i) => i.staffId === staffId);
  const incDays = new Set();
  const vacDays = new Set();

  for (const inc of activeInc) {
    for (const wd of days) {
      if (wd.iso >= inc.fechaInicio && wd.iso <= (inc.fechaFin || inc.fechaInicio)) {
        if (inc.tipo === "incapacidad") incDays.add(wd.key);
        else if (inc.tipo === "vacaciones") vacDays.add(wd.key);
      }
    }
  }

  const out = {};
  for (const wd of days) {
    const rawShift = tpl?.dias?.[wd.key] || "OFF";
    const esOff = normalizeShiftText(rawShift) === "OFF";
    if (incDays.has(wd.key)) { out[wd.key] = { text: "INC", flag: "neutral" }; continue; }
    if (vacDays.has(wd.key)) { out[wd.key] = esOff ? { text: "OFF", flag: "off" } : { text: "VAC", flag: "neutral" }; continue; }
    const ev = evaluateShiftDuration(rawShift, tpl?.descripcion || "");
    out[wd.key] = { ...ev, colorOverride: tpl?.colorOverride || "" };
  }
  return out;
}

function recalculateCoverageFromAssignments(asignaciones, days) {
  const coberturaPorDia = Object.fromEntries(days.map((d) => [d.key, 0]));
  for (const emp of asignaciones || []) {
    for (const wd of days) {
      const cell = emp.dias?.[wd.key];
      if (cell && cell.text !== "OFF" && cell.text !== "INC" && cell.text !== "VAC") {
        coberturaPorDia[wd.key]++;
      }
    }
  }
  return coberturaPorDia;
}

async function persistPrefsSafe(patch, statusEl) {
  const uid = appState.session?.uid;
  if (!uid) {
    if (statusEl) statusEl.textContent = "Sin sesión activa para guardar en Firebase.";
    return false;
  }
  try {
    await saveUserPreferences(uid, appState.areaId, {
      ...patch,
      updatedClientAt: Date.now()
    });
    return true;
  } catch (err) {
    if (statusEl) statusEl.textContent = `Error al guardar en Firebase: ${err.code || err.message}`;
    return false;
  }
}

export const appState = {
  activeView: "ventas",
  areaId: "la-comer-en-tu-casa",
  session: null,
  weekStartIso: "2026-12-30",
  weekDays: buildWeekDays("2026-12-30"),
  salesWeek: defaultSalesWeek(),
  staffList: [],
  incidencias: [],
  templates46h: [],
  reglasList: [],
  historialHorarios: [],
  draftAssignments: {},
  editingDraftStaffId: "",
  distributionRules: normalizeDistributionRules({}),
  yellowMaxConfig: { maxPerDay: 0, tolerance: 1 },
  generationSeed: 0,
  tplFilter: "",
  showTemplatesTable: true,
  editingTplIdx: null,
  variants: [],
  activeVariantIndex: 0,
  ultimoResultado: { asignaciones: [], coberturaPorDia: {}, capacityByDay: {}, warnings: [], weekDays: buildWeekDays("2026-12-30") },
  meta: {
    razonSocial: "", division: "", sucursal: "", departamento: "La Comer en tu Casa",
    numDepto: "", numSemana: "53", rangoFechas: "2026-12-30 al 2027-01-05"
  }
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
  const workloadByDay = computeWorkloadScores(appState.salesWeek);
  const total = appState.salesWeek.reduce((s, d) => s + Number(d.importe || 0), 0);
  const rangeInputs = (i, prefix, sVal, eVal) => `
    <div style="display:flex;align-items:center;gap:4px;white-space:nowrap;">
      <input data-i="${i}" data-f="${prefix}Inicio" type="time" value="${sVal || ""}" style="width:96px;" />
      <span>a</span>
      <input data-i="${i}" data-f="${prefix}Fin" type="time" value="${eVal || ""}" style="width:96px;" />
    </div>`;

  container.innerHTML = `
    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <h2>Ventas de la semana (CSV flexible)</h2>
        <button id="btn-limpiar-ventas" type="button">Limpiar datos</button>
      </div>
      <input id="csv-file" type="file" accept=".csv,text/csv" />
      <div id="csv-mapper-area" class="grid-2 hidden" style="margin-top:12px;">
        <label>Día: <select id="map-dia"></select></label>
        <label>Importe: <select id="map-importe"></select></label>
        <label>Unidades: <select id="map-unidades"></select></label>
        <label>Pedidos: <select id="map-pedidos"></select></label>
        <label>Ticket Promedio: <select id="map-tp"></select></label>
        <button id="btn-procesar-csv" class="btn-primary" type="button">Cargar CSV a la tabla</button>
      </div>
    </section>
    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <h2>Módulos diarios: Venta, Carga de Trabajo y Horarios</h2>
        <button id="btn-recalc-pesos" class="btn-primary" type="button">Recalcular carga</button>
      </div>
      <p class="muted">Total semanal estimado: <strong>$${total.toLocaleString("es-MX")}</strong></p>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Día</th><th>Importe ($)</th><th>Unidades</th><th>Pedidos</th><th>Ticket Prom.</th>
              <th>Carga %</th><th>Horas Pico</th><th>Operación</th><th>Servicio</th><th>Tienda</th>
            </tr>
          </thead>
          <tbody>
            ${appState.salesWeek.map((d, i) => {
              const selectedLapsos = String(d.horasPico || "").split(",").map((s) => s.trim()).filter(Boolean);
              const picoBtns = PICO_LAPSOS.map((lap) => {
                const active = selectedLapsos.includes(lap);
                return `<button type="button" data-pico-i="${i}" data-lap="${lap}" class="${active ? "btn-primary" : ""}" style="padding:3px 6px;font-size:0.75rem;">${lap}</button>`;
              }).join("");
              return `
                <tr>
                  <td><strong>${d.dia}</strong></td>
                  <td><input data-i="${i}" data-f="importe" type="number" step="0.01" value="${d.importe}" style="width:90px;" /></td>
                  <td><input data-i="${i}" data-f="unidades" type="number" value="${d.unidades || 0}" style="width:66px;" /></td>
                  <td><input data-i="${i}" data-f="pedidos" type="number" value="${d.pedidos || 0}" style="width:66px;" /></td>
                  <td><input data-i="${i}" data-f="ticketPromedio" type="number" step="0.01" value="${d.ticketPromedio || 0}" style="width:80px;" /></td>
                  <td><strong>${workloadByDay[d.dia] ?? 0}%</strong></td>
                  <td><div style="display:flex;flex-wrap:wrap;gap:3px;min-width:155px;">${picoBtns}</div></td>
                  <td>${rangeInputs(i, "operacion", d.operacionInicio, d.operacionFin)}</td>
                  <td>${rangeInputs(i, "servicio", d.servicioInicio, d.servicioFin)}</td>
                  <td>${rangeInputs(i, "tienda", d.tiendaInicio, d.tiendaFin)}</td>
                </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
    </section>`;

  container.querySelector("#btn-limpiar-ventas").addEventListener("click", () => {
    if (!confirm("¿Limpiar todos los datos de ventas y horarios de esta semana?")) return;
    appState.salesWeek = defaultSalesWeek();
    renderVentas(container);
  });
  container.querySelectorAll("button[data-pico-i]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const i = Number(btn.dataset.picoI);
      const lap = btn.dataset.lap;
      const cur = String(appState.salesWeek[i].horasPico || "").split(",").map((s) => s.trim()).filter(Boolean);
      appState.salesWeek[i].horasPico = (cur.includes(lap) ? cur.filter((x) => x !== lap) : [...cur, lap]).join(", ");
      renderVentas(container);
    });
  });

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
    appState.salesWeek = res.dias.map((nd) => ({ ...(appState.salesWeek.find((p) => p.dia === nd.dia) || {}), ...nd }));
    renderVentas(container);
  });
  container.querySelectorAll("input[data-f]").forEach((el) => {
    el.addEventListener("change", () => {
      const i = Number(el.dataset.i);
      const f = el.dataset.f;
      appState.salesWeek[i][f] = ["importe", "unidades", "pedidos", "ticketPromedio"].includes(f) ? Number(el.value) || 0 : el.value;
    });
  });
  container.querySelector("#btn-recalc-pesos").addEventListener("click", () => renderVentas(container));
}

function renderPersonal(container) {
  const role = appState.session?.role;
  const isPelicano = role === "pelicano";
  const canManageInc = role === "gestor" || role === "admin";
  const staffMap = Object.fromEntries(appState.staffList.map((s) => [s.id, s.nombre]));
  const pendientes = appState.incidencias.filter((i) => i.estado === "pendiente" || i.estado === "pendiente_validacion");
  const autorizadas = appState.incidencias.filter((i) => i.estado === "autorizada");
  const validadas = appState.incidencias.filter((i) => i.estado === "validada");
  const denegadas = appState.incidencias.filter((i) => i.estado === "denegada");

  const renderIncTable = (titulo, list, showActions = false) => `
    <h3>${titulo} (${list.length})</h3>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Colaborador</th><th>Tipo</th><th>Fechas</th><th>Detalle</th><th>Estado</th><th>Acción</th></tr></thead>
      <tbody>${list.length ? list.map((inc) => `
        <tr>
          <td>${staffMap[inc.staffId] || inc.staffId}</td><td>${inc.tipo}</td>
          <td>${inc.fechaInicio}${inc.fechaFin && inc.fechaFin !== inc.fechaInicio ? ` → ${inc.fechaFin}` : ""}</td>
          <td>${inc.detalle || "-"}</td><td>${inc.estado}</td>
          <td>
            ${showActions && inc.estado === "pendiente" ? `<button type="button" data-edit-inc="${inc.id}">Editar</button>` : ""}
            ${showActions && canManageInc ? `<button type="button" data-act="ok" data-id="${inc.id}" data-tipo="${inc.tipo}">${inc.tipo === "incapacidad" ? "Validar" : "Autorizar"}</button>${inc.tipo !== "incapacidad" ? `<button type="button" data-act="no" data-id="${inc.id}" data-tipo="${inc.tipo}">Denegar</button>` : ""}` : ""}
          </td>
        </tr>`).join("") : `<tr><td colspan="6" class="muted">Sin registros</td></tr>`}
      </tbody>
    </table></div>`;

  const staffSection = isPelicano ? "" : `
    <section class="card">
      <h2>Alta / Edición de colaborador</h2>
      <form id="staff-form" class="grid-2">
        <input id="st-id" type="hidden" />
        <label>N° Empleado: <input id="st-num" required /></label>
        <label>Nombre completo: <input id="st-nombre" required /></label>
        <label>Puesto: <input id="st-puesto" /></label>
        <label>Etiqueta: <select id="st-etiqueta"><option>Administrativo</option><option>Auxiliar</option><option>Apoyo</option><option>Capacitación</option></select></label>
        <label>Descanso predeterminado (OFF): <select id="st-off"><option value="">-- Automático --</option>${BASE_DIAS.map((d) => `<option value="${d}">${d}</option>`).join("")}</select></label>
        <button class="btn-primary" type="submit">Guardar colaborador</button>
      </form>
      <div id="st-msg" class="muted" style="margin-top:8px;"></div>
      <h3>Personal registrado (${appState.staffList.length})</h3>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>N° Empleado</th><th>Nombre</th><th>Puesto</th><th>Etiqueta</th><th>OFF</th><th>Acciones</th></tr></thead>
        <tbody>${appState.staffList.map((s) => `
          <tr><td><strong>${s.numEmpleado || "-"}</strong></td><td>${s.nombre}</td><td>${s.puesto || "-"}</td><td>${s.etiqueta || "Auxiliar"}</td><td>${s.defaultOffDay || "Auto"}</td>
          <td><button type="button" data-edit-staff="${s.id}">Editar</button><button type="button" data-del-staff="${s.id}">Eliminar</button></td></tr>`).join("")}
        </tbody>
      </table></div>
    </section>`;

  container.innerHTML = `${staffSection}
    <section class="card">
      <h2>Solicitud de incidencias</h2>
      <form id="inc-form" class="grid-2">
        <input id="inc-edit-id" type="hidden" />
        <label>Colaborador: <select id="inc-staff">${appState.staffList.map((s) => `<option value="${s.id}">${s.numEmpleado ? s.numEmpleado + " - " : ""}${s.nombre}</option>`).join("")}</select></label>
        <label>Tipo: <select id="inc-tipo"><option value="vacaciones">Vacaciones</option><option value="incapacidad">Incapacidad</option><option value="horario">Solicitud de horario</option><option value="descanso">Solicitud de descanso</option></select></label>
        <label id="lbl-inc-inicio">Fecha inicio: <input id="inc-inicio" type="date" required /></label>
        <label id="lbl-inc-fin">Fecha fin: <input id="inc-fin" type="date" required /></label>
        <label id="lbl-inc-hora" class="hidden">Hora solicitada: <input id="inc-hora" type="time" /></label>
        <label id="lbl-inc-detalle">Detalle / Folio: <input id="inc-detalle" /></label>
        <button class="btn-primary" type="submit">Guardar solicitud</button>
      </form>
      <div id="inc-counter" class="muted" style="margin-top:8px;"></div>
      <div id="inc-msg" class="muted" style="margin-top:4px;"></div>
    </section>
    <section class="card">${renderIncTable("Pendientes / Por validar", pendientes, true)}${renderIncTable("Autorizadas", autorizadas)}${renderIncTable("Validadas", validadas)}${renderIncTable("Denegadas", denegadas)}</section>`;

  const staffForm = container.querySelector("#staff-form");
  const stMsg = container.querySelector("#st-msg");
  if (staffForm) {
    staffForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await saveStaffMember({
          id: container.querySelector("#st-id").value || undefined,
          numEmpleado: container.querySelector("#st-num").value.trim(),
          nombre: container.querySelector("#st-nombre").value.trim(),
          puesto: container.querySelector("#st-puesto").value.trim(),
          etiqueta: container.querySelector("#st-etiqueta").value,
          defaultOffDay: container.querySelector("#st-off").value || "",
          areaId: appState.areaId,
          activo: true
        });
        e.target.reset();
        container.querySelector("#st-id").value = "";
        if (stMsg) stMsg.textContent = "Colaborador guardado.";
      } catch (err) {
        if (stMsg) stMsg.textContent = `Error al guardar: ${err.code || err.message}`;
      }
    });
    container.querySelectorAll("button[data-edit-staff]").forEach((btn) => btn.addEventListener("click", () => {
      const s = appState.staffList.find((x) => x.id === btn.dataset.editStaff);
      if (!s) return;
      container.querySelector("#st-id").value = s.id;
      container.querySelector("#st-num").value = s.numEmpleado || "";
      container.querySelector("#st-nombre").value = s.nombre || "";
      container.querySelector("#st-puesto").value = s.puesto || "";
      container.querySelector("#st-etiqueta").value = s.etiqueta || "Auxiliar";
      container.querySelector("#st-off").value = s.defaultOffDay || "";
    }));
    container.querySelectorAll("button[data-del-staff]").forEach((btn) => btn.addEventListener("click", async () => {
      if (!confirm("¿Eliminar este colaborador?")) return;
      try {
        await deleteStaffMember(btn.dataset.delStaff);
      } catch (err) {
        if (stMsg) stMsg.textContent = `Error al eliminar: ${err.code || err.message}`;
      }
    }));
  }

  const tipoEl = container.querySelector("#inc-tipo");
  const staffEl = container.querySelector("#inc-staff");
  const inicioEl = container.querySelector("#inc-inicio");
  const finEl = container.querySelector("#inc-fin");
  const lblFin = container.querySelector("#lbl-inc-fin");
  const lblHora = container.querySelector("#lbl-inc-hora");
  const counterEl = container.querySelector("#inc-counter");
  const incMsg = container.querySelector("#inc-msg");

  const syncIncUI = () => {
    const t = tipoEl.value;
    const oneDay = t === "horario" || t === "descanso";
    lblFin.classList.toggle("hidden", oneDay);
    finEl.required = !oneDay;
    if (oneDay) finEl.value = inicioEl.value;
    lblHora.classList.toggle("hidden", t !== "horario");
    if (t === "vacaciones") {
      const info = calcVacationDaysExcludingOff(inicioEl.value, finEl.value, staffEl.value);
      counterEl.textContent = info.diasHabiles + info.diasOff > 0 ? `Hábiles: ${info.diasHabiles} · OFF cruzados: ${info.diasOff} · Total con descanso sumado: ${info.totalDias}` : "";
    } else if (t === "incapacidad") {
      const d = calcDaysBetween(inicioEl.value, finEl.value);
      counterEl.textContent = d > 0 ? `Días de incapacidad: ${d}` : "";
    } else counterEl.textContent = "";
  };
  [tipoEl, staffEl, inicioEl, finEl].forEach((el) => el.addEventListener("change", syncIncUI));
  syncIncUI();

  container.querySelector("#inc-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = container.querySelector("#inc-edit-id").value;
    const t = tipoEl.value;
    const fInicio = inicioEl.value;
    const fFin = t === "horario" || t === "descanso" ? fInicio : finEl.value;
    const det = container.querySelector("#inc-detalle").value.trim();
    try {
      if (editId) await updateIncidencia(editId, { staffId: staffEl.value, tipo: t, fechaInicio: fInicio, fechaFin: fFin, detalle: det });
      else await crearSolicitudIncidencia({ staffId: staffEl.value, areaId: appState.areaId, tipo: t, fechaInicio: fInicio, fechaFin: fFin, detalle: det, creadoPorUid: appState.session?.uid || "" });
      e.target.reset();
      container.querySelector("#inc-edit-id").value = "";
      syncIncUI();
      if (incMsg) incMsg.textContent = "Solicitud guardada.";
    } catch (err) {
      if (incMsg) incMsg.textContent = `Error al guardar incidencia: ${err.code || err.message}`;
    }
  });
  container.querySelectorAll("button[data-edit-inc]").forEach((btn) => btn.addEventListener("click", () => {
    const inc = appState.incidencias.find((x) => x.id === btn.dataset.editInc);
    if (!inc) return;
    container.querySelector("#inc-edit-id").value = inc.id;
    staffEl.value = inc.staffId; tipoEl.value = inc.tipo; inicioEl.value = inc.fechaInicio; finEl.value = inc.fechaFin;
    container.querySelector("#inc-detalle").value = inc.detalle || "";
    syncIncUI();
  }));
  container.querySelectorAll("button[data-act]").forEach((btn) => btn.addEventListener("click", async () => {
    const nuevoEstado = btn.dataset.act === "no" ? "denegada" : btn.dataset.tipo === "incapacidad" ? "validada" : "autorizada";
    try {
      await resolverIncidencia({ incidenciaId: btn.dataset.id, tipo: btn.dataset.tipo, nuevoEstado, session: appState.session });
    } catch (err) {
      if (incMsg) incMsg.textContent = `Error al resolver incidencia: ${err.code || err.message}`;
    }
  }));
}

function renderReglas(container) {
  const catalog = appState.templates46h.length ? appState.templates46h : buildDefaultTemplates46h();
  const slots = extractStartSlots(catalog);
  const filterText = String(appState.tplFilter || "").trim().toLowerCase();
  const filtered = filterText ? catalog.filter((t) => `${t.id} ${t.descripcion || ""}`.toLowerCase().includes(filterText)) : catalog;
  const isOpen = appState.showTemplatesTable !== false;
  const unlockedIdx = appState.editingTplIdx;
  const yellowMax = Number(appState.yellowMaxConfig?.maxPerDay ?? 0);

  const rulesByDay = normalizeDistributionRules(appState.distributionRules);
  appState.distributionRules = rulesByDay;

  const activeStaffCount = appState.staffList.filter((e) => e.activo !== false).length;
  const totalsByDay = Object.fromEntries(
    BASE_DIAS.map((day) => [
      day,
      Object.values(rulesByDay[day] || {}).reduce((acc, cfg) => acc + (Number(cfg?.cantidad) >= 1 ? Number(cfg.cantidad) : 0), 0)
    ])
  );

  container.innerHTML = `
    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div>
          <h2 style="margin:0;">Plantilla de IDs</h2>
          <p class="muted" style="margin:4px 0 0;">IDs: <strong>${catalog.length}</strong> · Semáforo (&lt; 9h amarillo, &gt; 9h rojo) solo en Diurna y Diurna-Mixta / Mixta-Diurna.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <input id="tpl-search" placeholder="Buscar ID..." value="${appState.tplFilter || ""}" style="width:190px;" />
          <button id="btn-toggle-tpl" type="button">${isOpen ? "Ocultar plantilla" : "Ver plantilla"}</button>
        </div>
      </div>
      <div style="margin-top:10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
        <input id="tpl-csv-file" type="file" accept=".csv,text/csv" />
        <span id="tpl-msg" class="muted"></span>
      </div>
      ${isOpen ? `
        <div class="tpl-scroll-box" style="margin-top:12px;">
          <table class="data-table">
            <thead><tr><th>ID</th><th>Descripción</th>${BASE_DIAS.map((d) => `<th>${d.slice(0, 3)}</th>`).join("")}<th>Color</th><th>Acción</th></tr></thead>
            <tbody>${filtered.map((tpl) => {
              const realIdx = catalog.indexOf(tpl);
              const isEditing = unlockedIdx === realIdx;
              const dis = isEditing ? "" : "disabled";
              const docId = tpl.docId || tpl.id;
              return `
                <tr class="${getTemplateSemaphoreClass(tpl)}">
                  <td><input data-tpl-idx="${realIdx}" data-tf="id" value="${tpl.id}" ${dis} style="width:130px;" /></td>
                  <td><input data-tpl-idx="${realIdx}" data-tf="descripcion" value="${tpl.descripcion || ""}" ${dis} style="width:140px;" /></td>
                  ${BASE_DIAS.map((d) => `<td><input data-tpl-idx="${realIdx}" data-td="${d}" value="${tpl.dias?.[d] || "OFF"}" ${dis} style="width:86px;" /></td>`).join("")}
                  <td>
                    <select data-tpl-idx="${realIdx}" data-tf="colorOverride" ${dis}>
                      <option value="" ${!tpl.colorOverride ? "selected" : ""}>Auto</option>
                      <option value="yellow" ${tpl.colorOverride === "yellow" ? "selected" : ""}>Amarillo</option>
                      <option value="red" ${tpl.colorOverride === "red" ? "selected" : ""}>Rojo</option>
                      <option value="green" ${tpl.colorOverride === "green" ? "selected" : ""}>Sin color</option>
                    </select>
                  </td>
                  <td style="white-space:nowrap;">
                    ${isEditing ? `<button type="button" class="btn-primary" data-save-tpl="${realIdx}">Guardar</button><button type="button" data-cancel-tpl>Cancelar</button>` : `<button type="button" data-edit-tpl="${realIdx}">Editar</button>`}
                    ${tpl.docId ? `<button type="button" data-del-tpl="${docId}">Borrar</button>` : ""}
                  </td>
                </tr>`;
            }).join("")}</tbody>
          </table>
        </div>` : `<p class="muted" style="margin-top:10px;">Plantilla oculta.</p>`}
    </section>

    <section class="card">
      <h2>Límite diario de horarios &lt;9h (amarillo)</h2>
      <p class="muted">Máximo diario aplicable a cada día de la semana (margen fijo de +1 por coincidencias cercanas). Al generar se reportan los días usados.</p>
      <div class="grid-2" style="max-width:420px;">
        <label>Máximo por día: <input id="yellow-max-input" type="number" min="0" step="1" value="${yellowMax}" /></label>
      </div>
    </section>

    <section class="card">
      <h2>Distribución semanal por horario</h2>
      <p class="muted">
        Personal activo: <strong>${activeStaffCount}</strong> ·
        Jerarquía fija: <strong>Administrativo &gt; Auxiliar &gt; Apoyo &gt; Capacitación</strong>.
      </p>
      <div class="table-wrap">
        <table id="dist-table" class="data-table">
          <thead>
            <tr>
              <th>Horario</th>
              ${BASE_DIAS.map((d) => `<th>${d.slice(0, 3)}</th>`).join("")}
            </tr>
          </thead>
          <tbody>
            ${slots.map((slot) => `
              <tr>
                <td><strong>${slot}</strong></td>
                ${BASE_DIAS.map((day) => {
                  const cfg = rulesByDay[day]?.[slot] || { cantidad: 0, etiquetas: [] };
                  const activeTags = Array.isArray(cfg.etiquetas) ? cfg.etiquetas : [];
                  const tagBtns = ETIQUETA_ORDER.map((tag) => {
                    const on = activeTags.includes(tag);
                    const short = tag.slice(0, 3).toUpperCase();
                    return `<button type="button" title="${tag}" data-dist-day="${day}" data-dist-slot="${slot}" data-tag="${tag}" class="${on ? "btn-primary" : ""}" style="padding:2px 5px;font-size:0.68rem;">${short}</button>`;
                  }).join("");
                  return `
                    <td style="min-width:118px;vertical-align:top;">
                      <input type="number" min="0" step="1" inputmode="numeric" data-dist-qty-day="${day}" data-dist-qty-slot="${slot}" value="${cfg.cantidad || 0}" style="width:62px;margin-bottom:4px;padding:4px 6px;" />
                      <div style="display:flex;flex-wrap:wrap;gap:2px;">${tagBtns}</div>
                    </td>`;
                }).join("")}
              </tr>
            `).join("")}
          </tbody>
          <tfoot>
            <tr>
              <td><strong>Cupos / día</strong></td>
              ${BASE_DIAS.map((day) => {
                const t = totalsByDay[day] || 0;
                const over = t > activeStaffCount;
                return `<td data-foot-day="${day}" style="text-align:center;${over ? "background:#fde8e8;color:#c62828;font-weight:700;" : "font-weight:700;"}">${t} / ${activeStaffCount}</td>`;
              }).join("")}
            </tr>
          </tfoot>
        </table>
      </div>
      <div style="margin-top:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <button id="btn-save-dist" class="btn-primary" type="button">Guardar reglas en Firebase</button>
        <button id="btn-clear-dist" type="button">Limpiar distribución</button>
        <span id="dist-msg" class="muted"></span>
      </div>
    </section>`;

  const syncDistInputsToState = () => {
    const next = Object.fromEntries(BASE_DIAS.map((d) => [d, {}]));
    container.querySelectorAll("input[data-dist-qty-day]").forEach((inp) => {
      const day = inp.dataset.distQtyDay;
      const slot = inp.dataset.distQtySlot;
      const qty = Math.max(0, Number(inp.value) || 0);
      const prevTags = appState.distributionRules?.[day]?.[slot]?.etiquetas || [];
      next[day][slot] = { cantidad: qty, etiquetas: [...prevTags] };
    });
    appState.distributionRules = next;
    const maxVal = Math.max(0, Number(container.querySelector("#yellow-max-input")?.value) || 0);
    appState.yellowMaxConfig = { maxPerDay: maxVal, tolerance: 1 };
  };

  const refreshFooterDay = (day) => {
    const daySum = Object.values(appState.distributionRules[day] || {})
      .reduce((a, c) => a + (Number(c?.cantidad) || 0), 0);
    const footCell = container.querySelector(`tfoot td[data-foot-day="${day}"]`);
    if (footCell) {
      const over = daySum > activeStaffCount;
      footCell.textContent = `${daySum} / ${activeStaffCount}`;
      footCell.style.background = over ? "#fde8e8" : "";
      footCell.style.color = over ? "#c62828" : "";
    }
  };

  const distMsg = container.querySelector("#dist-msg");
  const tplMsg = container.querySelector("#tpl-msg");

  const distTable = container.querySelector("#dist-table");
  distTable?.addEventListener("change", (e) => {
    const inp = e.target.closest("input[data-dist-qty-day]");
    if (!inp) return;
    syncDistInputsToState();
    refreshFooterDay(inp.dataset.distQtyDay);
  });

  distTable?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-dist-day]");
    if (!btn) return;
    syncDistInputsToState();
    const day = btn.dataset.distDay;
    const slot = btn.dataset.distSlot;
    const tag = btn.dataset.tag;
    const prev = appState.distributionRules[day]?.[slot] || { cantidad: 0, etiquetas: [] };
    const tags = new Set(prev.etiquetas || []);
    if (tags.has(tag)) tags.delete(tag); else tags.add(tag);
    appState.distributionRules[day][slot] = { ...prev, etiquetas: Array.from(tags) };
    btn.classList.toggle("btn-primary", tags.has(tag));
    persistPrefsSafe({
      distributionRules: appState.distributionRules,
      yellowMaxConfig: appState.yellowMaxConfig,
      distributionRulesVersion: Date.now()
    }, distMsg);
  });

  container.querySelector("#btn-save-dist").addEventListener("click", async () => {
    syncDistInputsToState();
    const ok = await persistPrefsSafe({
      distributionRules: appState.distributionRules,
      yellowMaxConfig: appState.yellowMaxConfig,
      distributionRulesVersion: Date.now()
    }, distMsg);
    if (ok && distMsg) distMsg.textContent = "Reglas guardadas en Firebase.";
  });

  container.querySelector("#btn-clear-dist").addEventListener("click", () => {
    if (!confirm("¿Limpiar todos los cupos y etiquetas de la distribución semanal?")) return;
    const emptyRules = Object.fromEntries(
      BASE_DIAS.map((d) => [d, Object.fromEntries(slots.map((s) => [s, { cantidad: 0, etiquetas: [] }]))])
    );
    distClearLockUntil = Date.now() + 3000;
    appState.distributionRules = emptyRules;
    appState.yellowMaxConfig = { maxPerDay: 0, tolerance: 1 };
    renderReglas(container);
    const msgEl = container.querySelector("#dist-msg");
    if (msgEl) msgEl.textContent = "Distribución limpiada.";
    persistPrefsSafe({
      distributionRules: emptyRules,
      yellowMaxConfig: appState.yellowMaxConfig,
      distributionRulesVersion: Date.now()
    }, msgEl);
  });

  container.querySelector("#tpl-search").addEventListener("input", (e) => { appState.tplFilter = e.target.value; renderReglas(container); });
  container.querySelector("#btn-toggle-tpl").addEventListener("click", () => { appState.showTemplatesTable = !isOpen; renderReglas(container); });
  container.querySelector("#tpl-csv-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const list = parseTemplatesCSV(await file.text());
      for (const tpl of list) await saveTemplate(appState.areaId, tpl);
      if (tplMsg) tplMsg.textContent = `Se cargaron ${list.length} IDs.`;
    } catch (err) {
      if (tplMsg) tplMsg.textContent = `Error cargando CSV: ${err.code || err.message}`;
    }
  });
  container.querySelectorAll("button[data-edit-tpl]").forEach((btn) => btn.addEventListener("click", () => { appState.editingTplIdx = Number(btn.dataset.editTpl); renderReglas(container); }));
  container.querySelector("button[data-cancel-tpl]")?.addEventListener("click", () => { appState.editingTplIdx = null; renderReglas(container); });
  container.querySelectorAll("button[data-save-tpl]").forEach((btn) => btn.addEventListener("click", async () => {
    const idx = Number(btn.dataset.saveTpl);
    const base = catalog[idx];
    const dias = { ...(base.dias || {}) };
    container.querySelectorAll(`input[data-tpl-idx="${idx}"][data-td]`).forEach((inp) => { dias[inp.dataset.td] = inp.value.trim() || "OFF"; });
    try {
      await saveTemplate(appState.areaId, {
        docId: base.docId || undefined,
        id: container.querySelector(`input[data-tpl-idx="${idx}"][data-tf="id"]`).value.trim(),
        descripcion: container.querySelector(`input[data-tpl-idx="${idx}"][data-tf="descripcion"]`).value.trim(),
        colorOverride: container.querySelector(`select[data-tpl-idx="${idx}"][data-tf="colorOverride"]`).value,
        dias
      });
      appState.editingTplIdx = null;
      renderReglas(container);
    } catch (err) {
      if (tplMsg) tplMsg.textContent = `Error al guardar ID: ${err.code || err.message}`;
    }
  }));
  container.querySelectorAll("button[data-del-tpl]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!confirm("¿Eliminar este ID?")) return;
    try {
      await deleteTemplate(btn.dataset.delTpl);
    } catch (err) {
      if (tplMsg) tplMsg.textContent = `Error al borrar ID: ${err.code || err.message}`;
    }
  }));
}

function renderHorarios(container) {
  const isPelicano = appState.session?.role === "pelicano";
  const days = appState.ultimoResultado.weekDays?.length ? appState.ultimoResultado.weekDays : appState.weekDays;
  const catalog = appState.templates46h.length ? appState.templates46h : buildDefaultTemplates46h();
  const grupos = groupByEtiqueta(appState.ultimoResultado.asignaciones);
  const staffMap = Object.fromEntries(appState.staffList.map((s) => [s.id, s.nombre]));
  const warnings = appState.ultimoResultado.warnings || [];
  const capByDay = appState.ultimoResultado.capacityByDay || {};
  const cobByDay = appState.ultimoResultado.coberturaPorDia || {};

  const capacitySummaryTable = appState.ultimoResultado.asignaciones?.length ? `
    <div class="table-wrap" style="margin-bottom:12px;">
      <table class="data-table">
        <thead><tr><th>Capacidad diaria</th>${days.map((d) => `<th>${d.label}</th>`).join("")}</tr></thead>
        <tbody>
          <tr>
            <td><strong>Disp. (Activos - OFF/Inc)</strong></td>
            ${days.map((d) => {
              const c = capByDay[d.key];
              return `<td class="shift-cell">${c ? `${c.available} <small class="muted">(${c.active}-${c.off})</small>` : "-"}</td>`;
            }).join("")}
          </tr>
          <tr>
            <td><strong>Cubiertos</strong></td>
            ${days.map((d) => `<td class="shift-cell"><strong>${cobByDay[d.key] ?? 0}</strong></td>`).join("")}
          </tr>
        </tbody>
      </table>
    </div>` : "";

  const bloques = Array.from(grupos.entries()).map(([etiqueta, items]) => `
    <h3>${etiqueta} (${items.length})</h3>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>N° Emp.</th><th>Colaborador / ID</th>${days.map((d) => `<th>${d.label}</th>`).join("")}</tr></thead>
      <tbody>${items.map((emp) => `
        <tr>
          <td><strong>${emp.numEmpleado || "-"}</strong></td>
          <td>
            <strong>${emp.nombre}</strong><br>
            ${isPelicano
              ? `<small class="muted">ID: ${emp.idHorario}</small>`
              : `<select data-override-staff="${emp.staffId}" style="margin-top:4px;max-width:190px;font-size:0.78rem;">
                  ${catalog.map((tpl) => `<option value="${tpl.id}" ${tpl.id === emp.idHorario ? "selected" : ""}>${tpl.id}</option>`).join("")}
                </select>`}
          </td>
          ${days.map((d) => `<td class="shift-cell flag-${emp.dias?.[d.key]?.flag || "off"}">${emp.dias?.[d.key]?.text || "OFF"}</td>`).join("")}
        </tr>`).join("")}
      </tbody>
    </table></div>`).join("");

  const draftEntries = Object.entries(appState.draftAssignments || {});
  const draftTable = draftEntries.length ? `
    <div class="table-wrap" style="margin-top:12px;">
      <table class="data-table">
        <thead><tr><th>Colaborador</th>${BASE_DIAS.map((d) => `<th>${d.slice(0, 3)}</th>`).join("")}<th>ID similar</th><th>Acción</th></tr></thead>
        <tbody>${draftEntries.map(([staffId, mDays]) => {
          const match = findBestTemplateForManualDraft(mDays, catalog);
          return `<tr>
            <td><strong>${staffMap[staffId] || staffId}</strong></td>
            ${BASE_DIAS.map((d) => `<td>${mDays[d] || "-"}</td>`).join("")}
            <td><strong>${match?.id || "SIN_ID"}</strong></td>
            <td style="white-space:nowrap;">
              <button type="button" data-edit-draft="${staffId}">Editar</button>
              <button type="button" data-rm-draft="${staffId}">Eliminar</button>
            </td>
          </tr>`;
        }).join("")}</tbody>
      </table>
    </div>` : "";

  const activeDraft = appState.editingDraftStaffId ? appState.draftAssignments[appState.editingDraftStaffId] || {} : {};

  container.innerHTML = `
    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <h2>Propuesta de horarios</h2>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          ${isPelicano ? `<span class="muted">Modo lectura</span>` : `
            <label style="flex-direction:row;align-items:center;gap:6px;">1er día: <input id="week-start" type="date" value="${appState.weekStartIso}" /></label>
            <button id="btn-generar" class="btn-primary" type="button">Generar horario</button>
            <button id="btn-guardar-sched" type="button">Guardar en Firebase</button>`}
          <button id="btn-ver-cobertura" type="button">Cobertura y avisos (${warnings.length})</button>
        </div>
      </div>
      <div id="sched-msg" class="muted" style="margin-top:6px;"></div>
      ${capacitySummaryTable}
      ${bloques || `<p class="muted">Pulsa "Generar horario".</p>`}
    </section>
    ${isPelicano ? "" : `
      <section class="card">
        <h3>Borrador manual (edición por formulario + ID similar)</h3>
        <div class="grid-2" style="margin-bottom:10px;">
          <label>Colaborador:
            <select id="draft-staff">
              ${appState.staffList.map((s) => `<option value="${s.id}" ${s.id === appState.editingDraftStaffId ? "selected" : ""}>${s.numEmpleado ? s.numEmpleado + " - " : ""}${s.nombre}</option>`).join("")}
            </select>
          </label>
        </div>
        <div class="table-wrap"><table class="data-table"><thead><tr>${BASE_DIAS.map((d) => `<th>${d.slice(0, 3)}</th>`).join("")}</tr></thead><tbody><tr>${BASE_DIAS.map((d) => `<td><input id="draft-day-${d}" value="${activeDraft[d] || ""}" placeholder="06:00-15:00 o OFF" style="width:105px;" /></td>`).join("")}</tr></tbody></table></div>
        <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
          <button id="btn-save-draft" class="btn-primary" type="button">Guardar borrador</button>
          <button id="btn-cancel-draft" type="button">Limpiar formulario</button>
          <button id="btn-clear-draft" type="button">Borrar todos en Firebase</button>
        </div>
        <p id="draft-msg" class="muted"></p>
        ${draftTable}
      </section>`}
    <section class="card">
      <h3>Historial (${appState.historialHorarios.length})</h3>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Semana</th><th>Rango</th><th>Acciones</th></tr></thead><tbody>${appState.historialHorarios.map((h) => `
        <tr><td>${h.semanaId}</td><td>${h.meta?.rangoFechas || "-"}</td><td><button type="button" data-load-sched="${h.id}">Cargar</button>${isPelicano ? "" : `<button type="button" data-del-sched="${h.id}">Eliminar</button>`}</td></tr>`).join("")}</tbody></table></div>
    </section>
    <div id="coverage-modal" class="modal-backdrop hidden" role="dialog" aria-modal="true">
      <div class="modal-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <h3 style="margin:0;">Detalle de cobertura y avisos</h3>
          <button id="btn-cerrar-cobertura" type="button">Cerrar</button>
        </div>
        ${warnings.length
          ? `<ul class="modal-list">${warnings.map((w) => `<li>${w}</li>`).join("")}</ul>`
          : `<p class="muted" style="margin-top:10px;">Sin avisos ni faltantes en esta propuesta.</p>`}
      </div>
    </div>`;

  const modal = container.querySelector("#coverage-modal");
  const schedMsg = container.querySelector("#sched-msg");
  const draftMsg = container.querySelector("#draft-msg");
  container.querySelector("#btn-ver-cobertura")?.addEventListener("click", () => modal?.classList.remove("hidden"));
  container.querySelector("#btn-cerrar-cobertura")?.addEventListener("click", () => modal?.classList.add("hidden"));
  modal?.addEventListener("click", (e) => { if (e.target === modal) modal.classList.add("hidden"); });

  container.querySelectorAll("select[data-override-staff]").forEach((sel) => {
    sel.addEventListener("change", () => {
      const staffId = sel.dataset.overrideStaff;
      const newTplId = sel.value;
      const tpl = catalog.find((t) => t.id === newTplId);
      if (!tpl) return;
      const item = (appState.ultimoResultado.asignaciones || []).find((a) => a.staffId === staffId);
      if (!item) return;

      item.idHorario = tpl.id;
      item.dias = buildDaysFromTemplateForStaff(tpl, staffId, days);
      appState.ultimoResultado.coberturaPorDia = recalculateCoverageFromAssignments(appState.ultimoResultado.asignaciones, days);

      const empMeta = appState.staffList.find((s) => s.id === staffId);
      const offDay = empMeta?.defaultOffDay || "";
      const offOk = !offDay || normalizeShiftText(tpl.dias?.[offDay] || "OFF") === "OFF";
      appState.ultimoResultado.warnings = [
        ...(appState.ultimoResultado.warnings || []),
        `Ajuste manual ID: ${item.nombre} -> ${tpl.id}${offOk ? "" : ` (atención: no tiene OFF en ${offDay})`}.`
      ];
      if (schedMsg) schedMsg.textContent = `ID actualizado para ${item.nombre}: ${tpl.id}.`;
      renderHorarios(container);
    });
  });

  container.querySelector("#week-start")?.addEventListener("change", (e) => {
    appState.weekStartIso = e.target.value;
    appState.weekDays = buildWeekDays(e.target.value);
    appState.meta.rangoFechas = `${appState.weekDays[0].iso} al ${appState.weekDays[6].iso}`;
    renderHorarios(container);
  });

  container.querySelector("#btn-generar")?.addEventListener("click", () => {
    if (!appState.staffList?.length) {
      if (schedMsg) schedMsg.textContent = "No hay personal cargado para este departamento (revisa areaId en Firestore).";
      return;
    }
    try {
      appState.generationSeed += 1;
      appState.ultimoResultado = generateScheduleProposal({
        staffList: appState.staffList,
        incidencias: appState.incidencias,
        templates46h: appState.templates46h,
        salesWeek: appState.salesWeek,
        weekDays: appState.weekDays,
        draftAssignments: appState.draftAssignments,
        distributionRules: appState.distributionRules,
        yellowMaxConfig: appState.yellowMaxConfig,
        seed: appState.generationSeed
      });
      renderHorarios(container);
    } catch (err) {
      if (schedMsg) schedMsg.textContent = `Error al generar horario: ${err?.message || err}`;
    }
  });

  container.querySelector("#btn-save-draft")?.addEventListener("click", async () => {
    const staffId = container.querySelector("#draft-staff").value;
    const manualDays = {};
    for (const d of BASE_DIAS) {
      const v = container.querySelector(`#draft-day-${d}`).value.trim();
      if (v) manualDays[d] = v;
    }
    if (!Object.keys(manualDays).length) return;
    appState.draftAssignments[staffId] = manualDays;
    appState.editingDraftStaffId = "";
    const ok = await persistPrefsSafe({ draftAssignments: appState.draftAssignments }, draftMsg);
    if (ok) renderHorarios(container);
  });

  container.querySelector("#btn-cancel-draft")?.addEventListener("click", () => {
    appState.editingDraftStaffId = "";
    renderHorarios(container);
  });

  container.querySelectorAll("button[data-edit-draft]").forEach((btn) => {
    btn.addEventListener("click", () => {
      appState.editingDraftStaffId = btn.dataset.editDraft;
      renderHorarios(container);
    });
  });

  container.querySelectorAll("button[data-rm-draft]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!confirm("¿Eliminar este borrador de Firebase?")) return;
      delete appState.draftAssignments[btn.dataset.rmDraft];
      if (appState.editingDraftStaffId === btn.dataset.rmDraft) appState.editingDraftStaffId = "";
      const ok = await persistPrefsSafe({ draftAssignments: appState.draftAssignments }, draftMsg);
      if (ok) renderHorarios(container);
    });
  });

  container.querySelector("#btn-clear-draft")?.addEventListener("click", async () => {
    if (!confirm("¿Borrar todos los borradores guardados en Firebase?")) return;
    appState.draftAssignments = {};
    appState.editingDraftStaffId = "";
    const ok = await persistPrefsSafe({ draftAssignments: {} }, draftMsg);
    if (ok) renderHorarios(container);
  });

  container.querySelector("#btn-guardar-sched")?.addEventListener("click", async () => {
    try {
      await saveGeneratedSchedule({ semanaId: appState.meta.numSemana || appState.weekStartIso, areaId: appState.areaId, meta: appState.meta, ...appState.ultimoResultado });
      if (schedMsg) schedMsg.textContent = "Guardado en Firebase.";
    } catch (err) {
      if (schedMsg) schedMsg.textContent = `Error al guardar horario: ${err.code || err.message}`;
    }
  });

  container.querySelectorAll("button[data-load-sched]").forEach((btn) => btn.addEventListener("click", () => {
    const h = appState.historialHorarios.find((x) => x.id === btn.dataset.loadSched);
    if (!h) return;
    appState.ultimoResultado = { asignaciones: h.asignaciones || [], coberturaPorDia: h.coberturaPorDia || {}, capacityByDay: h.capacityByDay || {}, warnings: [], weekDays: h.weekDays || appState.weekDays };
    renderHorarios(container);
  }));

  container.querySelectorAll("button[data-del-sched]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!confirm("¿Eliminar este horario?")) return;
    try {
      await deleteSavedSchedule(btn.dataset.delSched);
    } catch (err) {
      if (schedMsg) schedMsg.textContent = `Error al eliminar horario: ${err.code || err.message}`;
    }
  }));
}

function renderExportar(container) {
  const deptoFijo = appState.meta.departamento || appState.session?.areaNombre || "La Comer en tu Casa";
  appState.meta.departamento = deptoFijo;
  const m = appState.meta;
  const days = appState.ultimoResultado.weekDays?.length ? appState.ultimoResultado.weekDays : appState.weekDays;

  container.innerHTML = `
    <section class="card">
      <h2>Exportar e imprimir horario</h2>
      <div class="grid-2">
        <label>Razón Social: <input id="m-razon" value="${m.razonSocial}" /></label>
        <label>División: <input id="m-division" value="${m.division}" /></label>
        <label>Sucursal: <input id="m-sucursal" value="${m.sucursal}" /></label>
        <label>Departamento: <input id="m-depto" value="${deptoFijo}" disabled /></label>
        <label>N° Depto: <input id="m-num-depto" value="${m.numDepto}" /></label>
        <label>Semana: <input id="m-semana" value="${m.numSemana}" /></label>
        <label>Rango: <input id="m-rango" value="${m.rangoFechas}" disabled /></label>
      </div>
      <div style="margin-top:14px;display:flex;gap:10px;">
        <button id="btn-exp-pdf" class="btn-primary" type="button">Exportar PDF</button>
        <button id="btn-print" type="button">Imprimir</button>
      </div>
    </section>
    <section class="card">
      <h3>Previsualización (4 firmas)</h3>
      <iframe id="preview-frame" style="width:100%;height:420px;border:1px solid var(--border);border-radius:8px;background:#fff;"></iframe>
    </section>`;

  const frame = container.querySelector("#preview-frame");
  const updatePreview = () => {
    appState.meta = {
      ...appState.meta,
      razonSocial: container.querySelector("#m-razon").value.trim(),
      division: container.querySelector("#m-division").value.trim(),
      sucursal: container.querySelector("#m-sucursal").value.trim(),
      departamento: deptoFijo,
      numDepto: container.querySelector("#m-num-depto").value.trim(),
      numSemana: container.querySelector("#m-semana").value.trim()
    };
    frame.srcdoc = buildScheduleDocumentHTML({ meta: appState.meta, asignaciones: appState.ultimoResultado.asignaciones, weekDays: days, autoPrint: false });
  };
  container.querySelectorAll("input:not([disabled])").forEach((inp) => inp.addEventListener("input", updatePreview));
  updatePreview();
  container.querySelector("#btn-exp-pdf").addEventListener("click", () => { updatePreview(); openSchedulePrintOrPDF({ meta: appState.meta, asignaciones: appState.ultimoResultado.asignaciones, weekDays: days }); });
  container.querySelector("#btn-print").addEventListener("click", () => { updatePreview(); openSchedulePrintOrPDF({ meta: appState.meta, asignaciones: appState.ultimoResultado.asignaciones, weekDays: days }); });
}
