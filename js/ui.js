// js/ui.js
import { parseCSVText, buildTargetWeekSales } from "./csv-mapper.js";
import { crearSolicitudIncidencia, resolverIncidencia } from "./incidencias.js";
import { generateSchedule, buildWeekDays } from "./engine.js";
import { parseTemplatesCSV } from "./templates-46h.js";
import { buildScheduleDocumentHTML, openSchedulePrintOrPDF, groupByEtiqueta } from "./export.js";
import {
  saveArea,
  saveStaffMember,
  deleteStaffMember,
  saveRule,
  deleteRule,
  saveTemplate,
  updateIncidencia,
  saveGeneratedSchedule
} from "./firestore-sync.js";

const BASE_DIAS = ["MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO", "LUNES", "MARTES"];

export const appState = {
  activeView: "ventas",
  areaId: "default",
  areas: [],
  session: null,
  weekStartIso: "2026-12-30",
  weekDays: buildWeekDays("2026-12-30"),
  salesWeek: BASE_DIAS.map((dia) => ({
    dia,
    importe: 0,
    unidades: 0,
    pedidos: 0,
    ticketPromedio: 0,
    pesoVenta: 0,
    horasPico: "",
    horarioServicio: "07:00-22:00",
    horarioOperacion: "06:00-22:30",
    horarioTienda: "07:00-23:00"
  })),
  staffList: [],
  incidencias: [],
  templates46h: [],
  reglasList: [],
  historialHorarios: [],
  ultimoResultado: { asignaciones: [], coberturaPorDia: {}, weekDays: buildWeekDays("2026-12-30") },
  meta: {
    razonSocial: "",
    division: "",
    sucursal: "",
    departamento: "Área Operativa",
    numDepto: "",
    numSemana: "53",
    rangoFechas: ""
  }
};

function calcDaysBetween(inicio, fin) {
  if (!inicio || !fin) return 0;
  const a = new Date(`${inicio}T12:00:00`);
  const b = new Date(`${fin}T12:00:00`);
  const diff = Math.round((b - a) / 86400000) + 1;
  return diff > 0 ? diff : 0;
}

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

/* ==================== 1. VENTAS + HORAS PICO + OPERACIÓN ==================== */
function renderVentas(container) {
  const total = appState.salesWeek.reduce((s, d) => s + Number(d.importe || 0), 0);

  container.innerHTML = `
    <section class="card">
      <h2>Ventas de la semana (CSV flexible)</h2>
      <p class="muted">Mapea al menos <strong>Día</strong> e <strong>Importe</strong>, o edita los módulos diarios abajo.</p>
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
        <h2>Módulos diarios: Venta, Horas Pico y Horarios</h2>
        <button id="btn-recalc-pesos" class="btn-primary" type="button">Recalcular pesos</button>
      </div>
      <p class="muted">Total semanal estimado: <strong>$${total.toLocaleString("es-MX")}</strong></p>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Día</th><th>Importe ($)</th><th>Unidades</th><th>Pedidos</th><th>Ticket Prom.</th>
              <th>Peso %</th><th>Horas Pico</th><th>Servicio</th><th>Operación</th><th>Tienda</th>
            </tr>
          </thead>
          <tbody>
            ${appState.salesWeek
              .map(
                (d, i) => `
              <tr>
                <td><strong>${d.dia}</strong></td>
                <td><input data-i="${i}" data-f="importe" type="number" step="0.01" value="${d.importe}" style="width:95px;" /></td>
                <td><input data-i="${i}" data-f="unidades" type="number" value="${d.unidades || 0}" style="width:70px;" /></td>
                <td><input data-i="${i}" data-f="pedidos" type="number" value="${d.pedidos || 0}" style="width:70px;" /></td>
                <td><input data-i="${i}" data-f="ticketPromedio" type="number" step="0.01" value="${d.ticketPromedio || 0}" style="width:85px;" /></td>
                <td><strong>${d.pesoVenta || 0}%</strong></td>
                <td><input data-i="${i}" data-f="horasPico" value="${d.horasPico || ""}" placeholder="11-14, 18-20" style="width:110px;" /></td>
                <td><input data-i="${i}" data-f="horarioServicio" value="${d.horarioServicio || ""}" style="width:95px;" /></td>
                <td><input data-i="${i}" data-f="horarioOperacion" value="${d.horarioOperacion || ""}" style="width:95px;" /></td>
                <td><input data-i="${i}" data-f="horarioTienda" value="${d.horarioTienda || ""}" style="width:95px;" /></td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </section>`;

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

  container.querySelectorAll("input[data-f]").forEach((inp) => {
    inp.addEventListener("change", () => {
      const i = Number(inp.dataset.i);
      const f = inp.dataset.f;
      appState.salesWeek[i][f] = ["importe", "unidades", "pedidos", "ticketPromedio"].includes(f)
        ? Number(inp.value) || 0
        : inp.value.trim();
    });
  });

  container.querySelector("#btn-recalc-pesos").addEventListener("click", () => {
    const sum = appState.salesWeek.reduce((s, d) => s + Number(d.importe || 0), 0);
    appState.salesWeek = appState.salesWeek.map((d) => ({
      ...d,
      pesoVenta: sum > 0 ? Number(((Number(d.importe || 0) / sum) * 100).toFixed(1)) : 0
    }));
    renderVentas(container);
  });
}

/* ==================== 2. PERSONAL + INCIDENCIAS ==================== */
function renderPersonal(container) {
  const esGestor = appState.session?.role === "gestor";
  const staffMap = Object.fromEntries(appState.staffList.map((s) => [s.id, s.nombre]));
  const tplOptions = appState.templates46h.map((t) => `<option value="${t.id}">${t.id} (${t.descripcion})</option>`).join("");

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
                  ${
                    showActions && inc.estado === "pendiente"
                      ? `<button data-edit-inc="${inc.id}">Editar</button>`
                      : ""
                  }
                  ${
                    showActions && esGestor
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

  container.innerHTML = `
    <section class="card">
      <h2>Alta / Edición de colaborador</h2>
      <form id="staff-form" class="grid-2">
        <input id="st-id" type="hidden" />
        <label>Nombre completo: <input id="st-nombre" required /></label>
        <label>Puesto: <input id="st-puesto" placeholder="Ej. Armador General" /></label>
        <label>Etiqueta:
          <select id="st-etiqueta">
            <option>Administrativo</option><option>Auxiliar</option><option>Apoyo</option><option>Capacitación</option>
          </select>
        </label>
        <label>ID de horario predeterminado (Opcional):
          <select id="st-tpl">
            <option value="">-- Automático según venta --</option>
            ${tplOptions}
          </select>
        </label>
        <button class="btn-primary" type="submit">Guardar colaborador</button>
      </form>
      <div id="st-msg" class="muted" style="margin-top:8px;"></div>

      <h3>Personal registrado (${appState.staffList.length})</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Nombre</th><th>Puesto</th><th>Etiqueta</th><th>ID Predeterminado</th><th>Acciones</th></tr></thead>
          <tbody>
            ${appState.staffList
              .map(
                (s) => `
              <tr>
                <td>${s.nombre}</td>
                <td>${s.puesto || "-"}</td>
                <td>${s.etiqueta || "Auxiliar"}</td>
                <td>${s.defaultTemplateId || "Automático"}</td>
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
    </section>

    <section class="card">
      <h2>Solicitud de incidencias</h2>
      <form id="inc-form" class="grid-2">
        <input id="inc-edit-id" type="hidden" />
        <label>Colaborador:
          <select id="inc-staff">
            ${appState.staffList.map((s) => `<option value="${s.id}">${s.nombre} (${s.etiqueta || "Auxiliar"})</option>`).join("")}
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

  // Alta / Edición de staff
  container.querySelector("#staff-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = container.querySelector("#st-id").value || undefined;
    await saveStaffMember({
      id,
      nombre: container.querySelector("#st-nombre").value.trim(),
      puesto: container.querySelector("#st-puesto").value.trim(),
      etiqueta: container.querySelector("#st-etiqueta").value,
      defaultTemplateId: container.querySelector("#st-tpl").value || "",
      areaId: appState.areaId,
      activo: true
    });
    container.querySelector("#st-msg").textContent = id ? "Colaborador actualizado." : "Colaborador guardado.";
    e.target.reset();
    container.querySelector("#st-id").value = "";
  });

  container.querySelectorAll("button[data-edit-staff]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const s = appState.staffList.find((x) => x.id === btn.dataset.editStaff);
      if (!s) return;
      container.querySelector("#st-id").value = s.id;
      container.querySelector("#st-nombre").value = s.nombre || "";
      container.querySelector("#st-puesto").value = s.puesto || "";
      container.querySelector("#st-etiqueta").value = s.etiqueta || "Auxiliar";
      container.querySelector("#st-tpl").value = s.defaultTemplateId || "";
    });
  });

  container.querySelectorAll("button[data-del-staff]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (confirm("¿Eliminar este colaborador?")) await deleteStaffMember(btn.dataset.delStaff);
    });
  });

  // Campos dinámicos de incidencia y contador de días
  const tipoEl = container.querySelector("#inc-tipo");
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

    if (t === "vacaciones" || t === "incapacidad") {
      const d = calcDaysBetween(inicioEl.value, finEl.value);
      counterEl.textContent = d > 0 ? `Días totales en el rango: ${d} día(s)${t === "vacaciones" ? " (el descanso OFF no se descuenta)" : ""}` : "";
    } else {
      counterEl.textContent = "";
    }
  };
  tipoEl.addEventListener("change", syncIncUI);
  inicioEl.addEventListener("change", syncIncUI);
  finEl.addEventListener("change", syncIncUI);
  syncIncUI();

  container.querySelector("#inc-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const editId = container.querySelector("#inc-edit-id").value;
    const t = tipoEl.value;
    const fInicio = inicioEl.value;
    const fFin = t === "horario" || t === "descanso" ? fInicio : finEl.value;
    const hora = container.querySelector("#inc-hora").value;
    const det = container.querySelector("#inc-detalle").value.trim();
    const detalleFinal = t === "horario" && hora ? `Hora: ${hora}${det ? " | " + det : ""}` : det;

    if (editId) {
      await updateIncidencia(editId, {
        staffId: container.querySelector("#inc-staff").value,
        tipo: t,
        fechaInicio: fInicio,
        fechaFin: fFin,
        detalle: detalleFinal
      });
      container.querySelector("#inc-msg").textContent = "Incidencia actualizada.";
    } else {
      await crearSolicitudIncidencia({
        staffId: container.querySelector("#inc-staff").value,
        areaId: appState.areaId,
        tipo: t,
        fechaInicio: fInicio,
        fechaFin: fFin,
        detalle: detalleFinal,
        creadoPorUid: appState.session?.uid || "anon"
      });
      container.querySelector("#inc-msg").textContent = "Solicitud registrada.";
    }
    e.target.reset();
    container.querySelector("#inc-edit-id").value = "";
    syncIncUI();
  });

  container.querySelectorAll("button[data-edit-inc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const inc = appState.incidencias.find((x) => x.id === btn.dataset.editInc);
      if (!inc) return;
      container.querySelector("#inc-edit-id").value = inc.id;
      container.querySelector("#inc-staff").value = inc.staffId;
      tipoEl.value = inc.tipo;
      inicioEl.value = inc.fechaInicio;
      finEl.value = inc.fechaFin;
      container.querySelector("#inc-detalle").value = inc.detalle || "";
      syncIncUI();
    });
  });

  container.querySelectorAll("button[data-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nuevoEstado =
        btn.dataset.act === "no"
          ? "denegada"
          : btn.dataset.tipo === "incapacidad"
          ? "validada"
          : "autorizada";
      await resolverIncidencia({
        incidenciaId: btn.dataset.id,
        tipo: btn.dataset.tipo,
        nuevoEstado,
        session: appState.session
      });
    });
  });
}

/* ==================== 3. REGLAS + ÁREAS + CSV DE IDs ==================== */
function renderReglas(container) {
  container.innerHTML = `
    <section class="card">
      <h2>Gestión de Áreas / Departamentos</h2>
      <form id="area-form" style="display:flex;gap:8px;flex-wrap:wrap;">
        <input id="new-area-name" placeholder="Ej. Fresko en tu Casa, Cajas, Abarrotes" required style="flex:1;min-width:220px;" />
        <button class="btn-primary" type="submit">Agregar área</button>
      </form>
      <p class="muted" style="margin-top:8px;">Áreas activas: ${appState.areas.map((a) => a.nombre).join(", ") || "Área Operativa"}</p>
    </section>

    <section class="card">
      <h2>Cargar CSV de IDs propios</h2>
      <p class="muted">Columnas sugeridas: <code>ID, Descripción, Miércoles, Jueves, Viernes, Sábado, Domingo, Lunes, Martes</code></p>
      <input id="tpl-csv-file" type="file" accept=".csv,text/csv" />
      <p id="tpl-msg" class="muted" style="margin-top:8px;">IDs guardados en esta área: <strong>${appState.templates46h.length}</strong></p>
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
            ${appState.reglasList
              .map(
                (r) => `
              <tr>
                <td><strong>${r.titulo}</strong></td>
                <td>${r.descripcion}</td>
                <td>
                  <button data-edit-rule="${r.id}">Editar</button>
                  <button data-del-rule="${r.id}">Eliminar</button>
                </td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </section>`;

  container.querySelector("#area-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const nombre = container.querySelector("#new-area-name").value.trim();
    if (!nombre) return;
    await saveArea({ nombre });
    e.target.reset();
  });

  container.querySelector("#tpl-csv-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const list = parseTemplatesCSV(await file.text());
    for (const tpl of list) await saveTemplate(appState.areaId, tpl);
    container.querySelector("#tpl-msg").textContent = `Se cargaron ${list.length} IDs en el área actual.`;
  });

  container.querySelector("#rule-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    await saveRule({
      id: container.querySelector("#rule-id").value || undefined,
      areaId: appState.areaId,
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

/* ==================== 4. HORARIOS + SEMANA + HISTORIAL ==================== */
function renderHorarios(container) {
  const days = appState.ultimoResultado.weekDays?.length ? appState.ultimoResultado.weekDays : appState.weekDays;
  const grupos = groupByEtiqueta(appState.ultimoResultado.asignaciones);

  const bloques = Array.from(grupos.entries())
    .map(
      ([etiqueta, items]) => `
    <h3>${etiqueta} (${items.length})</h3>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>Colaborador</th><th>ID</th>${days.map((d) => `<th>${d.label}</th>`).join("")}</tr></thead>
      <tbody>${items
        .map(
          (emp) => `
        <tr>
          <td>${emp.nombre}</td>
          <td>${emp.idHorario}</td>
          ${days.map((d) => `<td class="shift-cell flag-${emp.dias?.[d.key]?.flag || "off"}">${emp.dias?.[d.key]?.text || "OFF"}</td>`).join("")}
        </tr>`
        )
        .join("")}
      </tbody>
    </table></div>`
    )
    .join("");

  container.innerHTML = `
    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <h2>Propuesta de horarios</h2>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <label style="flex-direction:row;align-items:center;gap:6px;">
            1er día: <input id="week-start" type="date" value="${appState.weekStartIso}" />
          </label>
          <button id="btn-generar" class="btn-primary" type="button">Generar horario</button>
          <button id="btn-guardar-sched" type="button">Guardar en Firebase</button>
        </div>
      </div>
      <p class="muted">Semana actual: <strong>${appState.weekDays.map((d) => d.label).join(" · ")}</strong></p>
      <div id="sched-msg" class="muted" style="margin-top:6px;"></div>
      ${bloques || `<p class="muted">Pulsa "Generar horario" para calcular la semana.</p>`}
    </section>

    <section class="card">
      <h3>Historial de horarios guardados (${appState.historialHorarios.length})</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Semana</th><th>Rango</th><th>Colaboradores</th><th>Acción</th></tr></thead>
          <tbody>
            ${appState.historialHorarios
              .map(
                (h) => `
              <tr>
                <td><strong>${h.semanaId}</strong></td>
                <td>${h.meta?.rangoFechas || "-"}</td>
                <td>${h.asignaciones?.length || 0}</td>
                <td><button data-load-sched="${h.id}">Cargar</button></td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </section>`;

  container.querySelector("#week-start").addEventListener("change", (e) => {
    appState.weekStartIso = e.target.value;
    appState.weekDays = buildWeekDays(appState.weekStartIso);
    appState.meta.rangoFechas = `${appState.weekDays[0].iso} al ${appState.weekDays[6].iso}`;
    renderHorarios(container);
  });

  container.querySelector("#btn-generar").addEventListener("click", () => {
    appState.weekDays = buildWeekDays(appState.weekStartIso);
    appState.meta.rangoFechas = `${appState.weekDays[0].iso} al ${appState.weekDays[6].iso}`;
    appState.ultimoResultado = generateSchedule({
      staffList: appState.staffList,
      incidencias: appState.incidencias,
      templates46h: appState.templates46h,
      salesWeek: appState.salesWeek,
      weekDays: appState.weekDays
    });
    renderHorarios(container);
  });

  container.querySelector("#btn-guardar-sched").addEventListener("click", async () => {
    const semanaId = appState.meta.numSemana || appState.weekStartIso;
    await saveGeneratedSchedule({
      semanaId,
      areaId: appState.areaId,
      meta: appState.meta,
      ...appState.ultimoResultado
    });
    container.querySelector("#sched-msg").textContent = `Guardado en Firebase (${semanaId}).`;
  });

  container.querySelectorAll("button[data-load-sched]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const h = appState.historialHorarios.find((x) => x.id === btn.dataset.loadSched);
      if (!h) return;
      appState.ultimoResultado = {
        asignaciones: h.asignaciones || [],
        coberturaPorDia: h.coberturaPorDia || {},
        weekDays: h.weekDays || appState.weekDays
      };
      if (h.meta) appState.meta = { ...appState.meta, ...h.meta };
      renderHorarios(container);
    });
  });
}

/* ==================== 5. EXPORTAR + PREVISUALIZACIÓN ==================== */
function renderExportar(container) {
  const deptoFijo = appState.session?.areaNombre || appState.meta.departamento || "Área Operativa";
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
        <label>Rango de fechas: <input id="m-rango" value="${m.rangoFechas}" /></label>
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
      numSemana: container.querySelector("#m-semana").value.trim(),
      rangoFechas: container.querySelector("#m-rango").value.trim()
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
