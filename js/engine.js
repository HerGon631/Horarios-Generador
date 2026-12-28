import { evaluateShiftDuration, buildDefaultTemplates46h, getTotalHours, normalizeShiftText } from "./templates-46h.js";
import { filtrarIncidenciasActivas } from "./incidencias.js";

export const ETIQUETA_ORDER = ["Administrativo", "Auxiliar", "Capacitación", "Apoyo"];
const DAY_KEYS_BY_JS = ["DOMINGO", "LUNES", "MARTES", "MIERCOLES", "JUEVES", "VIERNES", "SABADO"];
const DAY_SHORT_BY_KEY = {
  DOMINGO: "Dom",
  LUNES: "Lun",
  MARTES: "Mar",
  MIERCOLES: "Mié",
  JUEVES: "Jue",
  VIERNES: "Vie",
  SABADO: "Sáb"
};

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

export function computeWorkloadScores(salesWeek = []) {
  const maxImp = Math.max(1, ...salesWeek.map((d) => Number(d.importe || 0)));
  const maxUni = Math.max(1, ...salesWeek.map((d) => Number(d.unidades || 0)));
  const maxPed = Math.max(1, ...salesWeek.map((d) => Number(d.pedidos || 0)));

  const raw = salesWeek.map((d) => {
    const picoCount = String(d.horasPico || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean).length;
    const score =
      (Number(d.importe || 0) / maxImp) * 0.45 +
      (Number(d.unidades || 0) / maxUni) * 0.2 +
      (Number(d.pedidos || 0) / maxPed) * 0.25 +
      Math.min(picoCount, 4) * 0.025;
    return { dia: d.dia, score };
  });

  const total = raw.reduce((a, b) => a + b.score, 0) || 1;
  return Object.fromEntries(raw.map((r) => [r.dia, Number(((r.score / total) * 100).toFixed(1))]));
}

function toMinutes(hhmm) {
  if (!hhmm || !hhmm.includes(":")) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

function coversWindow(shiftStr, startHHMM, endHHMM) {
  const norm = normalizeShiftText(shiftStr);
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

export function findBestTemplateForManualDraft(manualDays = {}, catalog = []) {
  if (!catalog.length) return null;
  const entries = Object.entries(manualDays).filter(([, v]) => String(v || "").trim() !== "");
  if (!entries.length) return catalog[0];

  let best = catalog[0];
  let bestScore = -Infinity;

  for (const tpl of catalog) {
    let score = 0;
    for (const [dayKey, rawVal] of entries) {
      const desired = normalizeShiftText(rawVal);
      const tplVal = normalizeShiftText(tpl.dias?.[dayKey] || "OFF");
      const desOff = desired === "OFF";
      const tplOff = tplVal === "OFF";
      if (desOff === tplOff) score += 20;
      if (desired === tplVal) score += 50;
      else if (!desOff && !tplOff) {
        const dStart = toMinutes(desired.split("-")[0]) ?? 0;
        const tStart = toMinutes(tplVal.split("-")[0]) ?? 0;
        score += Math.max(0, 25 - Math.abs(dStart - tStart) / 15);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = tpl;
    }
  }
  return best;
}

// Compatibilidad estable hacia atrás para llamadas heredadas por ID o borrador
export function findSimilarTemplate(desiredId = "", desiredDays = {}, catalog = []) {
  if (!catalog.length) return null;
  if (desiredDays && Object.values(desiredDays).some((v) => String(v || "").trim() !== "")) {
    return findBestTemplateForManualDraft(desiredDays, catalog);
  }
  const exact = catalog.find((t) => t.id === desiredId);
  if (exact) return exact;
  const needle = String(desiredId || "").trim().toLowerCase();
  if (needle) {
    const partial = catalog.find((t) => String(t.id || "").toLowerCase().includes(needle));
    if (partial) return partial;
  }
  return catalog[0];
}

function indexarIncidencias(incidencias, weekDays) {
  const activas = filtrarIncidenciasActivas(incidencias);
  const porStaff = new Map();
  for (const inc of activas) {
    if (!porStaff.has(inc.staffId)) {
      porStaff.set(inc.staffId, {
        incapacidadDias: new Set(),
        vacacionesDias: new Set(),
        solicitudDescanso: new Set()
      });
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

function buildSingleCombination({
  staffList,
  incMap,
  catalog,
  salesWeek,
  workloadByDay,
  days,
  draftAssignments,
  mode
}) {
  const salesByDay = Object.fromEntries(salesWeek.map((d) => [d.dia, d]));
  const usedIds = new Set();
  const asignaciones = [];
  const coberturaPorDia = Object.fromEntries(days.map((d) => [d.key, 0]));
  const warnings = [];

  for (const emp of staffList) {
    if (emp.activo === false) continue;
    const inc = incMap.get(emp.id) || {
      incapacidadDias: new Set(),
      vacacionesDias: new Set(),
      solicitudDescanso: new Set()
    };
    const rawDraft = draftAssignments?.[emp.id] || null;
    const manualDays = rawDraft?.dias && typeof rawDraft.dias === "object" ? rawDraft.dias : rawDraft;
    const hasManualEntries =
      manualDays && Object.values(manualDays).some((v) => String(v || "").trim() !== "");

    let elegido = null;
    if (hasManualEntries) {
      elegido = findBestTemplateForManualDraft(manualDays, catalog);
      warnings.push(`${emp.nombre}: borrador manual emparejado con ID "${elegido?.id || "SIN_ID"}".`);
    } else {
      const ranked = [...catalog].sort((a, b) => {
        const score = (tpl) => {
          let s = 0;
          if (usedIds.has(tpl.id)) s -= mode === "rotacion" ? 140 : 30;
          for (const wd of days) {
            const shift = normalizeShiftText(tpl.dias?.[wd.key] || "OFF");
            const isOff = shift === "OFF";
            const sale = salesByDay[wd.key] || {};
            const carga = Number(workloadByDay[wd.key] || 0);
            if (isOff) {
              if (emp.defaultOffDay && wd.key === emp.defaultOffDay) s += 180;
              if (inc.solicitudDescanso.has(wd.key)) s += 100;
              s -= carga * 2;
            } else {
              if (coversWindow(shift, sale.operacionInicio, sale.operacionFin)) s += 35 + carga * 0.5;
              if (coversWindow(shift, sale.servicioInicio, sale.servicioFin)) s += 35 + carga * 0.5;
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
      const manualVal = hasManualEntries ? String(manualDays[wd.key] || "").trim() : "";
      const rawShift = manualVal || elegido?.dias?.[wd.key] || "OFF";
      const esOff = normalizeShiftText(rawShift) === "OFF";

      if (inc.incapacidadDias.has(wd.key)) {
        diasEvaluados[wd.key] = { text: "INC", flag: "neutral" };
        continue;
      }
      if (inc.vacacionesDias.has(wd.key)) {
        diasEvaluados[wd.key] = esOff ? { text: "OFF", flag: "off" } : { text: "VAC", flag: "neutral" };
        continue;
      }
      const ev = evaluateShiftDuration(rawShift, elegido?.descripcion || "");
      diasEvaluados[wd.key] = { ...ev, colorOverride: elegido?.colorOverride || "" };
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

export function generateScheduleVariants({
  staffList = [],
  incidencias = [],
  templates46h = [],
  salesWeek = [],
  weekDays = [],
  draftAssignments = {}
}) {
  const days = weekDays.length ? weekDays : buildWeekDays("2026-12-30");
  const catalog = templates46h.length ? templates46h : buildDefaultTemplates46h();
  const incMap = indexarIncidencias(incidencias, days);
  const workloadByDay = computeWorkloadScores(salesWeek);

  const modes = [
    { key: "cobertura", label: "Opción A: Carga de Trabajo (Operación/Servicio)" },
    { key: "rotacion", label: "Opción B: Máxima Rotación de IDs" },
    { key: "borrador", label: "Opción C: Prioridad Borrador Manual" }
  ];

  const variants = modes.map((m) => ({
    key: m.key,
    label: m.label,
    weekDays: days,
    ...buildSingleCombination({
      staffList,
      incMap,
      catalog,
      salesWeek,
      workloadByDay,
      days,
      draftAssignments,
      mode: m.key
    })
  }));

  return { variants, activeIndex: 0, workloadByDay, ...variants[0] };
}
