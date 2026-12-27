import { evaluateShiftDuration, buildDefaultTemplates46h, getTotalHours } from "./templates-46h.js";
import { filtrarIncidenciasActivas } from "./incidencias.js";

export const ETIQUETA_ORDER = ["Administrativo", "Auxiliar", "Capacitación", "Apoyo"];
const DAY_KEYS_BY_JS = ["DOMINGO", "LUNES", "MARTES", "MIERCOLES", "JUEVES", "VIERNES", "SABADO"];
const DAY_SHORT_BY_KEY = { DOMINGO: "Dom", LUNES: "Lun", MARTES: "Mar", MIERCOLES: "Mié", JUEVES: "Jue", VIERNES: "Vie", SABADO: "Sáb" };

export function buildWeekDays(startDateIso) {
  const base = startDateIso ? new Date(`${startDateIso}T12:00:00`) : new Date();
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(base);
    d.setDate(base.getDate() + i);
    const key = DAY_KEYS_BY_JS[d.getDay()];
    const iso = d.toISOString().slice(0, 10);
    const dd = String(d.getDate()).padStart(2, "0");
    days.push({ key, iso, label: `${DAY_SHORT_BY_KEY[key]}${dd}` });
  }
  return days;
}

function toMinutes(hhmm) {
  if (!hhmm || !hhmm.includes(":")) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

function coversWindow(shiftStr, startHHMM, endHHMM) {
  const norm = String(shiftStr || "").toUpperCase();
  if (!norm || norm === "OFF") return false;
  const m = norm.match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!m) return false;
  const sStart = Number(m[1]) * 60 + Number(m[2]);
  let sEnd = Number(m[3]) * 60 + Number(m[4]);
  if (sEnd <= sStart) sEnd += 1440;
  const wStart = toMinutes(startHHMM);
  let wEnd = toMinutes(endHHMM);
  if (wStart === null || wEnd === null) return true;
  if (wEnd <= wStart) wEnd += 1440;
  return sStart <= wStart && sEnd >= wEnd;
}

export function findSimilarTemplate(desiredId, desiredDays = {}, catalog = []) {
  if (!catalog.length) return null;
  const exact = catalog.find((t) => t.id === desiredId);
  if (exact) return exact;
  let best = catalog[0];
  let bestScore = -Infinity;
  for (const tpl of catalog) {
    let score = 0;
    for (const [k, v] of Object.entries(desiredDays || {})) {
      const tVal = tpl.dias?.[k] || "OFF";
      if ((String(v).toUpperCase() === "OFF") === (String(tVal).toUpperCase() === "OFF")) score += 10;
      if (v && v === tVal) score += 25;
    }
    if (desiredId && tpl.id.includes(desiredId.split("_").pop())) score += 15;
    if (score > bestScore) { bestScore = score; best = tpl; }
  }
  return best;
}

function indexarIncidencias(incidencias, weekDays) {
  const activas = filtrarIncidenciasActivas(incidencias);
  const porStaff = new Map();
  for (const inc of activas) {
    if (!porStaff.has(inc.staffId)) {
      porStaff.set(inc.staffId, { incapacidadDias: new Set(), vacacionesDias: new Set(), solicitudDescanso: new Set() });
    }
    const bucket = porStaff.get(inc.staffId);
    for (const wd of weekDays) {
      if (wd.iso >= inc.fechaInicio && wd.iso <= inc.fechaFin) {
        if (inc.tipo === "incapacidad") bucket.incapacidadDias.add(wd.key);
        else if (inc.tipo === "vacaciones") bucket.vacacionesDias.add(wd.key);
        else if (inc.tipo === "descanso") bucket.solicitudDescanso.add(wd.key);
      }
    }
  }
  return porStaff;
}

function buildSingleCombination({ staffList, incMap, catalog, salesWeek, days, draftAssignments, mode, usedIds }) {
  const salesByDay = Object.fromEntries(salesWeek.map((d) => [d.dia, d]));
  const asignaciones = [];
  const coberturaPorDia = Object.fromEntries(days.map((d) => [d.key, 0]));
  const warnings = [];

  for (const emp of staffList) {
    if (emp.activo === false) continue;
    const inc = incMap.get(emp.id) || { incapacidadDias: new Set(), vacacionesDias: new Set(), solicitudDescanso: new Set() };
    const draft = draftAssignments?.[emp.id] || null;

    let elegido = null;
    if (draft?.idHorario) {
      elegido = findSimilarTemplate(draft.idHorario, draft.dias || {}, catalog);
      if (elegido && elegido.id !== draft.idHorario) {
        warnings.push(`${emp.nombre}: borrador "${draft.idHorario}" ajustado a "${elegido.id}".`);
      }
    }
    if (!elegido) {
      const ranked = [...catalog].sort((a, b) => {
        const score = (tpl) => {
          let s = 0;
          if (usedIds.has(tpl.id)) s -= mode === "rotacion" ? 120 : 25;
          for (const wd of days) {
            const shift = tpl.dias?.[wd.key] || "OFF";
            const isOff = String(shift).toUpperCase() === "OFF";
            const sale = salesByDay[wd.key] || {};
            if (isOff) {
              if (emp.defaultOffDay && wd.key === emp.defaultOffDay) s += 180;
              if (inc.solicitudDescanso.has(wd.key)) s += 100;
              s -= Number(sale.pesoVenta || 0);
            } else {
              if (coversWindow(shift, sale.operacionInicio, sale.operacionFin)) s += 35;
              if (coversWindow(shift, sale.servicioInicio, sale.servicioFin)) s += 35;
              if (mode === "cobertura") s += getTotalHours(shift) * 2;
            }
          }
          return s;
        };
        return score(b) - score(a);
      });
      elegido = ranked[0];
    }
    if (elegido?.id) usedIds.add(elegido.id);

    const diasEvaluados = {};
    for (const wd of days) {
      const rawShift = draft?.dias?.[wd.key] || elegido?.dias?.[wd.key] || "OFF";
      const esOff = String(rawShift).toUpperCase() === "OFF";
      if (inc.incapacidadDias.has(wd.key)) {
        diasEvaluados[wd.key] = { text: "INC", flag: "neutral" };
        continue;
      }
      if (inc.vacacionesDias.has(wd.key)) {
        diasEvaluados[wd.key] = esOff ? { text: "OFF", flag: "off" } : { text: "VAC", flag: "neutral" };
        continue;
      }
      const ev = evaluateShiftDuration(rawShift, elegido?.descripcion || "");
      diasEvaluados[wd.key] = ev;
      if (ev.text !== "OFF") coberturaPorDia[wd.key]++;
    }

    asignaciones.push({
      staffId: emp.id,
      numEmpleado: emp.numEmpleado || "",
      nombre: emp.nombre,
      puesto: emp.puesto || "",
      etiqueta: emp.etiqueta || "Auxiliar",
      idHorario: elegido?.id || catalog[0]?.id || "SIN_ID",
      dias: diasEvaluados
    });
  }
  return { asignaciones, coberturaPorDia, warnings };
}

export function generateScheduleVariants({ staffList = [], incidencias = [], templates46h = [], salesWeek = [], weekDays = [], draftAssignments = {} }) {
  const days = weekDays.length ? weekDays : buildWeekDays("2026-12-30");
  const catalog = templates46h.length ? templates46h : buildDefaultTemplates46h();
  const incMap = indexarIncidencias(incidencias, days);
  const modes = [
    { key: "cobertura", label: "Opción A: Cobertura Operación y Servicio" },
    { key: "rotacion", label: "Opción B: Máxima Rotación de IDs" },
    { key: "borrador", label: "Opción C: Prioridad Borrador y Descansos" }
  ];
  const variants = modes.map((m) => ({
    key: m.key,
    label: m.label,
    weekDays: days,
    ...buildSingleCombination({ staffList, incMap, catalog, salesWeek, days, draftAssignments, mode: m.key, usedIds: new Set() })
  }));
  return { variants, activeIndex: 0, ...variants[0] };
}
