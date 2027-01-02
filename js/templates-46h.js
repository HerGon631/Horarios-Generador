const DIAS = ["MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO", "LUNES", "MARTES"];

function stripAccentsUpper(str = "") {
  return String(str || "")
    .replace(/^\uFEFF/, "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function splitCSVLine(line = "", sep = ",") {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function normalizeDayColumn(header = "") {
  const h = stripAccentsUpper(header).replace(/[^A-Z0-9]/g, "");
  if (h === "MIE" || h.startsWith("MIER")) return "MIERCOLES";
  if (h === "JUE" || h.startsWith("JUEV")) return "JUEVES";
  if (h === "VIE" || h.startsWith("VIER")) return "VIERNES";
  if (h === "SAB" || h.startsWith("SABA")) return "SABADO";
  if (h === "DOM" || h.startsWith("DOMI")) return "DOMINGO";
  if (h === "LUN" || h.startsWith("LUNE")) return "LUNES";
  if (h === "MAR" || h.startsWith("MART")) return "MARTES";
  return "";
}

function normalizeShiftCell(raw = "") {
  const cleaned = String(raw || "")
    .replace(/^\uFEFF/, "")
    .trim()
    .replace(/[–—−]/g, "-")
    .replace(/\s+/g, "");
  if (!cleaned) return "OFF";
  const upper = stripAccentsUpper(cleaned);
  if (["OFF", "DESCANSO", "DESC", "LIBRE", "NA", "N/A", "-"].includes(upper)) {
    return "OFF";
  }
  const m = cleaned.match(/^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/);
  if (m) {
    return `${m[1].padStart(5, "0")}-${m[2].padStart(5, "0")}`;
  }
  return cleaned;
}

export function normalizeShiftText(raw = "") {
  return normalizeShiftCell(raw);
}

export function getTotalHours(shiftStr = "") {
  const norm = normalizeShiftText(shiftStr);
  if (norm === "OFF") return 0;
  const m = norm.match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
  if (!m) return 0;
  const start = Number(m[1]) * 60 + Number(m[2]);
  let end = Number(m[3]) * 60 + Number(m[4]);
  if (end <= start) end += 1440;
  return Number(((end - start) / 60).toFixed(2));
}

export function getNetHours(shiftStr = "", mealHours = 1) {
  const gross = getTotalHours(shiftStr);
  if (gross <= 0) return 0;
  return Number(Math.max(0, gross - mealHours).toFixed(2));
}

export function is46hCapApplicable(descripcion = "", id = "") {
  const txt = stripAccentsUpper(`${id} ${descripcion}`).replace(/[_\s]+/g, "-");
  const isDiurno = txt.includes("DIURN");
  const isDiurnoMixto =
    txt.includes("DIURNO-MIXTO") ||
    txt.includes("DIURNA-MIXTA") ||
    txt.includes("MIXTO-DIURNO") ||
    txt.includes("MIXTA-DIURNA");
  return isDiurno || isDiurnoMixto;
}

export function evaluateShiftDuration(shiftStr = "", descripcion = "", id = "") {
  const norm = normalizeShiftText(shiftStr);
  if (norm === "OFF") return { text: "OFF", flag: "off", grossHours: 0, netHours: 0 };

  const grossHours = getTotalHours(norm);
  const netHours = getNetHours(norm, 1);
  const applyCap = is46hCapApplicable(descripcion, id);

  if (!applyCap || grossHours === 0) {
    return { text: norm, flag: "ok", grossHours, netHours };
  }
  if (grossHours < 9) return { text: norm, flag: "under", grossHours, netHours };
  if (grossHours > 9) return { text: norm, flag: "over", grossHours, netHours };
  return { text: norm, flag: "ok", grossHours, netHours };
}

export function buildDefaultTemplates46h() {
  return [
    {
      id: "ID-01",
      descripcion: "Diurno Base",
      dias: { MIERCOLES: "07:00-16:00", JUEVES: "07:00-16:00", VIERNES: "07:00-16:00", SABADO: "07:00-16:00", DOMINGO: "07:00-16:00", LUNES: "07:00-16:00", MARTES: "OFF" }
    },
    {
      id: "ID-02",
      descripcion: "Diurno-Mixto Tarde",
      dias: { MIERCOLES: "13:30-22:30", JUEVES: "13:30-22:30", VIERNES: "13:30-22:30", SABADO: "OFF", DOMINGO: "13:30-22:30", LUNES: "13:30-22:30", MARTES: "13:30-22:30" }
    }
  ];
}

export function parseTemplatesCSV(csvText = "") {
  const lines = String(csvText || "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^\uFEFF/, "").trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const headerLine = lines[0];
  const commaCount = splitCSVLine(headerLine, ",").length;
  const semiCount = splitCSVLine(headerLine, ";").length;
  const sep = semiCount > commaCount ? ";" : ",";

  const rawHeaders = splitCSVLine(headerLine, sep);
  const normHeaders = rawHeaders.map((h) => stripAccentsUpper(h));

  const idxId = normHeaders.findIndex((h) => h === "ID" || h === "ID_HORARIO" || h.includes("ID"));
  const idxDesc = normHeaders.findIndex((h) => h.includes("DESC") || h.includes("TURNO") || h.includes("TIPO"));

  const dayColIndex = {};
  rawHeaders.forEach((h, idx) => {
    if (idx === idxId || idx === idxDesc) return;
    const dayKey = normalizeDayColumn(h);
    if (dayKey && !(dayKey in dayColIndex)) {
      dayColIndex[dayKey] = idx;
    }
  });

  return lines
    .slice(1)
    .map((line) => {
      const cols = splitCSVLine(line, sep);
      const id = (cols[idxId >= 0 ? idxId : 0] || "").trim();
      if (!id) return null;

      const dias = {};
      for (const d of DIAS) {
        const colIdx = dayColIndex[d];
        dias[d] = colIdx !== undefined ? normalizeShiftCell(cols[colIdx]) : "OFF";
      }

      return {
        id,
        descripcion: idxDesc >= 0 ? (cols[idxDesc] || "").trim() : "",
        dias
      };
    })
    .filter(Boolean);
}
