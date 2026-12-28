import { evaluateShiftDuration, buildDefaultTemplates46h, getTotalHours, normalizeShiftText } from "./templates-46h.js";
import { filtrarIncidenciasActivas } from "./incidencias.js";

export const ETIQUETA_ORDER = ["Administrativo", "Auxiliar", "Capacitación", "Apoyo"];
const DAY_KEYS_BY_JS = ["DOMINGO", "LUNES", "MARTES", "MIERCOLES", "JUEVES", "VIERNES", "SABADO"];
const DAY_SHORT_BY_KEY = {
  DOMINGO: "Dom", LUNES: "Lun", MARTES: "Mar", MIERCOLES: "Mié",
  JUEVES: "Jue", VIERNES: "Vie", SABADO: "Sáb"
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
    const picoCount = String(d.horasPico || "").split(",").map((s) => s.trim()).filter(Boolean).length;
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

export function extractStartSlots(catalog = []) {
  const slots = new Set();
  for (const tpl of catalog) {
    for (const v of Object.values(tpl.dias || {})) {
      const norm = normalizeShiftText(v);
      const m = norm.match(/^(\d{2}:\d{2})-\d{2}:\d{2}$/);
      if (m) slots.add(m[1]);
    }
  }
  return Array.from(slots).sort();
}

function toMinutes(hhmm) {
  if (!hhmm || !hhmm.includes(":")) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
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
      if ((desired === "OFF") === (tplVal === "OFF")) score += 20;
      if (desired === tplVal) score += 50;
      else if (desired !== "OFF" && tplVal !== "OFF") {
        const dStart = toMinutes(desired.split("-")[0]) ?? 0;
        const tStart = toMinutes(tplVal.split("-")[0]) ?? 0;
        score += Math.max(0, 25 - Math.abs(dStart - tStart) / 15);
      }
    }
    if (score > bestScore) { bestScore = score; best = tpl; }
  }
  return best;
}

export function findSimilarTemplate(desiredId = "", desiredDays = {}, catalog = []) {
  if (!catalog.length) return null;
  if (desiredDays && Object.values(desiredDays).some((v) => String(v || "").trim() !== "")) {
    return findBestTemplateForManualDraft(desiredDays, catalog);
  }
  return catalog.find((t) => t.id === desiredId) || catalog[0];
}

function indexarIncidencias(incidencias, weekDays, staffList) {
  const activas = filtrarIncidenciasActivas(incidencias);
  const staffMap = new Map(staffList.map((s) => [s.id, s]));
  const porStaff = new Map();

  for (const inc of activas) {
    if (!porStaff.has(inc.staffId)) {
      porStaff.set(inc.staffId, {
        incapacidadDias: new Set(),
        vacacionesDias: new Set(),
        solicitudDescanso: new Set(),
        extraOffDays: 0
      });
    }
    const bucket = porStaff.get(inc.staffId);
    const emp = staffMap.get(inc.staffId);
    const offKey = emp?.defaultOffDay || "";

    const start = new Date(`${inc.fechaInicio}T12:00:00`);
    const end = new Date(`${inc.fechaFin || inc.fechaInicio}T12:00:00`);
    const cruzadaConOff = Boolean(offKey) && inc.tipo === "vacaciones" && weekDays.some(
      (wd) => wd.iso >= inc.fechaInicio && wd.iso <= (inc.fechaFin || inc.fechaInicio) && wd.key === offKey
    );

    const effectiveEnd = new Date(end);
    if (cruzadaConOff) {
      effectiveEnd.setDate(effectiveEnd.getDate() + 1);
      bucket.extraOffDays += 1;
    }
    const effEndIso = effectiveEnd.toISOString().slice(0, 10);

    for (const wd of weekDays) {
      if (wd.iso >= inc.fechaInicio && wd.iso <= effEndIso) {
        if (inc.tipo === "incapacidad") bucket.incapacidadDias.add(wd.key);
        else if (inc.tipo === "vacaciones") bucket.vacacionesDias.add(wd.key);
        else if (inc.tipo === "descanso") bucket.solicitudDescanso.add(wd.key);
      }
    }
    void start;
  }
  return porStaff;
}

function getTemplateStartSlot(tpl, days) {
  for (const wd of days) {
    const norm = normalizeShiftText(tpl.dias?.[wd.key] || "OFF");
    const m = norm.match(/^(\d{2}:\d{2})-\d{2}:\d{2}$/);
    if (m) return m[1];
  }
  return "";
}

function buildSingleCombination({
  staffList, incMap, catalog, salesWeek, workloadByDay, days, draftAssignments, distributionTargets, mode
}) {
  const salesByDay = Object.fromEntries(salesWeek.map((d) => [d.dia, d]));
  const remainingQuota = { ...(distributionTargets || {}) };
  const usedIds = new Set();
  const asignaciones = [];
  const coberturaPorDia = Object.fromEntries(days.map((d) => [d.key, 0]));
  const warnings = [];

  for (const emp of staffList) {
    if (emp.activo === false) continue;
    const inc = incMap.get(emp.id) || {
      incapacidadDias: new Set(), vacacionesDias: new Set(), solicitudDescanso: new Set(), extraOffDays: 0
    };
    if (inc.extraOffDays > 0) {
      warnings.push(`${emp.nombre}: vacaciones cruzadas con descanso (+${inc.extraOffDays} día OFF sumado).`);
    }

    const rawDraft = draftAssignments?.[emp.id] || null;
    const manualDays = rawDraft?.dias && typeof rawDraft.dias === "object" ? rawDraft.dias : rawDraft;
    const hasManualEntries = manualDays && Object.values(manualDays).some((v) => String(v || "").trim() !== "");

    let elegido = null;
    if (hasManualEntries) {
      elegido = findBestTemplateForManualDraft(manualDays, catalog);
    } else {
      const ranked = [...catalog].sort((a, b) => {
        const score = (tpl) => {
          let s = 0;
          const slot = getTemplateStartSlot(tpl, days);
          if (slot && (remainingQuota[slot] || 0) > 0) s += 300;
          if (usedIds.has(tpl.id)) s -= mode === "rotacion" ? 140 : 25;
          for (const wd of days) {
            const shift = normalizeShiftText(tpl.dias?.[wd.key] || "OFF");
            const isOff = shift === "OFF";
            const carga = Number(workloadByDay[wd.key] || 0);
            if (isOff) {
              if (emp.defaultOffDay && wd.key === emp.defaultOffDay) s += 180;
              if (inc.solicitudDescanso.has(wd.key)) s += 100;
              s -= carga * 2;
            } else {
              s += carga * 0.5;
              if (mode === "cobertura") s += getTotalHours(shift) * 2;
            }
          }
          void salesByDay;
          return s;
        };
        return score(b) - score(a);
      });
      elegido = ranked[0];
    }

    const chosenSlot = elegido ? getTemplateStartSlot(elegido, days) : "";
    if (chosenSlot && (remainingQuota[chosenSlot] || 0) > 0) {
      remainingQuota[chosenSlot] -= 1;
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
  staffList = [], incidencias = [], templates46h = [], salesWeek = [],
  weekDays = [], draftAssignments = {}, distributionTargets = {}
}) {
  const days = weekDays.length ? weekDays : buildWeekDays("2026-12-30");
  const catalog = templates46h.length ? templates46h : buildDefaultTemplates46h();
  const incMap = indexarIncidencias(incidencias, days, staffList);
  const workloadByDay = computeWorkloadScores(salesWeek);

  const modes = [
    { key: "cobertura", label: "Opción A: Distribución + Carga %" },
    { key: "rotacion", label: "Opción B: Máxima Rotación de IDs" },
    { key: "borrador", label: "Opción C: Prioridad Borrador Manual" }
  ];

  const variants = modes.map((m) => ({
    key: m.key,
    label: m.label,
    weekDays: days,
    ...buildSingleCombination({
      staffList, incMap, catalog, salesWeek, workloadByDay, days, draftAssignments, distributionTargets, mode: m.key
    })
  }));

  return { variants, activeIndex: 0, workloadByDay, ...variants[0] };
}
