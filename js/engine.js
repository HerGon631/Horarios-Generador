import { evaluateShiftDuration, buildDefaultTemplates46h, getTotalHours, normalizeShiftText } from "./templates-46h.js";
import { filtrarIncidenciasActivas } from "./incidencias.js";

export const ETIQUETA_ORDER = ["Administrativo", "Auxiliar", "Apoyo", "Capacitación"];
const ETIQUETA_RANK = Object.fromEntries(ETIQUETA_ORDER.map((t, i) => [t, ETIQUETA_ORDER.length - i]));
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
      if ((desired === "OFF") === (tplVal === "OFF")) score += 25;
      if (desired === tplVal) score += 65;
      else if (desired !== "OFF" && tplVal !== "OFF") {
        const [dS, dE] = desired.split("-").map(toMinutes);
        const [tS, tE] = tplVal.split("-").map(toMinutes);
        if (dS !== null && tS !== null) score += Math.max(0, 35 - Math.abs(dS - tS) / 10);
        if (dE !== null && tE !== null) score += Math.max(0, 20 - Math.abs(dE - tE) / 15);
      }
    }
    if (score > bestScore) { bestScore = score; best = tpl; }
  }
  return best;
}

export const findSimilarTemplate = findBestTemplateForManualDraft;

function coversPeakRanges(tpl, days, salesByDay) {
  let hits = 0;
  for (const wd of days) {
    const shift = normalizeShiftText(tpl.dias?.[wd.key] || "OFF");
    if (shift === "OFF") continue;
    const m = shift.match(/^(\d{2}:\d{2})-(\d{2}:\d{2})$/);
    if (!m) continue;
    const sStart = toMinutes(m[1]);
    let sEnd = toMinutes(m[2]);
    if (sEnd <= sStart) sEnd += 1440;
    const picos = String(salesByDay[wd.key]?.horasPico || "").split(",").map((x) => x.trim()).filter(Boolean);
    for (const lap of picos) {
      const [a, b] = lap.split("-");
      const pStart = toMinutes(`${a}:00`);
      let pEnd = toMinutes(`${b}:00`);
      if (pStart === null || pEnd === null) continue;
      if (pEnd <= pStart) pEnd += 1440;
      if (sStart <= pStart && sEnd >= pEnd) hits += 1;
    }
  }
  return hits;
}

function getTemplateStartSlot(tpl, days) {
  for (const wd of days) {
    const norm = normalizeShiftText(tpl.dias?.[wd.key] || "OFF");
    const m = norm.match(/^(\d{2}:\d{2})-\d{2}:\d{2}$/);
    if (m) return m[1];
  }
  return "";
}

function indexarIncidencias(incidencias, weekDays, staffList) {
  const activas = filtrarIncidenciasActivas(incidencias);
  const staffMap = new Map(staffList.map((s) => [s.id, s]));
  const porStaff = new Map();

  for (const inc of activas) {
    if (!porStaff.has(inc.staffId)) {
      porStaff.set(inc.staffId, {
        incapacidadDias: new Set(), vacacionesDias: new Set(), solicitudDescanso: new Set(), extraOffDays: 0
      });
    }
    const bucket = porStaff.get(inc.staffId);
    const emp = staffMap.get(inc.staffId);
    const offKey = emp?.defaultOffDay || "";
    const end = new Date(`${inc.fechaFin || inc.fechaInicio}T12:00:00`);
    const cruzada = Boolean(offKey) && inc.tipo === "vacaciones" && weekDays.some(
      (wd) => wd.iso >= inc.fechaInicio && wd.iso <= (inc.fechaFin || inc.fechaInicio) && wd.key === offKey
    );
    const effEnd = new Date(end);
    if (cruzada) { effEnd.setDate(effEnd.getDate() + 1); bucket.extraOffDays += 1; }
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

function highestSelectedTagRank(etiquetas = []) {
  if (!Array.isArray(etiquetas) || !etiquetas.length) return 0;
  return Math.max(...etiquetas.map((t) => ETIQUETA_RANK[t] || 0));
}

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
  const days = weekDays.length ? weekDays : buildWeekDays("2027-01-06");
  const catalog = templates46h.length ? templates46h : buildDefaultTemplates46h();
  const salesByDay = Object.fromEntries(salesWeek.map((d) => [d.dia, d]));
  const workloadByDay = computeWorkloadScores(salesWeek);
  const incMap = indexarIncidencias(incidencias, days, staffList);

  const maxYellow = Math.max(0, Number(yellowMaxConfig?.maxPerDay ?? 0));
  const tolerance = Math.max(0, Number(yellowMaxConfig?.tolerance ?? 1));
  const hardCapYellow = maxYellow + tolerance;
  const yellowCountByDay = Object.fromEntries(days.map((d) => [d.key, 0]));
  const yellowDaysUsed = new Set();

  const remainingQuota = {};
  for (const [slot, cfg] of Object.entries(distributionRules || {})) {
    const qty = Number(cfg?.cantidad ?? 0);
    if (qty > 0) remainingQuota[slot] = qty;
  }

  const usedIds = new Set();
  const asignaciones = [];
  const coberturaPorDia = Object.fromEntries(days.map((d) => [d.key, 0]));
  const warnings = [];

  // Orden jerárquico fijo + rotación por seed dentro de la misma jerarquía
  const activeStaff = staffList.filter((e) => e.activo !== false);
  const orderedStaff = [...activeStaff].sort((a, b) => {
    const diff = (ETIQUETA_RANK[b.etiqueta] || 0) - (ETIQUETA_RANK[a.etiqueta] || 0);
    if (diff !== 0) return diff;
    return 0;
  });
  const rotatedStaff = orderedStaff.length
    ? orderedStaff.map((_, idx) => orderedStaff[(idx + seed) % orderedStaff.length])
    : [];

  for (const emp of rotatedStaff) {
    const inc = incMap.get(emp.id) || {
      incapacidadDias: new Set(), vacacionesDias: new Set(), solicitudDescanso: new Set(), extraOffDays: 0
    };
    if (inc.extraOffDays > 0) {
      warnings.push(`${emp.nombre}: vacaciones + descanso OFF (+${inc.extraOffDays} día).`);
    }

    const rawDraft = draftAssignments?.[emp.id] || null;
    const manualDays = rawDraft?.dias && typeof rawDraft.dias === "object" ? rawDraft.dias : rawDraft;
    const hasManual = manualDays && Object.values(manualDays).some((v) => String(v || "").trim() !== "");

    let elegido = null;
    if (hasManual) {
      // Nunca plasma el texto crudo del borrador: resuelve el ID similar más cercano
      elegido = findBestTemplateForManualDraft(manualDays, catalog);
      warnings.push(`${emp.nombre}: borrador resuelto a ID ${elegido?.id || "SIN_ID"}.`);
    } else {
      const ranked = [...catalog].sort((a, b) => {
        const score = (tpl, idx) => {
          let s = 0;
          const slot = getTemplateStartSlot(tpl, days);
          const rule = distributionRules?.[slot];
          const allowedTags = Array.isArray(rule?.etiquetas) ? rule.etiquetas : [];
          const ruleRank = highestSelectedTagRank(allowedTags);
          const empRank = ETIQUETA_RANK[emp.etiqueta] || 0;

          if (slot && (remainingQuota[slot] || 0) > 0) {
            s += 320;
            if (!allowedTags.length || allowedTags.includes(emp.etiqueta)) {
              s += 180 + empRank * 25;
            } else {
              s -= 140;
            }
          } else if (allowedTags.length && allowedTags.includes(emp.etiqueta)) {
            // Respetar etiquetas seleccionadas aunque cantidad sea 0
            s += 120 + ruleRank * 15;
          }

          s += coversPeakRanges(tpl, days, salesByDay) * 45;
          if (usedIds.has(tpl.id)) s -= 180;
          s += ((idx * 17 + seed * 31) % 29);

          for (const wd of days) {
            const shift = normalizeShiftText(tpl.dias?.[wd.key] || "OFF");
            const carga = Number(workloadByDay[wd.key] || 0);
            if (shift === "OFF") {
              if (emp.defaultOffDay && wd.key === emp.defaultOffDay) s += 140;
              if (inc.solicitudDescanso.has(wd.key)) s += 90;
              s -= carga * 1.5;
            } else {
              s += carga * 0.6 + getTotalHours(shift);
              const ev = evaluateShiftDuration(shift, tpl.descripcion || "");
              if (ev.flag === "under" && maxYellow > 0 && yellowCountByDay[wd.key] >= hardCapYellow) {
                s -= 260;
              }
            }
          }
          return s;
        };
        return score(b, catalog.indexOf(b)) - score(a, catalog.indexOf(a));
      });
      elegido = ranked[0];
    }

    const chosenSlot = elegido ? getTemplateStartSlot(elegido, days) : "";
    if (chosenSlot && (remainingQuota[chosenSlot] || 0) > 0) remainingQuota[chosenSlot] -= 1;
    if (elegido?.id) usedIds.add(elegido.id);

    const diasEvaluados = {};
    for (const wd of days) {
      const rawShift = elegido?.dias?.[wd.key] || "OFF";
      const esOff = normalizeShiftText(rawShift) === "OFF";

      if (inc.incapacidadDias.has(wd.key)) { diasEvaluados[wd.key] = { text: "INC", flag: "neutral" }; continue; }
      if (inc.vacacionesDias.has(wd.key)) { diasEvaluados[wd.key] = esOff ? { text: "OFF", flag: "off" } : { text: "VAC", flag: "neutral" }; continue; }
      const ev = evaluateShiftDuration(rawShift, elegido?.descripcion || "");
      diasEvaluados[wd.key] = { ...ev, colorOverride: elegido?.colorOverride || "" };
      if (ev.text !== "OFF") coberturaPorDia[wd.key]++;
      if (ev.flag === "under") {
        yellowCountByDay[wd.key] += 1;
        yellowDaysUsed.add(wd.label);
      }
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

  if (maxYellow > 0) {
    const overDays = days.filter((d) => yellowCountByDay[d.key] > maxYellow).map((d) => `${d.label} (${yellowCountByDay[d.key]})`);
    warnings.push(
      `Límite <9h: máx ${maxYellow}/día (tolerancia +${tolerance}). Días con <9h: ${Array.from(yellowDaysUsed).join(", ") || "ninguno"}.` +
      (overDays.length ? ` Excedidos por coincidencia: ${overDays.join(", ")}.` : "")
    );
  }

  return { asignaciones, coberturaPorDia, warnings, weekDays: days, workloadByDay };
}

export function generateScheduleVariants(params) {
  const proposal = generateScheduleProposal({ ...params, seed: params.seed || 0 });
  return { variants: [proposal], activeIndex: 0, ...proposal };
}
