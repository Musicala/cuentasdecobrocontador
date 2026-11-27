(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ConciliacionEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const VERSION = '1.0.0';
  const norm = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const same = (a, b) => finite(a) && finite(b) && Math.abs(a - b) < 0.005;
  function date(value) {
    const s = String(value ?? '').trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) { const d = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s); if (d) m = [s, d[3], d[2], d[1]]; }
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3], check = new Date(Date.UTC(y, mo - 1, d));
    return check.getUTCFullYear() === y && check.getUTCMonth() === mo - 1 && check.getUTCDate() === d
      ? [String(y), String(mo).padStart(2, '0'), String(d).padStart(2, '0')].join('-') : null;
  }
  function time(value) {
    const s = String(value ?? '').toUpperCase().replace(/[.\s]/g, '');
    const m = /^(\d{1,2}):(\d{2})(AM|PM)?$/.exec(s);
    if (!m) return null;
    let h = +m[1]; const min = +m[2];
    if (min > 59 || h > 23 || (m[3] && (h < 1 || h > 12))) return null;
    if (m[3]) h = h % 12 + (m[3] === 'PM' ? 12 : 0);
    return h * 60 + min;
  }
  function similarity(a, b) {
    const x = new Set(norm(a).split(' ').filter(Boolean)), y = new Set(norm(b).split(' ').filter(Boolean));
    return x.size && y.size ? [...x].filter(t => y.has(t)).length / Math.max(x.size, y.size) : 0;
  }
  function identify(doc, teachers, filename = '', aliases = {}) {
    const name = norm(doc.teacherName), id = norm(doc.identification).replace(/ /g, '');
    const orderedName = value => norm(value).split(' ').sort().join(' ');
    const byId = id ? teachers.filter(t => t.identifications?.some(n => norm(n).replace(/ /g, '') === id)) : [];
    const byName = name ? teachers.filter(t => [t.name, ...(t.aliases || [])].some(n => orderedName(n) === orderedName(name))) : [];
    if (byId.length === 1) {
      const t = byId[0];
      if (name && ![t.name, ...(t.aliases || [])].some(n => similarity(name, n) >= 0.5))
        return { teacherId: null, code: 'IDENTIFICACION_CONTRADICTORIA', candidates: [t.id, ...byName.map(x => x.id)] };
      if (byName.some(x => x.id !== t.id)) return { teacherId: null, code: 'IDENTIFICACION_CONTRADICTORIA', candidates: byName.map(x => x.id).concat(t.id) };
      return { teacherId: t.id, code: null, candidates: [t.id] };
    }
    // An ID that is known to contradict the exact name always blocks assignment.
    if (id && byName.length === 1 && byName[0].identifications?.length &&
      !byName[0].identifications.some(n => norm(n).replace(/ /g, '') === id))
      return { teacherId: null, code: 'IDENTIFICACION_CONTRADICTORIA', candidates: [byName[0].id] };
    if (byName.length === 1 && byId.length === 0) return { teacherId: byName[0].id, code: null, candidates: [byName[0].id] };
    const aliasId = aliases[name];
    if (!id && aliasId && teachers.some(t => t.id === aliasId)) return { teacherId: aliasId, code: null, candidates: [aliasId] };
    const candidates = teachers.map(t => ({ id: t.id, score: Math.max(similarity(name, t.name), similarity(filename, t.name) * 0.7) }))
      .filter(t => t.score >= 0.35).sort((a, b) => b.score - a.score).map(t => t.id);
    return { teacherId: null, code: byName.length > 1 || byId.length > 1 || candidates.length ? 'IDENTIDAD_AMBIGUA' : 'DOCENTE_NO_IDENTIFICADO', candidates };
  }
  function reconcile(doc, reference, period, options = {}) {
    const alerts = [], matches = [], lines = doc.classes || [], refs = reference?.classes || [];
    const alert = (code, description, index = null, ripIndex = null, severity = 'warning') => {
      alerts.push({ id: [code, index ?? '', ripIndex ?? ''].join(':'), code, description, severity,
        line: index, ripIndex, document: index === null ? null : lines[index], rip: ripIndex === null ? null : refs[ripIndex] });
    };
    const start = date(period.from), end = date(period.to);
    if (!start || !end || start > end) throw new Error('Periodo inválido.');
    if (!reference) alert('DOCENTE_NO_IDENTIFICADO', 'Selecciona y confirma el docente.', null, null, 'error');
    if (!finite(doc.total)) alert('DATOS_INCOMPLETOS', 'Falta el total declarado.');
    if (!finite(doc.declaredCount)) alert('DATOS_INCOMPLETOS', 'Falta la cantidad declarada.');
    else if (doc.declaredCount !== lines.length) alert('CANTIDAD_DECLARADA', 'La cantidad declarada no coincide con las filas extraídas.', null, null, 'error');
    if (lines.every(l => finite(l.amount)) && finite(doc.total)) {
      if (!same(lines.reduce((s, l) => s + l.amount, 0), doc.total)) alert('SUMA_INTERNA', 'La suma de las clases difiere del total declarado.', null, null, 'error');
    } else alert('DATOS_INCOMPLETOS', 'Faltan valores individuales para comprobar la suma.');
    // totalInWordsValue is deterministic; never trust an AI conversion of words.
    const wordsValue = amountInWords(doc.totalWords);
    if (doc.totalWords && wordsValue === null) alert('TOTAL_LETRAS_NO_VERIFICABLE', 'Revisa el total en letras; no pudo validarse con certeza.');
    else if (doc.totalWords && finite(doc.total) && !same(wordsValue, doc.total)) alert('TOTAL_LETRAS', 'El total en letras difiere del valor numérico.', null, null, 'error');
    if (doc.signaturePresent !== true) alert('FIRMA_NO_CONFIRMADA', 'No se confirmó la presencia aparente de firma.');
    if (!doc.accountNumber) alert('DATOS_INCOMPLETOS', 'Falta el consecutivo de la cuenta.');
    if (!date(doc.periodFrom) || !date(doc.periodTo)) alert('PERIODO_INCOMPLETO', 'Falta el periodo declarado.');
    else if (date(doc.periodFrom) !== start || date(doc.periodTo) !== end) alert('PERIODO_DIFERENTE', 'El periodo del documento difiere del seleccionado.');
    const seen = new Set();
    lines.forEach((l, i) => {
      const d = date(l.date), a = time(l.start), b = time(l.end);
      if (!d) alert('FECHA_INVALIDA', 'Fecha ausente o inválida; se conserva el texto original.', i);
      else if (d < start || d > end) alert('FECHA_FUERA_PERIODO', 'La fecha ' + l.date + ' está fuera del periodo.', i, null, 'error');
      if (!l.service || !finite(l.amount) || a === null || b === null) alert('DATOS_INCOMPLETOS', 'Faltan servicio, valor u horarios de la clase.', i);
      if (a !== null && b !== null && b <= a) alert('HORARIO_INCOHERENTE', 'La hora final debe ser posterior a la inicial.', i);
      if (a !== null && b !== null && finite(l.durationMinutes) && b - a !== l.durationMinutes) alert('DURACION_INTERNA', 'La duración declarada difiere del horario.', i);
      if (l.ambiguous) alert('INFORMACION_AMBIGUA', 'La extracción contiene información ambigua.', i);
      const novelty = norm([l.attendance, l.notes].filter(Boolean).join(' '));
      if (novelty) {
        const code = /CANCELAD/.test(novelty) ? 'CLASE_CANCELADA' :
          /INASIST|NO ASIST/.test(novelty) ? (/DOCENTE|PROFESOR/.test(novelty) ? 'INASISTENCIA_DOCENTE' : 'INASISTENCIA_ESTUDIANTE') :
          /REEMPLAZ/.test(novelty) ? 'REEMPLAZO_PENDIENTE' : /AJUSTE/.test(novelty) ? 'AJUSTE_NO_RECONOCIDO' : 'NOVEDAD_ASISTENCIA';
        alert(code, 'Revisar la novedad sin asumir que la clase no es pagable.', i);
      }
      const key = [d, norm(l.service), a, b, l.amount].join('|');
      if (seen.has(key)) alert('CLASE_DUPLICADA', 'La clase aparece repetida en el documento.', i, null, 'error');
      seen.add(key);
      for (let j = 0; j < i; j++) {
        if (d && d === date(lines[j].date) && a !== null && b !== null &&
          time(lines[j].start) !== null && time(lines[j].end) !== null &&
          a < time(lines[j].end) && b > time(lines[j].start))
          alert('CRUCE_HORARIOS', 'Posible superposición de horarios con la fila ' + (j + 1) + '.', i);
      }
    });
    const used = new Set(), proposals = lines.map((l, i) => {
      const manual = options.links?.[i];
      if (manual !== undefined && manual !== null) return [manual].filter(j => Number.isInteger(j) && j >= 0 && j < refs.length);
      return refs.map((r, j) => ({ r, j })).filter(({ r }) => date(l.date) && date(l.date) === date(r.date) &&
        norm(l.service) && norm(l.service) === norm(r.service) && time(l.start) !== null && time(l.start) === time(r.start)).map(x => x.j);
    });
    lines.forEach((l, i) => {
      const candidates = proposals[i], exact = candidates.filter(j => !used.has(j));
      // Reject shared candidates, rather than letting input order resolve a tie.
      const shared = exact.some(j => proposals.some((p, n) => n !== i && p.includes(j)));
      if (exact.length !== 1 || shared) {
        const suggested = refs.map((r, j) => ({ j, score: date(l.date) === date(r.date) ? similarity(l.service, r.service) : 0 }))
          .filter(x => x.score > 0).map(x => x.j);
        alert(candidates.length || suggested.length ? 'ASOCIACION_AMBIGUA' : 'CLASE_SIN_RIP',
          candidates.length || suggested.length ? 'Confirma la asociación de esta clase con RIP.' : 'La clase cobrada no tiene coincidencia comprobada en RIP.', i, null, 'error');
        matches.push({ line: i, ripIndex: null, status: 'review', candidates: [...new Set([...candidates, ...suggested])] });
        return;
      }
      const j = exact[0], r = refs[j]; used.add(j);
      const before = alerts.length;
      if (date(l.date) !== date(r.date)) alert('FECHA_DIFERENTE', 'La fecha difiere de RIP.', i, j);
      if (norm(l.service) !== norm(r.service)) alert('SERVICIO_DIFERENTE', 'El servicio requiere confirmación administrativa.', i, j);
      if (time(r.start) === null || time(r.end) === null) alert('RIP_INCOMPLETO', 'RIP no aporta todos los horarios para comprobar esta clase.', i, j);
      else if (time(l.start) !== time(r.start) || time(l.end) !== time(r.end)) alert('HORARIO_DIFERENTE', 'El horario difiere de RIP.', i, j);
      if (finite(l.durationMinutes) && finite(r.durationMinutes) && l.durationMinutes !== r.durationMinutes) alert('DURACION_DIFERENTE', 'La duración difiere de RIP.', i, j);
      if (l.modality && r.modality && norm(l.modality) !== norm(r.modality)) alert('MODALIDAD_DIFERENTE', 'La modalidad difiere de RIP.', i, j);
      if (!same(l.amount, r.amount)) alert('VALOR_DIFERENTE', 'El valor cobrado difiere del liquidado por el aplicativo.', i, j, 'error');
      if (finite(l.rate) && finite(r.rate) && !same(l.rate, r.rate)) alert('TARIFA_DIFERENTE', 'La tarifa declarada difiere de RIP.', i, j, 'error');
      if (r.special) alert('JORNADA_ESPECIAL', 'Jornada de valor fijo: revisar sus clases vinculadas.', i, j);
      if (r.attendance || r.notes) alert('NOVEDAD_RIP', 'RIP contiene novedades que requieren revisión; se conserva el valor liquidado.', i, j);
      matches.push({ line: i, ripIndex: j, status: alerts.length === before ? 'match' : 'difference', manual: options.links?.[i] !== undefined });
    });
    if (reference) {
      refs.forEach((r, j) => { if (!used.has(j)) { alert('RIP_SIN_COBRAR', 'Registro liquidable de RIP sin clase cobrada asociada.', null, j, 'error'); matches.push({ line: null, ripIndex: j, status: 'missing' }); } });
      if (lines.length !== refs.length) alert('CANTIDAD_RIP', 'La cantidad de clases difiere de los registros liquidables.', null, null, 'error');
      if (!same(doc.total, reference.total)) alert('TOTAL_DIFERENTE', 'El total declarado difiere del total calculado por el aplicativo.', null, null, 'error');
      if (!refs.length) alert('SIN_REGISTROS_LIQUIDABLES', 'El docente no tiene registros liquidables en el periodo.');
    }
    if (options.duplicateHash) alert('DOCUMENTO_DUPLICADO', 'Este archivo ya está registrado.', null, null, 'error');
    if (options.duplicateNumber) alert('CONSECUTIVO_REPETIDO', 'El consecutivo ya está registrado para este docente.', null, null, 'error');
    for (const a of alerts) { const decision = options.exceptions?.[a.id]; if (decision?.reason?.trim()) a.resolution = decision; }
    const pending = alerts.filter(a => !a.resolution);
    return { version: VERSION, alerts, matches, ripCount: refs.length, documentCount: lines.length,
      ripTotal: reference?.total ?? null, documentTotal: doc.total,
      difference: reference && finite(doc.total) ? doc.total - reference.total : null,
      status: pending.some(a => a.severity === 'error') ? 'No coincide' : pending.length ? 'Con alertas' : alerts.length ? 'Con excepciones' : 'Coincide' };
  }
  function amountInWords(value) {
    if (!value) return null;
    const words = norm(value).replace(/\b(PESOS|PESO|COLOMBIANOS|COLOMBIANO|MCTE|M CTE|MONEDA CORRIENTE|COP)\b/g, '').trim().split(/\s+/).filter(Boolean);
    const units = { CERO:0,UN:1,UNO:1,UNA:1,DOS:2,TRES:3,CUATRO:4,CINCO:5,SEIS:6,SIETE:7,OCHO:8,NUEVE:9,DIEZ:10,ONCE:11,DOCE:12,TRECE:13,CATORCE:14,QUINCE:15,DIECISEIS:16,DIECISIETE:17,DIECIOCHO:18,DIECINUEVE:19,VEINTE:20,VEINTIUNO:21,VEINTIUN:21,VEINTIDOS:22,VEINTITRES:23,VEINTICUATRO:24,VEINTICINCO:25,VEINTISEIS:26,VEINTISIETE:27,VEINTIOCHO:28,VEINTINUEVE:29,TREINTA:30,CUARENTA:40,CINCUENTA:50,SESENTA:60,SETENTA:70,OCHENTA:80,NOVENTA:90,CIEN:100,CIENTO:100,DOSCIENTOS:200,TRESCIENTOS:300,CUATROCIENTOS:400,QUINIENTOS:500,SEISCIENTOS:600,SETECIENTOS:700,OCHOCIENTOS:800,NOVECIENTOS:900 };
    if (!words.length) return null;
    let result = 0, group = 0;
    for (const w of words) {
      if (w === 'Y') continue;
      if (w === 'MIL') { result += (group || 1) * 1000; group = 0; }
      else if (w === 'MILLON' || w === 'MILLONES') { result = (result + (group || 1)) * 1000000; group = 0; }
      else if (Object.hasOwn(units, w)) group += units[w];
      else return null;
    }
    const total = result + group;
    // Reject malformed phrases such as "dos dos" or repeated scale words.
    return canonicalWords(words.join(' ')) === canonicalWords(numberWords(total)) ? total : null;
  }
  function canonicalWords(text) { return norm(text).replace(/\bUNO\b/g, 'UN'); }
  function numberWords(n) {
    if (!Number.isSafeInteger(n) || n < 0 || n > 999999999999) return '';
    const low = ['CERO','UNO','DOS','TRES','CUATRO','CINCO','SEIS','SIETE','OCHO','NUEVE','DIEZ','ONCE','DOCE','TRECE','CATORCE','QUINCE','DIECISEIS','DIECISIETE','DIECIOCHO','DIECINUEVE','VEINTE','VEINTIUNO','VEINTIDOS','VEINTITRES','VEINTICUATRO','VEINTICINCO','VEINTISEIS','VEINTISIETE','VEINTIOCHO','VEINTINUEVE'];
    if (n < 30) return low[n];
    if (n < 100) return ['','','','TREINTA','CUARENTA','CINCUENTA','SESENTA','SETENTA','OCHENTA','NOVENTA'][Math.floor(n/10)] + (n % 10 ? ' Y ' + low[n%10] : '');
    if (n === 100) return 'CIEN';
    if (n < 1000) return ['','CIENTO','DOSCIENTOS','TRESCIENTOS','CUATROCIENTOS','QUINIENTOS','SEISCIENTOS','SETECIENTOS','OCHOCIENTOS','NOVECIENTOS'][Math.floor(n/100)] + (n%100 ? ' ' + numberWords(n%100) : '');
    if (n < 1000000) return (n < 2000 ? '' : numberWords(Math.floor(n/1000)) + ' ') + 'MIL' + (n%1000 ? ' ' + numberWords(n%1000) : '');
    return (n < 2000000 ? 'UN MILLON' : numberWords(Math.floor(n/1000000)) + ' MILLONES') + (n%1000000 ? ' ' + numberWords(n%1000000) : '');
  }
  function correctionMessage(doc, alerts) {
    return 'Hola, ' + (doc.teacherName || 'profe') + '. Esperamos que estés muy bien.\n\nDurante la revisión de tu cuenta de cobro encontramos los siguientes datos que necesitamos confirmar:\n\n' +
      alerts.map(a => '- ' + a.description).join('\n') +
      '\n\nTe agradecemos revisar esta información y enviarnos la cuenta de cobro corregida o la aclaración correspondiente para continuar con el proceso.\n\nMuchas gracias.';
  }
  return { VERSION, norm, date, time, similarity, identify, reconcile, amountInWords, correctionMessage };
});
