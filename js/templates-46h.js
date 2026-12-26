// js/templates-46h.js
export const MEAL_HOURS = 1;

export function normalizeShiftText(raw = "") {
  const clean = String(raw).toUpperCase().replace(/\s+/g, "").replace(/::/g, ":");
  if (!clean || clean === "OFF") return "OFF";
  const m = clean.match(/^(\d{1,2}):?(\d{2})-(\d{1,2}):?(\d{2})$/);
  if (!m) return clean;
  return `${m[1].padStart(2, "0")}:${m[2]}-${m[3].padStart(2, "0")}:${m[4]}`;
}

export function shouldApplyTrafficLight(descripcion = "") {
  const d = String(descripcion).toUpperCase().replace(/[_\s]+/g, " ").trim();
  const hasDiurno = d.includes("DIURN");
  const hasMixto = d.includes("MIXT");
  const hasNocturno = d.includes("NOCTURN");
  return hasDiurno || (hasDiurno && hasMixto) || (hasDiurno && hasNocturno);
}

export function getTotalHours(shiftStr) {
  const norm = normalizeShiftText(shiftStr);
  if (norm === "OFF") return 0;
  const m = norm.match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!m) return 0;
  const start = Number(m[1]) * 60 + Number(m[2]);
  let end = Number(m[3]) * 60 + Number(m[4]);
  if (end <= start) end += 24 * 60;
  return (end - start) / 60;
}

export function evaluateShiftDuration(shiftStr, descripcion = "", mealHours = MEAL_HOURS) {
  const norm = normalizeShiftText(shiftStr);
  if (norm === "OFF") return { text: "OFF", totalHours: 0, effectiveHours: 0, flag: "off" };

  const totalHours = getTotalHours(norm);
  const effectiveHours = totalHours - mealHours;

  if (!shouldApplyTrafficLight(descripcion)) {
    return {
      text: norm,
      totalHours: Number(totalHours.toFixed(2)),
      effectiveHours: Number(effectiveHours.toFixed(2)),
      flag: "neutral"
    };
  }

  let flag = "ok";
  if (effectiveHours > 8) flag = "over";
  else if (effectiveHours < 8) flag = "under";

  return {
    text: norm,
    totalHours: Number(totalHours.toFixed(2)),
    effectiveHours: Number(effectiveHours.toFixed(2)),
    flag
  };
}

/**
 * Parsea un CSV de IDs propios del usuario.
 * Columnas esperadas (flexibles): ID, Descripción, Miércoles, Jueves, Viernes, Sábado, Domingo, Lunes, Martes
 */
export function parseTemplatesCSV(csvText) {
  const lines = csvText.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const delim = lines[0].includes(";") ? ";" : ",";
  const split = (l) => l.split(delim).map((c) => c.replace(/^"|"$/g, "").trim());
  const headers = split(lines[0]).map((h) =>
    h.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase()
  );

  const findIdx = (keys) => headers.findIndex((h) => keys.some((k) => h.includes(k)));
  const iId = findIdx(["ID"]);
  const iDesc = findIdx(["DESC", "JORNADA"]);
  const dayCols = {
    MIERCOLES: findIdx(["MIER", "MIE"]),
    JUEVES: findIdx(["JUE"]),
    VIERNES: findIdx(["VIE"]),
    SABADO: findIdx(["SAB"]),
    DOMINGO: findIdx(["DOM"]),
    LUNES: findIdx(["LUN"]),
    MARTES: findIdx(["MAR"])
  };

  if (iId === -1) return [];

  return lines.slice(1).map((line) => {
    const vals = split(line);
    const id = vals[iId];
    if (!id) return null;
    const dias = {};
    for (const [k, idx] of Object.entries(dayCols)) {
      dias[k] = idx >= 0 ? normalizeShiftText(vals[idx] || "OFF") : "OFF";
    }
    return {
      id: id.replace(/\s+/g, "_"),
      descripcion: iDesc >= 0 ? vals[iDesc] : "JORNADA_DIURNA",
      dias
    };
  }).filter(Boolean);
}

export function buildDefaultTemplates46h() {
  return [
    {
      id: "GEN_MJOSDLM_1308",
      descripcion: "JORNADA_DIURNA",
      dias: { MIERCOLES: "06:00-15:00", JUEVES: "06:00-14:00", VIERNES: "OFF", SABADO: "06:00-14:00", DOMINGO: "06:00-15:00", LUNES: "06:00-15:00", MARTES: "06:00-15:00" }
    },
    {
      id: "GEN_MOVSDLM_1307",
      descripcion: "JORNADA_DIURNA",
      dias: { MIERCOLES: "06:00-15:00", JUEVES: "06:00-15:00", VIERNES: "06:00-14:00", SABADO: "OFF", DOMINGO: "06:00-14:00", LUNES: "06:00-15:00", MARTES: "06:00-15:00" }
    },
    {
      id: "GEN_MJOSDLM_046",
      descripcion: "JORNADA_MIXTA",
      dias: { MIERCOLES: "13:30-22:00", JUEVES: "13:30-22:00", VIERNES: "OFF", SABADO: "13:30-22:00", DOMINGO: "13:30-22:00", LUNES: "13:30-22:00", MARTES: "13:30-22:00" }
    }
  ];
}
