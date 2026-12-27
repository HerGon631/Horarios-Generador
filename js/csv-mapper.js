const DAY_ORDER = ["MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO", "LUNES", "MARTES"];

export function normalizeDay(raw = "") {
  const d = String(raw).normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();
  if (d.startsWith("MIE")) return "MIERCOLES";
  if (d.startsWith("JUE")) return "JUEVES";
  if (d.startsWith("VIE")) return "VIERNES";
  if (d.startsWith("SAB")) return "SABADO";
  if (d.startsWith("DOM")) return "DOMINGO";
  if (d.startsWith("LUN")) return "LUNES";
  if (d.startsWith("MAR")) return "MARTES";
  return d;
}

export function parseNumber(raw) {
  if (typeof raw === "number") return raw;
  const cleaned = String(raw || "0").replace(/[$,\s%]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

export function splitCSVLine(line, delim) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === delim && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseCSVText(rawText) {
  const text = String(rawText || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { headers: [], rows: [] };

  const sample = lines[0];
  const delim = sample.includes("\t") ? "\t" : sample.includes(";") ? ";" : ",";
  const headers = splitCSVLine(lines[0], delim);
  const rows = lines.slice(1).map((line) => {
    const vals = splitCSVLine(line, delim);
    const obj = {};
    headers.forEach((h, i) => { obj[h] = vals[i] ?? ""; });
    return obj;
  });
  return { headers, rows };
}

export function buildTargetWeekSales(rows, mapping) {
  const byDay = new Map(
    DAY_ORDER.map((dia) => [
      dia,
      { dia, importe: 0, unidades: 0, pedidos: 0, ticketSum: 0, ticketCount: 0 }
    ])
  );

  let ignoredRows = 0;
  for (const row of rows) {
    const dayKey = normalizeDay(row[mapping.dia]);
    if (!byDay.has(dayKey)) { ignoredRows++; continue; }
    const d = byDay.get(dayKey);
    d.importe += parseNumber(row[mapping.importe]);
    if (mapping.unidades) d.unidades += parseNumber(row[mapping.unidades]);
    if (mapping.pedidos) d.pedidos += parseNumber(row[mapping.pedidos]);
    if (mapping.ticketPromedio) {
      const tp = parseNumber(row[mapping.ticketPromedio]);
      if (tp > 0) { d.ticketSum += tp; d.ticketCount += 1; }
    }
  }

  const totalImporte = Array.from(byDay.values()).reduce((acc, d) => acc + d.importe, 0);
  const dias = DAY_ORDER.map((dia) => {
    const d = byDay.get(dia);
    let ticketPromedio = 0;
    let pedidos = d.pedidos;
    if (mapping.ticketPromedio && d.ticketCount > 0) {
      ticketPromedio = d.ticketSum / d.ticketCount;
      if (!mapping.pedidos && ticketPromedio > 0) pedidos = Math.round(d.importe / ticketPromedio);
    } else if (d.pedidos > 0) {
      ticketPromedio = d.importe / d.pedidos;
    }
    const pesoVenta = totalImporte > 0 ? (d.importe / totalImporte) * 100 : 0;
    return {
      dia,
      importe: Number(d.importe.toFixed(2)),
      unidades: mapping.unidades ? d.unidades : 0,
      pedidos: pedidos || 0,
      ticketPromedio: Number(ticketPromedio.toFixed(2)),
      pesoVenta: Number(pesoVenta.toFixed(1))
    };
  });

  return { dias, totalImporte: Number(totalImporte.toFixed(2)), ignoredRows };
}
