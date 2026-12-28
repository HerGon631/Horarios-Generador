// js/ui.js
import { parseCSVText, buildTargetWeekSales } from "./csv-mapper.js";
import { crearSolicitudIncidencia, resolverIncidencia } from "./incidencias.js";
import {
  generateScheduleVariants,
  findBestTemplateForManualDraft,
  computeWorkloadScores,
  buildWeekDays
} from "./engine.js";
import { buildDefaultTemplates46h, parseTemplatesCSV, getTotalHours } from "./templates-46h.js";
import { buildScheduleDocumentHTML, openSchedulePrintOrPDF, groupByEtiqueta } from "./export.js";
import {
  saveStaffMember,
  deleteStaffMember,
  saveRule,
  deleteRule,
  saveTemplate,
  deleteTemplate,
  updateIncidencia,
  saveGeneratedSchedule,
  deleteSavedSchedule
} from "./firestore-sync.js";

const BASE_DIAS = ["MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO", "LUNES", "MARTES"];
const PICO_LAPSOS = ["06-09", "09-12", "12-15", "15-18", "18-21", "21-23"];

function defaultSalesWeek() {
  return BASE_DIAS.map((dia) => ({
    dia,
    importe: 0,
    unidades: 0,
    pedidos: 0,
    ticketPromedio: 0,
    pesoVenta: 0,
    horasPico: "",
    operacionInicio: "06:00",
    operacionFin: "22:30",
    servicioInicio: "07:00",
    servicioFin: "22:00",
    tiendaInicio: "07:00",
    tiendaFin: "23:00"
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

  let totalDias = 0;
  let diasOff = 0;
  while (cur <= end) {
    totalDias++;
    if (offDayKey && dayKeys[cur.getDay()] === offDayKey) diasOff++;
    cur.setDate(cur.getDate() + 1);
  }
  return { totalDias, diasHabiles: totalDias - diasOff, diasOff };
}

function getTemplateSemaphoreClass(tpl) {
  if (tpl.colorOverride === "yellow") return "tpl-yellow";
  if (tpl.colorOverride === "red") return "tpl-red";
  if (tpl.colorOverride === "green") return "flag-ok";

  const activeHours = BASE_DIAS
    .map((d) => getTotalHours(tpl.dias?.[d] || "OFF"))
    .filter((h) => h > 0);
  if (!activeHours.length) return "flag-off";
  const avg = activeHours.reduce((a, b) => a + b, 0) / activeHours.length;
  if (avg < 9) return "tpl-yellow";
  if (avg > 9) return "tpl-red";
  return "flag-ok";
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
  variants: [],
  activeVariantIndex: 0,
  ultimoResultado: { asignaciones: [], coberturaPorDia: {}, warnings: [], weekDays: buildWeekDays("2026-12-30") },
  meta: {
    razonSocial: "",
    division: "",
    sucursal: "",
    departamento: "La Comer en tu Casa",
    numDepto: "",
    numSemana: "53",
    rangoFechas: "2026-12-30 al 2027-01-05"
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
  const views = {
    ventas: renderVentas,
    personal: renderPersonal,
    reglas: renderReglas,
    horarios: renderHorarios,
    exportar: renderExportar
  };
  (views[appState.activeView] || renderVentas)(container);
}

/* ==================== 1. VENTAS ==================== */
function renderVentas(container) {
  const workloadByDay = computeWorkloadScores(appState.salesWeek);
  const total = appState.salesWeek.reduce((s, d) => s + Number(d.importe || 0), 0);

  const rangeInputs = (i, prefix, startVal, endVal) => `
    <div style="display:flex;align-items:center;gap:4px;white-space:nowrap;">
      <input data-i="${i}" data-f="${prefix}Inicio" type="time" value="${startVal || ""}" style="width:96px;" />
      <span>a</span>
      <input data-i="${i}" data-f="${prefix}Fin" type="time" value="${endVal || ""}" style="width:96px;" />
    </div>`;

  container.innerHTML = `
    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <h2>Ventas de la semana (CSV flexible)</h2>
        <button id="btn-limpiar-ventas" type="button">Limpiar datos</button>
      </div>
      <p class="muted">Mapea al menos <strong>Día</strong> e <strong>Importe</strong>, o captura los módulos diarios abajo.</p>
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
      <p class="muted">Total semanal estimado: <strong>$${total.toLocaleString("es-MX")}</strong> · Carga % contempla importe, unidades, pedidos y horas pico.</p>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Día</th><th>Importe ($)</th><th>Unidades</th><th>Pedidos</th><th>Ticket Prom.</th>
              <th>Carga %</th><th>Horas Pico</th><th>Operación</th><th>Servicio</th><th>Tienda</th>
            </tr>
          </thead>
          <tbody>
            ${appState.salesWeek
              .map((d, i) => {
                const selectedLapsos = String(d.horasPico || "")
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean);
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
              })
              .join("")}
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
      const cur = String(appState.salesWeek[i].horasPico || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const next = cur.includes(lap) ? cur.filter((x) => x !== lap) : [...cur, lap];
      appState.salesWeek[i].horasPico = next.join(", ");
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
      el.innerHTML =
        (opt ? `<option value="">-- No usar --</option>` : "") +
        parsed.headers.map((h) => `<option value="${h}">${h}</option>`).join("");
    };
    fill("#map-dia", false);
    fill("#map-importe", false);
    fill("#map-unidades", true);
    fill("#map-pedidos", true);
    fill("#map-tp", true);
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
    appState.salesWeek = res.dias.map((nd) => {
      const prev = appState.salesWeek.find((p) => p.dia === nd.dia) || {};
      return { ...prev, ...nd };
    });
    renderVentas(container);
  });

  container.querySelectorAll("input[data-f]").forEach((el) => {
    el.addEventListener("change", () => {
      const i = Number(el.dataset.i);
      const f = el.dataset.f;
      appState.salesWeek[i][f] = ["importe", "unidades", "pedidos", "ticketPromedio"].includes(f)
        ? Number(el.value) || 0
        : el.value;
    });
  });

  container.querySelector("#btn-recalc-pesos").addEventListener("click", () => {
    renderVentas(container);
  });
}

/* ==================== 2. PERSONAL + INCIDENCIAS ==================== */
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
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th>Colaborador</th><th>Tipo</th><th>Fechas</th><th>Detalle</th><th>Estado</th><th>Acción</th></tr></thead>
        <tbody>
          ${
            list.length
              ? list
                  .map(
                    (inc) => `
              <tr>
                <td>${staffMap[inc.staffId] || inc.staffId}</td>
                <td>${inc.tipo}</td>
                <td>${inc.fechaInicio}${inc.fechaFin && inc.fechaFin !== inc.fechaInicio ? ` → ${inc.fechaFin}` : ""}</td>
                <td>${inc.detalle || "-"}</td>
                <td>${inc.estado}</td>
                <td>
                  ${showActions && inc.estado === "pendiente" ? `<button data-edit-inc="${inc.id}">Editar</button>` : ""}
                  ${
                    showActions && canManageInc
                      ? `<button data-act="ok" data-id="${inc.id}" data-tipo="${inc.tipo}">${inc.tipo === "incapacidad" ? "Validar" : "Autorizar"}</button>
                         ${inc.tipo !== "incapacidad" ? `<button data-act="no" data-id="${inc.id}" data-tipo="${inc.tipo}">Denegar</button>` : ""}`
                      : ""
                  }
                </td>
              </tr>`
                  )
                  .join("")
              : `<tr><td colspan="6" class="muted">Sin registros</td></tr>`
          }
        </tbody>
      </table>
    </div>`;

  const staffSection = isPelicano
    ? ""
    : `
    <section class="card">
      <h2>Alta / Edición de colaborador</h2>
      <form id="staff-form" class="grid-2">
        <input id="st-id" type="hidden" />
        <label>N° Empleado: <input id="st-num" placeholder="Ej. 10452" required /></label>
        <label>Nombre completo: <input id="st-nombre" required /></label>
        <label>Puesto: <input id="st-puesto" placeholder="Ej. Armador General" /></label>
        <label>Etiqueta:
          <select id="st-etiqueta">
            <option>Administrativo</option><option>Auxiliar</option><option>Capacitación</option><option>Apoyo</option>
          </select>
        </label>
        <label>Descanso predeterminado (OFF, opcional):
          <select id="st-off">
            <option value="">-- Automático según carga --</option>
            ${BASE_DIAS.map((d) => `<option value="${d}">${d}</option>`).join("")}
          </select>
        </label>
        <button class="btn-primary" type="submit">Guardar colaborador</button>
      </form>
      <div id="st-msg" class="muted" style="margin-top:8px;"></div>

      <h3>Personal registrado (${appState.staffList.length})</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>N° Empleado</th><th>Nombre</th><th>Puesto</th><th>Etiqueta</th><th>Descanso OFF</th><th>Acciones</th></tr></thead>
          <tbody>
            ${appState.staffList
              .map(
                (s) => `
              <tr>
                <td><strong>${s.numEmpleado || "-"}</strong></td>
                <td>${s.nombre}</td>
                <td>${s.puesto || "-"}</td>
                <td>${s.etiqueta || "Auxiliar"}</td>
                <td>${s.defaultOffDay || "Automático"}</td>
                <td>
                  <button data-edit-staff="${s.id}">Editar</button>
                  <button data-del-staff="${s.id}">Eliminar</button>
                </td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </section>`;

  container.innerHTML = `
    ${staffSection}
    <section class="card">
      <h2>Solicitud de incidencias</h2>
      <form id="inc-form" class="grid-2">
        <input id="inc-edit-id" type="hidden" />
        <label>Colaborador:
          <select id="inc-staff">
            ${appState.staffList.map((s) => `<option value="${s.id}">${s.numEmpleado ? s.numEmpleado + " - " : ""}${s.nombre}</option>`).join("")}
          </select>
        </label>
        <label>Tipo:
          <select id="inc-tipo">
            <option value="vacaciones">Vacaciones</option>
            <option value="incapacidad">Incapacidad</option>
            <option value="horario">Solicitud de horario</option>
            <option value="descanso">Solicitud de descanso</option>
          </select>
        </label>
        <label id="lbl-inc-inicio">Fecha inicio: <input id="inc-inicio" type="date" required /></label>
        <label id="lbl-inc-fin">Fecha fin: <input id="inc-fin" type="date" required /></label>
        <label id="lbl-inc-hora" class="hidden">Hora solicitada: <input id="inc-hora" type="time" /></label>
        <label id="lbl-inc-detalle">Detalle / Folio: <input id="inc-detalle" placeholder="Folio de incapacidad o motivo" /></label>
        <button class="btn-primary" type="submit">Guardar solicitud</button>
      </form>
      <div id="inc-counter" class="muted" style="margin-top:8px;"></div>
      <div id="inc-msg" class="muted" style="margin-top:4px;"></div>
    </section>

    <section class="card">
      ${renderIncTable("Pendientes / Por validar", pendientes, true)}
      ${renderIncTable("Autorizadas", autorizadas)}
      ${renderIncTable("Validadas (Incapacidades)", validadas)}
      ${renderIncTable("Denegadas", denegadas)}
    </section>`;

  const staffForm = container.querySelector("#staff-form");
  if (staffForm) {
    staffForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const stMsg = container.querySelector("#st-msg");
      const id = container.querySelector("#st-id").value || undefined;
      try {
        await saveStaffMember({
          id,
          numEmpleado: container.querySelector("#st-num").value.trim(),
          nombre: container.querySelector("#st-nombre").value.trim(),
          puesto: container.querySelector("#st-puesto").value.trim(),
          etiqueta: container.querySelector("#st-etiqueta").value,
          defaultOffDay: container.querySelector("#st-off").value || "",
          areaId: appState.areaId,
          activo: true
        });
        stMsg.textContent = id ? "Colaborador actualizado." : "Colaborador guardado.";
        e.target.reset();
        container.querySelector("#st-id").value = "";
      } catch (err) {
        stMsg.textContent = `Error al guardar: ${err.message}`;
      }
    });

    container.querySelectorAll("button[data-edit-staff]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const s = appState.staffList.find((x) => x.id === btn.dataset.editStaff);
        if (!s) return;
        container.querySelector("#st-id").value = s.id;
        container.querySelector("#st-num").value = s.numEmpleado || "";
        container.querySelector("#st-nombre").value = s.nombre || "";
        container.querySelector("#st-puesto").value = s.puesto || "";
        container.querySelector("#st-etiqueta").value = s.etiqueta || "Auxiliar";
        container.querySelector("#st-off").value = s.defaultOffDay || "";
      });
    });

    container.querySelectorAll("button[data-del-staff]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (confirm("¿Eliminar este colaborador?")) await deleteStaffMember(btn.dataset.delStaff);
      });
    });
  }

  const tipoEl = container.querySelector("#inc-tipo");
  const staffEl = container.querySelector("#inc-staff");
  const inicioEl = container.querySelector("#inc-inicio");
  const finEl = container.querySelector("#inc-fin");
  const lblFin = container.querySelector("#lbl-inc-fin");
  const lblHora = container.querySelector("#lbl-inc-hora");
  const counterEl = container.querySelector("#inc-counter");

  const syncIncUI = () => {
    const t = tipoEl.value;
    const oneDay = t === "horario" || t === "descanso";
    lblFin.classList.toggle("hidden", oneDay);
    finEl.required = !oneDay;
    if (oneDay) finEl.value = inicioEl.value;
    lblHora.classList.toggle("hidden", t !== "horario");

    if (t === "vacaciones") {
      const info = calcVacationDaysExcludingOff(inicioEl.value, finEl.value, staffEl.value);
      counterEl.textContent = info.totalDias > 0
        ? `Vacaciones hábiles: ${info.diasHabiles} día(s) · Descansos OFF excluidos: ${info.diasOff}`
        : "";
    } else if (t === "incapacidad") {
      const d = calcDaysBetween(inicioEl.value, finEl.value);
      counterEl.textContent = d > 0 ? `Días de incapacidad: ${d} día(s)` : "";
    } else {
      counterEl.textContent = "";
    }
  };
  tipoEl.addEventListener("change", syncIncUI);
  staffEl.addEventListener("change", syncIncUI);
  inicioEl.addEventListener("change", syncIncUI);
  finEl.addEventListener("change", syncIncUI);
  syncIncUI();

  container.querySelector("#inc-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = container.querySelector("#inc-msg");
    const editId = container.querySelector("#inc-edit-id").value;
    const t = tipoEl.value;
    const fInicio = inicioEl.value;
    const fFin = t === "horario" || t === "descanso" ? fInicio : finEl.value;
    const hora = container.querySelector("#inc-hora").value;
    const det = container.querySelector("#inc-detalle").value.trim();
    const detalleFinal = t === "horario" && hora ? `Hora: ${hora}${det ? " | " + det : ""}` : det;

    try {
      if (editId) {
        await updateIncidencia(editId, { staffId: staffEl.value, tipo: t, fechaInicio: fInicio, fechaFin: fFin, detalle: detalleFinal });
        msg.textContent = "Incidencia actualizada.";
      } else {
        await crearSolicitudIncidencia({
          staffId: staffEl.value,
          areaId: appState.areaId,
          tipo: t,
          fechaInicio: fInicio,
          fechaFin: fFin,
          detalle: detalleFinal,
          creadoPorUid: appState.session?.uid || "anon"
        });
        msg.textContent = "Solicitud registrada.";
      }
      e.target.reset();
      container.querySelector("#inc-edit-id").value = "";
      syncIncUI();
    } catch (err) { msg.textContent = `Error: ${err.message}`; }
  });

  container.querySelectorAll("button[data-edit-inc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inc = appState.incidencias.find((x) => x.id === btn.dataset.editInc);
      if (!inc) return;
      container.querySelector("#inc-edit-id").value = inc.id;
      staffEl.value = inc.staffId;
      tipoEl.value = inc.tipo;
      inicioEl.value = inc.fechaInicio;
      finEl.value = inc.fechaFin;
      container.querySelector("#inc-detalle").value = inc.detalle || "";
      syncIncUI();
    });
  });

  container.querySelectorAll("button[data-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nuevoEstado = btn.dataset.act === "no" ? "denegada" : btn.dataset.tipo === "incapacidad" ? "validada" : "autorizada";
      await resolverIncidencia({ incidenciaId: btn.dataset.id, tipo: btn.dataset.tipo, nuevoEstado, session: appState.session });
    });
  });
}

/* ==================== 3. REGLAS + CSV DE IDs + SEMÁFORO 9H ==================== */
function renderReglas(container) {
  const catalog = appState.templates46h.length ? appState.templates46h : buildDefaultTemplates46h();

  container.innerHTML = `
    <section class="card">
      <h2>Cargar CSV de IDs propios</h2>
      <p class="muted">Columnas sugeridas: <code>ID, Descripción, Miércoles, Jueves, Viernes, Sábado, Domingo, Lunes, Martes</code></p>
      <input id="tpl-csv-file" type="file" accept=".csv,text/csv" />
      <p id="tpl-msg" class="muted" style="margin-top:8px;">IDs activos en este departamento: <strong>${catalog.length}</strong> · Amarillo &lt; 9h · Rojo &gt; 9h</p>

      <div class="table-wrap" style="margin-top:10px;">
        <table class="data-table">
          <thead>
            <tr>
              <th>ID</th><th>Descripción</th>
              ${BASE_DIAS.map((d) => `<th>${d.slice(0, 3)}</th>`).join("")}
              <th>Color</th><th>Acción</th>
            </tr>
          </thead>
          <tbody>
            ${catalog
              .map(
                (tpl, idx) => `
              <tr class="${getTemplateSemaphoreClass(tpl)}">
                <td><input data-tpl-idx="${idx}" data-tf="id" value="${tpl.id}" style="width:130px;" /></td>
                <td><input data-tpl-idx="${idx}" data-tf="descripcion" value="${tpl.descripcion || ""}" style="width:120px;" /></td>
                ${BASE_DIAS.map((d) => `<td><input data-tpl-idx="${idx}" data-td="${d}" value="${tpl.dias?.[d] || "OFF"}" style="width:88px;" /></td>`).join("")}
                <td>
                  <select data-tpl-idx="${idx}" data-tf="colorOverride">
                    <option value="" ${!tpl.colorOverride ? "selected" : ""}>Auto (9h)</option>
                    <option value="yellow" ${tpl.colorOverride === "yellow" ? "selected" : ""}>Amarillo</option>
                    <option value="red" ${tpl.colorOverride === "red" ? "selected" : ""}>Rojo</option>
                    <option value="green" ${tpl.colorOverride === "green" ? "selected" : ""}>Verde</option>
                  </select>
                </td>
                <td>
                  <button type="button" data-save-tpl="${idx}">Guardar</button>
                  ${tpl.docId ? `<button type="button" data-del-tpl="${tpl.docId}">Borrar</button>` : ""}
                </td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <h2>Reglas operativas (CRUD)</h2>
      <form id="rule-form" class="grid-2">
        <input id="rule-id" type="hidden" />
        <label>Nombre de la regla: <input id="rule-title" required /></label>
        <label>Descripción / Condición: <input id="rule-desc" required /></label>
        <button class="btn-primary" type="submit">Guardar regla</button>
      </form>
      <div class="table-wrap" style="margin-top:12px;">
        <table class="data-table">
          <thead><tr><th>Regla</th><th>Descripción</th><th>Acciones</th></tr></thead>
          <tbody>
            ${appState.reglasList.map((r) => `
              <tr>
                <td><strong>${r.titulo}</strong></td>
                <td>${r.descripcion}</td>
                <td>
                  <button data-edit-rule="${r.id}">Editar</button>
                  <button data-del-rule="${r.id}">Eliminar</button>
                </td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </section>`;

  container.querySelector("#tpl-csv-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    const msg = container.querySelector("#tpl-msg");
    if (!file) return;
    try {
      const list = parseTemplatesCSV(await file.text());
      if (!list.length) { msg.textContent = "No se detectaron IDs válidos."; return; }
      for (const tpl of list) await saveTemplate(appState.areaId, tpl);
      msg.textContent = `Se cargaron ${list.length} IDs en ${appState.meta.departamento || appState.areaId}.`;
    } catch (err) { msg.textContent = `Error al cargar CSV: ${err.message}`; }
  });

  container.querySelectorAll("button[data-save-tpl]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const idx = Number(btn.dataset.saveTpl);
      const base = catalog[idx];
      const dias = { ...(base.dias || {}) };
      container.querySelectorAll(`input[data-tpl-idx="${idx}"][data-td]`).forEach((inp) => {
        dias[inp.dataset.td] = inp.value.trim() || "OFF";
      });
      const updated = {
        id: container.querySelector(`input[data-tpl-idx="${idx}"][data-tf="id"]`).value.trim(),
        descripcion: container.querySelector(`input[data-tpl-idx="${idx}"][data-tf="descripcion"]`).value.trim(),
        colorOverride: container.querySelector(`select[data-tpl-idx="${idx}"][data-tf="colorOverride"]`).value,
        dias
      };
      await saveTemplate(appState.areaId, updated);
      container.querySelector("#tpl-msg").textContent = `ID "${updated.id}" guardado.`;
    });
  });

  container.querySelectorAll("button[data-del-tpl]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (confirm("¿Eliminar este ID de plantilla?")) await deleteTemplate(btn.dataset.delTpl);
    });
  });

  container.querySelector("#rule-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    await saveRule({
      id: container.querySelector("#rule-id").value || undefined,
      areaId: appState.areaId,
      userId: appState.session?.uid || "",
      titulo: container.querySelector("#rule-title").value.trim(),
      descripcion: container.querySelector("#rule-desc").value.trim()
    });
    e.target.reset();
    container.querySelector("#rule-id").value = "";
  });

  container.querySelectorAll("button[data-edit-rule]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const r = appState.reglasList.find((x) => x.id === btn.dataset.editRule);
      if (!r) return;
      container.querySelector("#rule-id").value = r.id;
      container.querySelector("#rule-title").value = r.titulo || "";
      container.querySelector("#rule-desc").value = r.descripcion || "";
    });
  });

  container.querySelectorAll("button[data-del-rule]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (confirm("¿Eliminar esta regla?")) await deleteRule(btn.dataset.delRule);
    });
  });
}

/* ==================== 4. HORARIOS + BORRADOR MANUAL EN BLANCO ==================== */
function renderHorarios(container) {
  const isPelicano = appState.session?.role === "pelicano";
  const days = appState.ultimoResultado.weekDays?.length ? appState.ultimoResultado.weekDays : appState.weekDays;
  const catalog = appState.templates46h.length ? appState.templates46h : buildDefaultTemplates46h();
  const grupos = groupByEtiqueta(appState.ultimoResultado.asignaciones);

  const variantTabs = !isPelicano && appState.variants.length
    ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin:10px 0;">
        ${appState.variants
          .map((v, idx) => `<button type="button" data-var-idx="${idx}" class="${idx === appState.activeVariantIndex ? "btn-primary" : ""}">${v.label}</button>`)
          .join("")}
      </div>`
    : "";

  const warningsHTML = appState.ultimoResultado.warnings?.length
    ? `<div class="muted" style="background:#fff8db;padding:8px 10px;border-radius:8px;margin-bottom:8px;">
        <strong>Ajustes / Borrador manual:</strong> ${appState.ultimoResultado.warnings.join(" · ")}
       </div>`
    : "";

  const bloques = Array.from(grupos.entries())
    .map(
      ([etiqueta, items]) => `
    <h3>${etiqueta} (${items.length})</h3>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>N° Empleado</th><th>Colaborador / ID</th>${days.map((d) => `<th>${d.label}</th>`).join("")}</tr></thead>
      <tbody>${items
        .map(
          (emp) => `
        <tr>
          <td><strong>${emp.numEmpleado || "-"}</strong></td>
          <td><strong>${emp.nombre}</strong><br><small class="muted">ID: ${emp.idHorario}</small></td>
          ${days.map((d) => `<td class="shift-cell flag-${emp.dias?.[d.key]?.flag || "off"}">${emp.dias?.[d.key]?.text || "OFF"}</td>`).join("")}
        </tr>`
        )
        .join("")}
      </tbody>
    </table></div>`
    )
    .join("");

  const controlsHTML = isPelicano
    ? `<span class="muted">Modo lectura (pelicano)</span>`
    : `
      <label style="flex-direction:row;align-items:center;gap:6px;">
        1er día: <input id="week-start" type="date" value="${appState.weekStartIso}" />
      </label>
      <button id="btn-generar" class="btn-primary" type="button">Generar horario</button>
      <button id="btn-guardar-sched" type="button">Guardar en Firebase</button>`;

  const draftSection = isPelicano
    ? ""
    : `
    <section class="card">
      <h3>Borrador manual en blanco (busca ID adecuado al generar)</h3>
      <div class="grid-2" style="margin-bottom:10px;">
        <label>Colaborador:
          <select id="draft-staff">
            ${appState.staffList.map((s) => `<option value="${s.id}">${s.numEmpleado ? s.numEmpleado + " - " : ""}${s.nombre}</option>`).join("")}
          </select>
        </label>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr>${BASE_DIAS.map((d) => `<th>${d.slice(0, 3)}</th>`).join("")}</tr></thead>
          <tbody>
            <tr>
              ${BASE_DIAS.map((d) => `<td><input id="draft-day-${d}" placeholder="06:00-15:00 o OFF" style="width:105px;" /></td>`).join("")}
            </tr>
          </tbody>
        </table>
      </div>
      <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
        <button id="btn-save-draft" type="button">Guardar borrador manual</button>
        <button id="btn-clear-draft" type="button">Limpiar borradores</button>
      </div>
      <p id="draft-msg" class="muted" style="margin-top:6px;">Colaboradores con borrador manual: <strong>${Object.keys(appState.draftAssignments).length}</strong></p>
    </section>`;

  container.innerHTML = `
    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <h2>Propuesta de horarios</h2>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">${controlsHTML}</div>
      </div>
      <p class="muted">Semana: <strong>${appState.weekDays.map((d) => d.label).join(" · ")}</strong> · Rango: <strong>${appState.meta.rangoFechas}</strong></p>
      <div id="sched-msg" class="muted" style="margin-top:6px;"></div>
      ${variantTabs}
      ${warningsHTML}
      ${bloques || `<p class="muted">Pulsa "Generar horario" o carga una semana del historial.</p>`}
    </section>

    ${draftSection}

    <section class="card">
      <h3>Historial de horarios guardados (${appState.historialHorarios.length})</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Semana</th><th>Rango</th><th>Colaboradores</th><th>Acciones</th></tr></thead>
          <tbody>
            ${appState.historialHorarios.map((h) => `
              <tr>
                <td><strong>${h.semanaId}</strong></td>
                <td>${h.meta?.rangoFechas || "-"}</td>
                <td>${h.asignaciones?.length || 0}</td>
                <td>
                  <button data-load-sched="${h.id}">Cargar</button>
                  ${isPelicano ? "" : `<button data-del-sched="${h.id}">Eliminar</button>`}
                </td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </section>`;

  const syncWeekRange = (iso) => {
    appState.weekStartIso = iso;
    appState.weekDays = buildWeekDays(iso);
    appState.meta.rangoFechas = `${appState.weekDays[0].iso} al ${appState.weekDays[6].iso}`;
  };

  const weekInput = container.querySelector("#week-start");
  if (weekInput) {
    weekInput.addEventListener("change", (e) => {
      syncWeekRange(e.target.value);
      renderHorarios(container);
    });
  }

  container.querySelector("#btn-generar")?.addEventListener("click", () => {
    syncWeekRange(appState.weekStartIso);
    const res = generateScheduleVariants({
      staffList: appState.staffList,
      incidencias: appState.incidencias,
      templates46h: appState.templates46h,
      salesWeek: appState.salesWeek,
      weekDays: appState.weekDays,
      draftAssignments: appState.draftAssignments
    });
    appState.variants = res.variants;
    appState.activeVariantIndex = 0;
    appState.ultimoResultado = res.variants[0];
    renderHorarios(container);
  });

  container.querySelectorAll("button[data-var-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.varIdx);
      appState.activeVariantIndex = idx;
      appState.ultimoResultado = appState.variants[idx];
      renderHorarios(container);
    });
  });

  container.querySelector("#btn-save-draft")?.addEventListener("click", () => {
    const staffId = container.querySelector("#draft-staff").value;
    if (!staffId) return;
    const manualDays = {};
    for (const d of BASE_DIAS) {
      const val = container.querySelector(`#draft-day-${d}`).value.trim();
      if (val) manualDays[d] = val;
    }
    if (!Object.keys(manualDays).length) return;
    appState.draftAssignments[staffId] = manualDays;
    const match = findBestTemplateForManualDraft(manualDays, catalog);
    container.querySelector("#draft-msg").textContent = `Borrador guardado -> ID sugerido: ${match?.id || "SIN_ID"}`;
  });

  container.querySelector("#btn-clear-draft")?.addEventListener("click", () => {
    appState.draftAssignments = {};
    renderHorarios(container);
  });

  container.querySelector("#btn-guardar-sched")?.addEventListener("click", async () => {
    const semanaId = appState.meta.numSemana || appState.weekStartIso;
    await saveGeneratedSchedule({ semanaId, areaId: appState.areaId, meta: appState.meta, ...appState.ultimoResultado });
    container.querySelector("#sched-msg").textContent = `Guardado en Firebase (${semanaId}).`;
  });

  container.querySelectorAll("button[data-load-sched]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const h = appState.historialHorarios.find((x) => x.id === btn.dataset.loadSched);
      if (!h) return;
      appState.ultimoResultado = { asignaciones: h.asignaciones || [], coberturaPorDia: h.coberturaPorDia || {}, warnings: [], weekDays: h.weekDays || appState.weekDays };
      if (h.meta) appState.meta = { ...appState.meta, ...h.meta };
      renderHorarios(container);
    });
  });

  container.querySelectorAll("button[data-del-sched]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (confirm("¿Eliminar este horario guardado de Firebase?")) await deleteSavedSchedule(btn.dataset.delSched);
    });
  });
}

/* ==================== 5. EXPORTAR ==================== */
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
        <label>Departamento (asignado): <input id="m-depto" value="${deptoFijo}" disabled /></label>
        <label>N° Depto: <input id="m-num-depto" value="${m.numDepto}" /></label>
        <label>Semana: <input id="m-semana" value="${m.numSemana}" /></label>
        <label>Rango de fechas: <input id="m-rango" value="${m.rangoFechas}" disabled /></label>
      </div>
      <div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap;">
        <button id="btn-exp-pdf" class="btn-primary" type="button">Exportar PDF</button>
        <button id="btn-print" type="button">Imprimir</button>
      </div>
    </section>

    <section class="card">
      <h3>Previsualización del formato horizontal (4 firmas)</h3>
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
    frame.srcdoc = buildScheduleDocumentHTML({
      meta: appState.meta,
      asignaciones: appState.ultimoResultado.asignaciones,
      weekDays: days,
      autoPrint: false
    });
  };

  container.querySelectorAll("input:not([disabled])").forEach((inp) => inp.addEventListener("input", updatePreview));
  updatePreview();

  container.querySelector("#btn-exp-pdf").addEventListener("click", () => {
    updatePreview();
    openSchedulePrintOrPDF({ meta: appState.meta, asignaciones: appState.ultimoResultado.asignaciones, weekDays: days });
  });
  container.querySelector("#btn-print").addEventListener("click", () => {
    updatePreview();
    openSchedulePrintOrPDF({ meta: appState.meta, asignaciones: appState.ultimoResultado.asignaciones, weekDays: days });
  });
}
