import {
  evaluateShiftDuration,
  buildDefaultTemplates46h,
  getNetHours,
  is46hCapApplicable,
  normalizeShiftText
} from "./templates-46h.js";
import { filtrarIncidenciasActivas } from "./incidencias.js";

export const ETIQUETA_ORDER = ["Administrativo", "Auxiliar", "Apoyo", "Capacitación"];
const ETIQUETA_RANK = Object.fromEntries(ETIQUETA_ORDER.map((t, i) => [t, ETIQUETA_ORDER.length - i]));
const DAY_KEYS_BY_JS = ["DOMINGO", "LUNES", "MARTES", "MIERCOLES", "JUEVES", "VIERNES", "SABADO"];
export const ALL_DAYS = ["MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO", "LUNES", "MARTES"];
const DAY_SHORT_BY_KEY = {
  DOMINGO: "Dom", LUNES: "Lun", MARTES: "Mar", MIERCOLES: "Mié",
  JUEVES: "Jue", VIERNES: "Vie", SABADO: "Sáb"
};

function normalizeDayKey(raw = "") {
  const s = String(raw || "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (s.startsWith("MIE")) return "MIERCOLES";
  if (s.startsWith("JUE")) return "JUEVES";
  if (s.startsWith("VIE")) return "VIERNES";
  if (s.startsWith("SAB")) return "SABADO";
  if (s.startsWith("DOM")) return "DOMINGO";
  if (s.startsWith("LUN")) return "LUNES";
  if (s.startsWith("MAR")) return "MARTES";
  return s;
}

function toMinutes(hhmm) {
  if (!hhmm || !String(hhmm).includes(":")) return null;
  const [h, m] = String(hhmm).split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

function parseSlotRange(slotStr = "") {
  const s = String(slotStr || "").trim();
  const m = s.match(/^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/);
  if (m) return { start: m[1].padStart(5, "0"), end: m[2].padStart(5, "0") };
  return { start: s.padStart(5, "0"), end: "" };
}

function normalizeMinMaxEntry(cfg = {}) {
  const minVal = Math.max(0, Number(cfg.min ?? cfg.cantidad ?? 0));
  const rawMax = cfg.max !== undefined ? Number(cfg.max) : minVal;
  const maxVal = Math.max(minVal, Number.isFinite(rawMax) ? rawMax : minVal);
  return {
    min: minVal,
    max: maxVal,
    etiquetas: Array.isArray(cfg.etiquetas) ? [...cfg.etiquetas] : []
  };
}

/**
 * Normaliza reglas de distribución al formato semanal con mínimo y máximo:
 * { MIERCOLES: { "07:00": { min: 1, max: 2, etiquetas: [] }, ... }, ... }
 * Retrocompatible con el formato plano heredado { "07:00": { cantidad, etiquetas } }.
 */
export function normalizeDistributionRules(raw = {}) {
  const out = Object.fromEntries(ALL_DAYS.map((d) => [d, {}]));
  if (!raw || typeof raw !== "object") return out;

  const isLegacyFlat = Object.keys(raw).some((k) => /^\d{1,2}:\d{2}$/.test(k.trim()));
  if (isLegacyFlat) {
    for (const [slotRaw, cfg] of Object.entries(raw)) {
      if (!cfg || typeof cfg !== "object") continue;
      const slot = String(slotRaw).trim().padStart(5, "0");
      const entry = normalizeMinMaxEntry(cfg);
      for (const d of ALL_DAYS) {
        out[d][slot] = { ...entry, etiquetas: [...entry.etiquetas] };
      }
    }
    return out;
  }

  for (const [dayRaw, slotsObj] of Object.entries(raw)) {
    const dk = normalizeDayKey(dayRaw);
    if (!out[dk] || !slotsObj || typeof slotsObj !== "object") continue;
    for (const [slotRaw, cfg] of Object.entries(slotsObj)) {
      if (!cfg || typeof cfg !== "object") continue;
      const slot = String(slotRaw).trim().padStart(5, "0");
      out[dk][slot] = normalizeMinMaxEntry(cfg);
    }
  }
  return out;
}

function getNormalizedTemplateDays(tpl = {}) {
  const out = {};
  const src = tpl?.dias && typeof tpl.dias === "object" ? tpl.dias : {};
  for (const [k, v] of Object.entries(src)) {
    const nk = normalizeDayKey(k);
    if (nk) out[nk] = v;
  }
  for (const d of ALL_DAYS) {
    if (!(d in out)) out[d] = "OFF";
  }
  return out;
}

function countTemplateOffDays(tpl = {}) {
  const daysMap = getNormalizedTemplateDays(tpl);
  return ALL_DAYS.reduce((acc, d) => acc + (normalizeShiftText(daysMap[d]) === "OFF" ? 1 : 0), 0);
}

function getTemplateWeeklyNetHours(tpl = {}) {
  const daysMap = getNormalizedTemplateDays(tpl);
  return Number(
    ALL_DAYS.reduce((acc, d) => acc + getNetHours(daysMap[d] || "OFF", 1), 0).toFixed(2)
  );
}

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
  const maxTp = Math.max(1, ...salesWeek.map((d) => Number(d.ticketPromedio || 0)));

  const raw = salesWeek.map((d) => {
    const picoCount = String(d.horasPico || "").split(",").map((s) => s.trim()).filter(Boolean).length;
    const score =
      (Number(d.importe || 0) / maxImp) * 0.4 +
      (Number(d.pedidos || 0) / maxPed) * 0.25 +
      (Number(d.unidades || 0) / maxUni) * 0.15 +
      (Number(d.ticketPromedio || 0) / maxTp) * 0.1 +
      Math.min(picoCount, 4) * 0.025;
    return { dia: normalizeDayKey(d.dia), score };
  });

  const total = raw.reduce((a, b) => a + b.score, 0) || 1;
  return Object.fromEntries(raw.map((r) => [r.dia, Number(((r.score / total) * 100).toFixed(1))]));
}

export function extractStartSlots(catalog = []) {
  const slots = new Set();
  for (const tpl of catalog) {
    const daysMap = getNormalizedTemplateDays(tpl);
    for (const v of Object.values(daysMap)) {
      const norm = normalizeShiftText(v);
      const m = norm.match(/^(\d{1,2}:\d{2})-\d{1,2}:\d{2}$/);
      if (m) slots.add(m[1].padStart(5, "0"));
    }
  }
  return Array.from(slots).sort();
}

export function findBestTemplateForManualDraft(manualDays = {}, catalog = []) {
  if (!catalog.length) return { template: null, exact: false, maxDiffMin: 0 };
  const normalizedManual = {};
  for (const [k, v] of Object.entries(manualDays || {})) {
    const nk = normalizeDayKey(k);
    if (nk && String(v || "").trim() !== "") normalizedManual[nk] = v;
  }
  const entries = Object.entries(normalizedManual);
  if (!entries.length) return { template: catalog[0], exact: false, maxDiffMin: 0 };

  let best = catalog[0];
  let bestScore = -Infinity;
  let bestMaxDiff = 0;
  let bestExact = false;

  for (const tpl of catalog) {
    const tplDays = getNormalizedTemplateDays(tpl);
    let score = 0;
    let maxDiff = 0;
    let exact = true;

    for (const [dayKey, rawVal] of entries) {
      const desired = normalizeShiftText(rawVal);
      const tplVal = normalizeShiftText(tplDays[dayKey] || "OFF");
      if ((desired === "OFF") === (tplVal === "OFF")) score += 25;
      if (desired === tplVal) {
        score += 75;
      } else {
        exact = false;
        if (desired !== "OFF" && tplVal !== "OFF") {
          const [dS, dE] = desired.split("-").map(toMinutes);
          const [tS, tE] = tplVal.split("-").map(toMinutes);
          const diffS = dS !== null && tS !== null ? Math.abs(dS - tS) : 120;
          const diffE = dE !== null && tE !== null ? Math.abs(dE - tE) : 120;
          maxDiff = Math.max(maxDiff, diffS, diffE);
          score += Math.max(0, 40 - diffS / 8);
          score += Math.max(0, 25 - diffE / 12);
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = tpl;
      bestMaxDiff = maxDiff;
      bestExact = exact;
    }
  }
  return { template: best, exact: bestExact, maxDiffMin: bestMaxDiff };
}

export const findSimilarTemplate = (manualDays, catalog) =>
  findBestTemplateForManualDraft(manualDays, catalog).template;

function getShiftStartSlot(shiftRaw) {
  const norm = normalizeShiftText(shiftRaw);
  const m = norm.match(/^(\d{1,2}:\d{2})-\d{1,2}:\d{2}$/);
  return m ? m[1].padStart(5, "0") : "";
}

function getWindowWeightForSlot(slot, daySales = {}) {
  const sm = toMinutes(parseSlotRange(slot).start);
  if (sm === null) return 0;

  const opS = toMinutes(daySales.operacionInicio);
  const opE = toMinutes(daySales.operacionFin);
  const svS = toMinutes(daySales.servicioInicio);
  const svE = toMinutes(daySales.servicioFin);
  const tiS = toMinutes(daySales.tiendaInicio);
  const tiE = toMinutes(daySales.tiendaFin);

  let w = 0;
  if (opS !== null && opE !== null && sm >= opS && sm <= opE) w += 3;
  if (svS !== null && svE !== null && sm >= svS && sm <= svE) w += 3;
  if (tiS !== null && tiE !== null && sm >= tiS && sm <= tiE) w += 1;
  return w;
}

function indexarIncidencias(incidencias, weekDays, staffList) {
  const activas = filtrarIncidenciasActivas(incidencias || []);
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
    const offKey = normalizeDayKey(emp?.defaultOffDay || "");
    const endIso = inc.fechaFin || inc.fechaInicio;

    const cruzada = Boolean(offKey) && (inc.tipo === "vacaciones" || inc.tipo === "incapacidad") &&
      weekDays.some((wd) => wd.iso >= inc.fechaInicio && wd.iso <= endIso && wd.key === offKey);

    const effEnd = new Date(`${endIso}T12:00:00`);
    if (cruzada) {
      effEnd.setDate(effEnd.getDate() + 1);
      bucket.extraOffDays += 1;
    }
    const effIso = effEnd.toISOString().slice(0, 10);

    for (const wd of weekDays) {
      if (wd.iso >= inc.fechaInicio && wd.iso <= effIso) {
        if (inc.tipo === "incapacidad") bucket.incapacidadDias.add(wd.key);
        else if (inc.tipo === "vacaciones") bucket.vacacionesDias.add(wd.key);
        else if (inc.tipo === "descanso") bucket.solicitudDescanso.add(wd.key);
      }
    }
  }
  return porStaff;
}

/**
 * FASE 1 — Distribución y Esqueleto Operativo (sin asignar nombres aún).
 */
export function buildOperationalSkeleton({
  staffList = [],
  incidencias = [],
  salesWeek = [],
  weekDays = [],
  distributionRules = {},
  draftAssignments = {}
}) {
  const days = weekDays.length ? weekDays : buildWeekDays();
  const workloadByDay = computeWorkloadScores(salesWeek);
  const rulesByDay = normalizeDistributionRules(distributionRules);
  const incMap = indexarIncidencias(incidencias, days, staffList);
  const salesByDay = Object.fromEntries(salesWeek.map((s) => [normalizeDayKey(s.dia), s]));
  const activeStaff = staffList.filter((e) => e.activo !== false);

  const skeletonByDay = {};
  const capacityByDay = {};

  for (const wd of days) {
    let fixedOff = 0;
    let incOff = 0;
    for (const emp of activeStaff) {
      const inc = incMap.get(emp.id);
      const isInc = inc?.incapacidadDias.has(wd.key) || inc?.vacacionesDias.has(wd.key) || inc?.solicitudDescanso.has(wd.key);
      if (isInc) incOff++;
      else if (normalizeDayKey(emp.defaultOffDay || "") === wd.key) fixedOff++;
    }

    const totalOff = incOff + fixedOff;
    capacityByDay[wd.key] = {
      active: activeStaff.length,
      off: totalOff,
      available: Math.max(0, activeStaff.length - totalOff)
    };

    const loadFactor = Number(workloadByDay[wd.key] || 0);
    const dayCfg = rulesByDay[wd.key] || {};
    const slotNeeds = {};

    for (const [slot, cfg] of Object.entries(dayCfg)) {
      const w = getWindowWeightForSlot(slot, salesByDay[wd.key]);
      if (cfg.min === 0 && cfg.max === 0) continue;
      const suggestedMax = cfg.max > cfg.min && loadFactor >= 15 ? cfg.max : cfg.min;
      slotNeeds[slot] = {
        min: cfg.min,
        max: cfg.max,
        target: suggestedMax,
        etiquetas: cfg.etiquetas || [],
        windowWeight: w
      };
    }

    // Incorporar anclas del borrador manual en el esqueleto
    for (const rawDraft of Object.values(draftAssignments || {})) {
      const rawDays = rawDraft?.dias && typeof rawDraft.dias === "object" ? rawDraft.dias : rawDraft;
      const val = rawDays?.[wd.key];
      const slot = getShiftStartSlot(val);
      if (slot && !slotNeeds[slot]) {
        slotNeeds[slot] = { min: 1, max: 1, target: 1, etiquetas: [], windowWeight: getWindowWeightForSlot(slot, salesByDay[wd.key]) };
      }
    }

    skeletonByDay[wd.key] = { workload: loadFactor, slots: slotNeeds };
  }

  return { days, workloadByDay, rulesByDay, incMap, skeletonByDay, capacityByDay, activeStaff, salesByDay };
}

function buildEvaluatedDays(tpl, manualDays, hasManual, inc, days) {
  const tplDays = getNormalizedTemplateDays(tpl);
  const diasEvaluados = {};
  for (const wd of days) {
    const manualVal = hasManual ? String(manualDays?.[wd.key] || "").trim() : "";
    const rawShift = manualVal || tplDays[wd.key] || "OFF";
    const esOff = normalizeShiftText(rawShift) === "OFF";

    if (inc.incapacidadDias.has(wd.key)) {
      diasEvaluados[wd.key] = { text: "INC", flag: "neutral", grossHours: 0, netHours: 0 };
      continue;
    }
    if (inc.vacacionesDias.has(wd.key)) {
      diasEvaluados[wd.key] = esOff
        ? { text: "OFF", flag: "off", grossHours: 0, netHours: 0 }
        : { text: "VAC", flag: "neutral", grossHours: 0, netHours: 0 };
      continue;
    }
    const ev = evaluateShiftDuration(rawShift, tpl?.descripcion || "", tpl?.id || "");
    diasEvaluados[wd.key] = { ...ev, colorOverride: tpl?.colorOverride || "" };
  }
  return diasEvaluados;
}

/**
 * FASE 2 — Mapeo y Ajuste por Catálogo de IDs de RH.
 */
export function generateScheduleProposal({
  staffList = [],
  incidencias = [],
  templates46h = [],
  salesWeek = [],
  weekDays = [],
  draftAssignments = {},
  distributionRules = {},
  yellowMaxConfig = { maxPerDay: 0, tolerance: 1 },
  seed = 0
}) {
  const catalog = templates46h.length ? templates46h : buildDefaultTemplates46h();
  const skeleton = buildOperationalSkeleton({
    staffList, incidencias, salesWeek, weekDays, distributionRules, draftAssignments
  });
  const { days, workloadByDay, rulesByDay, incMap, skeletonByDay, capacityByDay, activeStaff } = skeleton;

  const maxYellow = Math.max(0, Number(yellowMaxConfig?.maxPerDay ?? 0));
  const tolerance = Math.max(0, Number(yellowMaxConfig?.tolerance ?? 1));

  const countByDaySlot = Object.fromEntries(days.map((d) => [d.key, {}]));
  const adminCountByDaySlot = Object.fromEntries(days.map((d) => [d.key, {}]));
  const yellowCountByDay = Object.fromEntries(days.map((d) => [d.key, 0]));

  const orderedStaff = [...activeStaff].sort((a, b) => (ETIQUETA_RANK[b.etiqueta] || 0) - (ETIQUETA_RANK[a.etiqueta] || 0));
  const rotatedStaff = orderedStaff.length
    ? orderedStaff.map((_, idx) => orderedStaff[(idx + seed) % orderedStaff.length])
    : [];

  const warnings = [];
  const usedIds = new Set();

  const addCounts = (emp, tpl, manualDays, hasManual, delta) => {
    const tplDays = getNormalizedTemplateDays(tpl);
    for (const wd of days) {
      const manualVal = hasManual ? String(manualDays?.[wd.key] || "").trim() : "";
      const rawShift = manualVal || tplDays[wd.key] || "OFF";
      const slot = getShiftStartSlot(rawShift);
      if (slot) {
        countByDaySlot[wd.key][slot] = Math.max(0, (countByDaySlot[wd.key][slot] || 0) + delta);
        if (emp.etiqueta === "Administrativo") {
          adminCountByDaySlot[wd.key][slot] = Math.max(0, (adminCountByDaySlot[wd.key][slot] || 0) + delta);
        }
      }
      const ev = evaluateShiftDuration(rawShift, tpl?.descripcion || "", tpl?.id || "");
      if (ev.flag === "under") {
        yellowCountByDay[wd.key] = Math.max(0, (yellowCountByDay[wd.key] || 0) + delta);
      }
    }
  };

  const rows = rotatedStaff.map((emp, empIdx) => {
    const inc = incMap.get(emp.id) || {
      incapacidadDias: new Set(), vacacionesDias: new Set(), solicitudDescanso: new Set(), extraOffDays: 0
    };
    if (inc.extraOffDays > 0) {
      warnings.push(`${emp.nombre}: incidencia cruzada con descanso fijo (+${inc.extraOffDays} día protegido).`);
    }

    const rawDraft = draftAssignments?.[emp.id] || null;
    const rawDays = rawDraft?.dias && typeof rawDraft.dias === "object" ? rawDraft.dias : rawDraft;
    const manualDays = {};
    if (rawDays && typeof rawDays === "object") {
      for (const [k, v] of Object.entries(rawDays)) {
        const nk = normalizeDayKey(k);
        if (nk && String(v || "").trim() !== "") manualDays[nk] = String(v).trim();
      }
    }
    const hasManual = Object.keys(manualDays).length > 0;
    const allowedOffDays = 1 + inc.incapacidadDias.size + inc.vacacionesDias.size + inc.solicitudDescanso.size;
    const defaultOff = normalizeDayKey(emp.defaultOffDay || "");

    let elegido = catalog[0];
    let motivoAjuste = "Asignación automática por cobertura y carga";

    if (hasManual) {
      const match = findBestTemplateForManualDraft(manualDays, catalog);
      elegido = match.template || catalog[0];
      if (match.exact) {
        motivoAjuste = `Borrador-ancla exacto → ID ${elegido?.id || "SIN_ID"}`;
      } else if (match.maxDiffMin <= 60) {
        motivoAjuste = `Borrador-ancla ajustado (±1h) → ID ${elegido?.id || "SIN_ID"}`;
        warnings.push(`${emp.nombre}: ajuste controlado de ±1h aplicado para ID ${elegido?.id}.`);
      } else {
        motivoAjuste = `Borrador-ancla aproximado → ID ${elegido?.id || "SIN_ID"}`;
        warnings.push(`${emp.nombre}: sin match exacto en catálogo (desfase ${Math.round(match.maxDiffMin)} min).`);
      }
    } else {
      let bestScore = -Infinity;
      for (let i = 0; i < catalog.length; i++) {
        const tpl = catalog[i];
        const tplDays = getNormalizedTemplateDays(tpl);
        const cap46 = is46hCapApplicable(tpl.descripcion, tpl.id);
        const netWeekly = getTemplateWeeklyNetHours(tpl);
        let s = 0;

        // (a) Descanso fijo del colaborador y cantidad de descansos
        const tplOffCount = countTemplateOffDays(tpl);
        if (defaultOff) {
          if (normalizeShiftText(tplDays[defaultOff]) === "OFF") s += 440;
          else s -= 280;
        }
        if (tplOffCount > allowedOffDays) s -= (tplOffCount - allowedOffDays) * 320;
        else if (tplOffCount === allowedOffDays) s += 160;

        // Tope 46 h netas solo en Diurno / Diurno-Mixto
        if (cap46) {
          if (netWeekly <= 46) s += 110;
          else s -= (netWeekly - 46) * 80;
        }

        // (b) Cobertura Mín/Máx por franja, etiquetas y peso de ventanas
        for (const wd of days) {
          const slot = getShiftStartSlot(tplDays[wd.key]);
          if (!slot) continue;
          const need = skeletonByDay[wd.key]?.slots?.[slot];
          if (!need) continue;

          const cur = countByDaySlot[wd.key]?.[slot] || 0;
          const adminCur = adminCountByDaySlot[wd.key]?.[slot] || 0;
          const allowedTags = Array.isArray(need.etiquetas) ? need.etiquetas : [];
          const tagOk = !allowedTags.length || allowedTags.includes(emp.etiqueta);

          if (cur < need.min) s += 380 * (need.min - cur);
          else if (cur < need.max) s += 140;
          else s -= 180;

          s += need.windowWeight * 22;
          if (emp.etiqueta === "Administrativo" && adminCur === 0) s += 200;
          if (tagOk) s += 90;
          else s -= 110;

          // Evitar apilar reducciones (amarillos) en un mismo día
          const ev = evaluateShiftDuration(tplDays[wd.key], tpl.descripcion, tpl.id);
          if (ev.flag === "under" && maxYellow > 0 && (yellowCountByDay[wd.key] || 0) >= maxYellow + tolerance) {
            s -= 260;
          }
        }

        // (c) Carga de trabajo diaria
        for (const wd of days) {
          const sh = normalizeShiftText(tplDays[wd.key] || "OFF");
          const load = Number(workloadByDay[wd.key] || 0);
          if (sh !== "OFF") s += load * 1.3;
          else if (load > 16) s -= load * 0.9;
        }

        if (usedIds.has(tpl.id)) s -= 30;
        s += ((i * 13 + empIdx * 7 + seed * 19) % 11);

        if (s > bestScore) {
          bestScore = s;
          elegido = tpl;
        }
      }
      if (defaultOff && normalizeShiftText(getNormalizedTemplateDays(elegido)[defaultOff]) === "OFF") {
        motivoAjuste = `Descanso fijo respetado (${defaultOff}) · ID ${elegido?.id}`;
      }
    }

    if (elegido?.id) usedIds.add(elegido.id);
    addCounts(emp, elegido, manualDays, hasManual, +1);
    return { emp, inc, manualDays, hasManual, tpl: elegido, motivoAjuste };
  });

  const coberturaPorDia = Object.fromEntries(days.map((d) => [d.key, 0]));
  const yellowDaysUsed = new Set();

  const asignaciones = rows.map(({ emp, inc, manualDays, hasManual, tpl, motivoAjuste }) => {
    const diasEvaluados = buildEvaluatedDays(tpl, manualDays, hasManual, inc, days);
    let horasNetasSemana = 0;
    let hasUnder = false;
    let hasOver = false;

    for (const wd of days) {
      const cell = diasEvaluados[wd.key];
      if (cell && cell.text !== "OFF") {
        coberturaPorDia[wd.key]++;
        horasNetasSemana += Number(cell.netHours || 0);
      }
      if (cell?.flag === "under") {
        hasUnder = true;
        yellowDaysUsed.add(wd.label);
      }
      if (cell?.flag === "over") hasOver = true;
    }

    return {
      staffId: emp.id,
      numEmpleado: emp.numEmpleado || "",
      nombre: emp.nombre,
      puesto: emp.puesto || "",
      etiqueta: emp.etiqueta || "Auxiliar",
      idHorario: tpl?.id || "SIN_ID",
      motivoAjuste,
      horasNetasSemana: Number(horasNetasSemana.toFixed(2)),
      semaforo: hasOver ? "red" : hasUnder ? "yellow" : "ok",
      dias: diasEvaluados
    };
  });

  for (const wd of days) {
    const cap = capacityByDay[wd.key];
    warnings.push(`Capacidad ${wd.label}: ${cap.available} disp. (${cap.active} activos - ${cap.off} OFF/inc) · cubiertos ${coberturaPorDia[wd.key]}.`);
    for (const [slot, cfg] of Object.entries(rulesByDay[wd.key] || {})) {
      if (cfg.min === 0 && cfg.max === 0) continue;
      const cur = countByDaySlot[wd.key]?.[slot] || 0;
      if (cur < cfg.min) {
        warnings.push(`Bajo mínimo (${cur}/${cfg.min}–${cfg.max}) en ${wd.label} ${slot}.`);
      } else if (cur > cfg.max) {
        warnings.push(`Sobre máximo (${cur}/${cfg.min}–${cfg.max}) en ${wd.label} ${slot}.`);
      }
    }
  }

  if (maxYellow > 0) {
    warnings.push(`Límite <9h: máx ${maxYellow}/día (+${tolerance}). Días usados: ${Array.from(yellowDaysUsed).join(", ") || "ninguno"}.`);
  }

  return { asignaciones, coberturaPorDia, warnings, weekDays: days, workloadByDay, capacityByDay };
}

export function generateScheduleVariants(params) {
  const proposal = generateScheduleProposal({ ...params, seed: params.seed || 0 });
  return { variants: [proposal], activeIndex: 0, ...proposal };
}
