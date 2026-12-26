const DAY_ORDER = [
  "MIERCOLES", "JUEVES", "VIERNES", "SABADO", "DOMINGO", "LUNES", "MARTES"
];

export function normalizeDay(raw = "") {
  return String(raw).normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();
}

export function parseNumber(raw) {
  if (typeof raw === "number") return raw;
  const cleaned = String(raw || "0").replace(/[$,\s%]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

export function parseCSVText(csvText) {
  const lines = csvText.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { headers: [], rows: [] };
  const delimiter = lines[0].includes(";") ? ";" : ",";
  const split = (line) => line.split(delimiter).map((c) => c.replace(/^"|"$/g, "").trim());
  const headers = split(lines[0]);
  const rows = lines.slice(1).map((line) => {
    const vals = split(line);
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
      { dia, importe: 0, unidades: 0, pedidos: 0, ticketSum: 0, ticketCount: 0, horasPico: [] }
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
      unidades: mapping.unidades ? d.unidades : null,
      pedidos: pedidos || 0,
      ticketPromedio: Number(ticketPromedio.toFixed(2)),
      pesoVenta: Number(pesoVenta.toFixed(1)),
      horasPico: d.horasPico
    };
  });

  return { dias, totalImporte: Number(totalImporte.toFixed(2)), ignoredRows };
}
