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

function getShiftStartSlot(shiftRaw) {
  const norm = normalizeShiftText(shiftRaw);
  const m = norm.match(/^(\d{2}:\d{2})-\d{2}:\d{2}$/);
  return m ? m[1] : "";
}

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

function getOrderedAllowedTags(rule) {
  const tags = Array.isArray(rule?.etiquetas) ? rule.etiquetas : [];
  return [...tags].sort((a, b) => (ETIQUETA_RANK[b] || 0) - (ETIQUETA_RANK[a] || 0));
}

function buildEvaluatedDays(emp, tpl, manualDays, hasManual, inc, days) {
  const diasEvaluados = {};
  for (const wd of days) {
    const manualVal = hasManual ? String(manualDays?.[wd.key] || "").trim() : "";
    const rawShift = manualVal || tpl?.dias?.[wd.key] || "OFF";
    const esOff = normalizeShiftText(rawShift) === "OFF";

    if (inc.incapacidadDias.has(wd.key)) { diasEvaluados[wd.key] = { text: "INC", flag: "neutral" }; continue; }
    if (inc.vacacionesDias.has(wd.key)) { diasEvaluados[wd.key] = esOff ? { text: "OFF", flag: "off" } : { text: "VAC", flag: "neutral" }; continue; }
    const ev = evaluateShiftDuration(rawShift, tpl?.descripcion || "");
    diasEvaluados[wd.key] = { ...ev, colorOverride: tpl?.colorOverride || "" };
  }
  return diasEvaluados;
}

function scoreTemplateForState({ tpl, emp, days, distributionRules, countByDaySlot, usedIds, inc, workloadByDay, salesByDay, seed, idx }) {
  let s = 0;
  const empRank = ETIQUETA_RANK[emp.etiqueta] || 0;
  const DIST_MARGIN = 1;

  for (const wd of days) {
    const slot = getShiftStartSlot(tpl.dias?.[wd.key]);
    if (!slot) continue;
    const rule = distributionRules?.[slot];
    const req = Number(rule?.cantidad || 0);
    if (req < 1) continue;

    const orderedTags = getOrderedAllowedTags(rule);
    const curCount = countByDaySlot[wd.key]?.[slot] || 0;
    const deficit = Math.max(0, req - curCount);
    const tagIdx = orderedTags.indexOf(emp.etiqueta);
    const matchesTag = !orderedTags.length || tagIdx !== -1;

    if (deficit > 0) {
      s += 260 * deficit;
      s += matchesTag ? 80 + (orderedTags.length ? (orderedTags.length - tagIdx) * 28 : empRank * 8) : -90;
    } else if (curCount < req + DIST_MARGIN && matchesTag) {
      s += 30;
    } else {
      s -= 85;
    }
  }

  s += coversPeakRanges(tpl, days, salesByDay) * 20;
  if (usedIds.has(tpl.id)) s -= 70;
  s += ((idx * 17 + seed * 31) % 17);

  for (const wd of days) {
    const shift = normalizeShiftText(tpl.dias?.[wd.key] || "OFF");
    const carga = Number(workloadByDay[wd.key] || 0);
    if (shift === "OFF") {
      if (emp.defaultOffDay && wd.key === emp.defaultOffDay) s += 130;
      if (inc.solicitudDescanso.has(wd.key)) s += 90;
      s -= carga * 0.9;
    } else {
      s += carga * 0.3 + getTotalHours(shift);
    }
  }
  return s;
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
  const days = weekDays.length ? weekDays : buildWeekDays("2026-12-30");
  const catalog = templates46h.length ? templates46h : buildDefaultTemplates46h();
  const tplById = new Map(catalog.map((t) => [t.id, t]));
  const salesByDay = Object.fromEntries(salesWeek.map((d) => [d.dia, d]));
  const workloadByDay = computeWorkloadScores(salesWeek);
  const incMap = indexarIncidencias(incidencias, days, staffList);

  const maxYellow = Math.max(0, Number(yellowMaxConfig?.maxPerDay ?? 0));
  const tolerance = Math.max(0, Number(yellowMaxConfig?.tolerance ?? 1));
  const DIST_MARGIN = 1;

  const activeSlots = Object.entries(distributionRules || {})
    .filter(([, cfg]) => Number(cfg?.cantidad ?? 0) >= 1)
    .sort(([a], [b]) => a.localeCompare(b));

  const countByDaySlot = {};
  for (const wd of days) {
    countByDaySlot[wd.key] = {};
    for (const [slot] of activeSlots) countByDaySlot[wd.key][slot] = 0;
  }

  const addTemplateCounts = (tpl, manualDays, hasManual, delta) => {
    for (const wd of days) {
      const manualVal = hasManual ? String(manualDays?.[wd.key] || "").trim() : "";
      const rawShift = manualVal || tpl?.dias?.[wd.key] || "OFF";
      const slot = getShiftStartSlot(rawShift);
      if (slot && Object.prototype.hasOwnProperty.call(countByDaySlot[wd.key], slot)) {
        countByDaySlot[wd.key][slot] = Math.max(0, countByDaySlot[wd.key][slot] + delta);
      }
    }
  };

  const activeStaff = staffList.filter((e) => e.activo !== false);
  const orderedStaff = [...activeStaff].sort((a, b) => (ETIQUETA_RANK[b.etiqueta] || 0) - (ETIQUETA_RANK[a.etiqueta] || 0));
  const rotatedStaff = orderedStaff.length
    ? orderedStaff.map((_, idx) => orderedStaff[(idx + seed) % orderedStaff.length])
    : [];

  const usedIds = new Set();
  const warnings = [];
  const rows = rotatedStaff.map((emp) => {
    const inc = incMap.get(emp.id) || {
      incapacidadDias: new Set(), vacacionesDias: new Set(), solicitudDescanso: new Set(), extraOffDays: 0
    };
    if (inc.extraOffDays > 0) warnings.push(`${emp.nombre}: vacaciones + descanso OFF (+${inc.extraOffDays} día).`);

    const rawDraft = draftAssignments?.[emp.id] || null;
    const manualDays = rawDraft?.dias && typeof rawDraft.dias === "object" ? rawDraft.dias : rawDraft;
    const hasManual = manualDays && Object.values(manualDays).some((v) => String(v || "").trim() !== "");

    let elegido = null;
    if (hasManual) {
      elegido = findBestTemplateForManualDraft(manualDays, catalog);
      warnings.push(`${emp.nombre}: borrador resuelto a ID ${elegido?.id || "SIN_ID"}.`);
    } else {
      const ranked = catalog
        .map((tpl, idx) => ({
          tpl,
          score: scoreTemplateForState({ tpl, emp, days, distributionRules, countByDaySlot, usedIds, inc, workloadByDay, salesByDay, seed, idx })
        }))
        .sort((a, b) => b.score - a.score);
      elegido = ranked[0]?.tpl || catalog[0];
    }

    if (elegido?.id) usedIds.add(elegido.id);
    addTemplateCounts(elegido, manualDays, hasManual, +1);

    return { emp, inc, manualDays, hasManual, tpl: elegido };
  });

  // Mejora por intercambio de IDs reales del catálogo (sin mutar turnos)
  const computeTotalDeficit = () => {
    let def = 0;
    for (const wd of days) {
      for (const [slot, cfg] of activeSlots) {
        const req = Number(cfg.cantidad || 0);
        const cur = countByDaySlot[wd.key]?.[slot] || 0;
        if (cur < req) def += (req - cur);
      }
    }
    return def;
  };

  for (let pass = 0; pass < 3; pass++) {
    let improved = false;
    for (const row of rows) {
      if (row.hasManual) continue;
      const curDef = computeTotalDeficit();
      if (curDef === 0) break;

      addTemplateCounts(row.tpl, row.manualDays, row.hasManual, -1);
      let bestTpl = row.tpl;
      let bestDef = computeTotalDeficit();

      for (const candTpl of catalog) {
        addTemplateCounts(candTpl, row.manualDays, row.hasManual, +1);
        const candDef = computeTotalDeficit();
        addTemplateCounts(candTpl, row.manualDays, row.hasManual, -1);
        if (candDef < bestDef) {
          bestDef = candDef;
          bestTpl = candTpl;
        }
      }

      addTemplateCounts(bestTpl, row.manualDays, row.hasManual, +1);
      if (bestTpl?.id !== row.tpl?.id && bestDef < curDef) {
        row.tpl = bestTpl;
        improved = true;
      }
    }
    if (!improved) break;
  }

  const coberturaPorDia = Object.fromEntries(days.map((d) => [d.key, 0]));
  const yellowCountByDay = Object.fromEntries(days.map((d) => [d.key, 0]));
  const yellowDaysUsed = new Set();

  const asignaciones = rows.map(({ emp, inc, manualDays, hasManual, tpl }) => {
    const resolvedTpl = tplById.get(tpl?.id) || tpl || catalog[0];
    const diasEvaluados = buildEvaluatedDays(emp, resolvedTpl, manualDays, hasManual, inc, days);

    for (const wd of days) {
      const cell = diasEvaluados[wd.key];
      if (cell && cell.text !== "OFF") coberturaPorDia[wd.key]++;
      if (cell?.flag === "under") {
        yellowCountByDay[wd.key] += 1;
        yellowDaysUsed.add(wd.label);
      }
    }

    return {
      staffId: emp.id,
      numEmpleado: emp.numEmpleado || "",
      nombre: emp.nombre,
      puesto: emp.puesto || "",
      etiqueta: emp.etiqueta || "Auxiliar",
      idHorario: resolvedTpl?.id || "SIN_ID",
      dias: diasEvaluados
    };
  });

  for (const wd of days) {
    for (const [slot, cfg] of activeSlots) {
      const baseCap = Number(cfg.cantidad || 0);
      const finalCount = countByDaySlot[wd.key]?.[slot] || 0;
      if (finalCount < baseCap) {
        warnings.push(`Sin cobertura en catálogo para ${wd.label} ${slot}: ${finalCount}/${baseCap} (faltan ${baseCap - finalCount}).`);
      } else if (finalCount > baseCap && finalCount <= baseCap + DIST_MARGIN) {
        warnings.push(`Margen +1 en ${wd.label} ${slot}: ${finalCount} personas (base ${baseCap}).`);
      }
    }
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
