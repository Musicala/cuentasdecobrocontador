(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ConciliacionEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const VERSION = '1.5.0';
  const norm = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const same = (a, b) => finite(a) && finite(b) && Math.abs(a - b) < 0.005;
  const cop = n => finite(n) ? '$' + n.toLocaleString('es-CO') : 'sin determinar';
  function nameContains(a, b) {
    const x = new Set(norm(a).split(' ').filter(Boolean)), y = new Set(norm(b).split(' ').filter(Boolean));
    return Math.min(x.size, y.size) >= 2 && ([...x].every(t => y.has(t)) || [...y].every(t => x.has(t)));
  }
  function serviceKey(value) {
    return norm(value).replace(/\b(MS|MH|MV|ME|MUSICALA|PERSONALIZADO|PERSONALIZADA|PERSONALIZADOS|PERSONALIZADAS|INDIVIDUAL|GRUPAL)\b/g, '').replace(/\s+/g,' ').trim();
  }
  const sameService = (a,b) => !!serviceKey(a) && serviceKey(a) === serviceKey(b);
  function declaredModality(line) {
    const text=norm([line.service,line.modality,line.classType].filter(Boolean).join(' '));
    const explicit=text.match(/\b(MS|MH|MV)\s+([PG])\b/);
    const families=new Set();
    if(/\bMH\b|HOGAR|DOMICILIO/.test(text))families.add('MH');
    if(/\bMV\b|VIRTUAL/.test(text))families.add('MV');
    if(/\bMS\b|MSEDE|\bSEDE\b/.test(text))families.add('MS');
    const p=/PERSONALIZAD|INDIVIDUAL/.test(text)||explicit?.[2]==='P';
    const g=/GRUPAL|COLECTIV/.test(text)||explicit?.[2]==='G';
    return {family:families.size===1?[...families][0]:null,type:p!==g?(p?'P':'G'):null,conflict:families.size>1||p&&g};
  }
  function genericService(line) {
    const text=norm(line.service).replace(/\b(CLASES?|DE|LA|EL|MUSICA|MUSICAL|PERSONALIZAD[AO]S?|INDIVIDUAL(?:ES)?|GRUPAL(?:ES)?|COLECTIV[AO]S?|SEDE|MSEDE|HOGAR|VIRTUAL|PRESENCIAL|MS|MH|MV|P|G)\b/g,'').trim();
    return !text;
  }
  function compatibleModality(line,record) {
    const m=declaredModality(line),code=norm(record.category).match(/^(MS|MH|MV) ([PG])$/);
    if(m.conflict)return false;
    if(!code)return !m.type&&!m.family;
    return (!m.family||m.family===code[1])&&(!m.type||m.type===code[2]);
  }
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
    const contained = name ? teachers.filter(t => [t.name,...(t.aliases || [])].some(n => nameContains(name,n))) : [];
    const aliasId = aliases[name];
    const alias = teachers.find(t=>t.id===aliasId);
    if (alias) {
      if (id && alias.identifications?.length && !alias.identifications.some(n=>norm(n).replace(/ /g,'')===id))
        return {teacherId:null,code:'IDENTIFICACION_CONTRADICTORIA',candidates:[alias.id]};
      return {teacherId:alias.id,code:null,candidates:[alias.id]};
    }
    if (byName.length === 1 && byId.length === 0) {
      const alternatives = contained.filter(t => t.id !== byName[0].id && (t.classes?.length || t.total));
      if (!byName[0].classes?.length && !byName[0].total && alternatives.length)
        return {teacherId:null,code:'IDENTIDAD_AMBIGUA',candidates:[byName[0].id,...alternatives.map(t=>t.id)]};
      return { teacherId: byName[0].id, code: null, candidates: [byName[0].id] };
    }
    if (!byName.length && contained.length === 1) {
      const t = contained[0];
      if (id && t.identifications?.length && !t.identifications.some(n => norm(n).replace(/ /g,'') === id))
        return {teacherId:null,code:'IDENTIFICACION_CONTRADICTORIA',candidates:[t.id]};
      return {teacherId:t.id,code:null,candidates:[t.id],method:'nombre y apellidos únicos'};
    }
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
      if ((!l.service&&!l.modality&&!l.classType) || !finite(l.amount)) alert('DATOS_INCOMPLETOS', 'Falta el servicio o tipo de clase, o su valor.', i);
      if (a !== null && b !== null && b <= a) alert('HORARIO_INCOHERENTE', 'La hora final debe ser posterior a la inicial.', i);
      if (a !== null && b !== null && finite(l.durationMinutes) && b - a !== l.durationMinutes) alert('DURACION_INTERNA', 'La duración declarada difiere del horario.', i);
      if (l.ambiguous) alert('INFORMACION_AMBIGUA', 'La extracción contiene información ambigua.', i);
      const novelty = norm([l.attendance, l.notes].filter(Boolean).join(' '));
      if (/INASIST|NO ASIST|AUSEN|CANCEL|REEMPLAZ|AJUSTE/.test(novelty)) {
        const code = /CANCELAD/.test(novelty) ? 'CLASE_CANCELADA' :
          /INASIST|NO ASIST/.test(novelty) ? (/DOCENTE|PROFESOR/.test(novelty) ? 'INASISTENCIA_DOCENTE' : 'INASISTENCIA_ESTUDIANTE') :
          /REEMPLAZ/.test(novelty) ? 'REEMPLAZO_PENDIENTE' : /AJUSTE/.test(novelty) ? 'AJUSTE_NO_RECONOCIDO' : 'NOVEDAD_ASISTENCIA';
        alert(code, 'Revisar la novedad sin asumir que la clase no es pagable.', i);
      }
      else if (l.notes) alert('OBSERVACION_DOCUMENTO','Observación del documento: '+l.notes,i,null,'info');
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
    const aggregates = lines.map(l=>{
      if (!/BLOQUE|DIVID|DOS CLASES|2 CLASES/.test(norm(l.notes))) return null;
      const a=time(l.start),b=time(l.end);
      if(a===null||b===null||b<=a)return null;
      const candidates=refs.map((r,j)=>({r,j})).filter(({r})=>!r.special && date(l.date)===date(r.date) &&
        time(r.start)!==null && time(r.start)>=a && time(r.start)<b);
      return candidates.length>1 && same(candidates.reduce((s,{r})=>s+r.amount,0),l.amount) ? candidates.map(x=>x.j) : null;
    });
    const used = new Set(), proposedAggregates = new Set(), proposals = lines.map((l, i) => {
      const manual = options.links?.[i];
      if (manual !== undefined && manual !== null) return [manual].filter(j => Number.isInteger(j) && j >= 0 && j < refs.length);
      if(aggregates[i])return [];
      const onDate = refs.map((r,j)=>({r,j})).filter(({r})=>date(l.date) && date(l.date)===date(r.date));
      const atTime = onDate.filter(({r})=>time(l.start)!==null && time(l.start)===time(r.start));
      const exact = atTime.filter(({r})=>sameService(l.service,r.service));
      if (exact.length) return exact.map(x=>x.j);
      if (atTime.length===1) return atTime.map(x=>x.j); // service differences remain explicit alerts
      const byService = onDate.filter(({r})=>sameService(l.service,r.service));
      if (byService.length===1) return byService.map(x=>x.j); // compare, never hide a different time
      if(genericService(l)||declaredModality(l).type||onDate.some(({r})=>genericService({service:r.service}))){
        const compatible=onDate.filter(({r})=>!r.special&&compatibleModality(l,r)&&(genericService(l)||genericService({service:r.service})||sameService(l.service,r.service)));
        const byAmount=compatible.filter(({r})=>same(l.amount,r.amount));
        if(byAmount.length===1)return byAmount.map(x=>x.j);
        if(compatible.length===1)return compatible.map(x=>x.j); // retain and report a monetary mismatch
      }
      const fixed = onDate.filter(({r})=>r.special && /JORNADA/.test(norm([l.service,l.classType].join(' '))));
      return fixed.length===1 ? fixed.map(x=>x.j) : [];
    });
    lines.forEach((l, i) => {
      if(aggregates[i] && options.links?.[i]===undefined){
        const indices=aggregates[i];indices.forEach(j=>proposedAggregates.add(j));
        alert('AGRUPACION_PENDIENTE','La fila declara '+cop(l.amount)+' y describe bloques. Hay '+indices.length+' registros RIP en ese intervalo por '+cop(indices.reduce((s,j)=>s+refs[j].amount,0))+'. Revisa el desglose; no se asocian ni se consideran aprobados automáticamente.',i);
        matches.push({line:i,ripIndex:null,suggestedRipIndices:indices,candidates:indices,status:'review'});return;
      }
      const candidates = proposals[i], exact = candidates.filter(j => !used.has(j));
      // Reject shared candidates, rather than letting input order resolve a tie.
      const shared = exact.some(j => proposals.some((p, n) => n !== i && p.includes(j)));
      if (exact.length !== 1 || shared) {
        const ranked = refs.map((r,j)=>{
          const sameDate = date(l.date) && date(l.date)===date(r.date);
          const sameTime = time(l.start)!==null && time(l.start)===time(r.start);
          const subject = sameService(l.service,r.service);
          const sameDay = date(l.date) && date(r.date) && date(l.date).slice(-2)===date(r.date).slice(-2);
          return {j,score:(sameDate?8:0)+(sameTime?4:0)+(subject?4:0)+(sameDay?2:0)};
        }).filter(x=>x.score>=8).sort((a,b)=>b.score-a.score);
        const suggested = ranked.map(x=>x.j);
        const suggestedRipIndex = ranked.length && (ranked.length===1 || ranked[0].score>ranked[1].score) ? ranked[0].j : null;
        const ambiguous = candidates.length || suggested.some(j=>date(l.date)===date(refs[j].date));
        alert(ambiguous ? 'ASOCIACION_AMBIGUA' : 'CLASE_SIN_RIP',
          ambiguous ? 'Confirma la asociación de esta clase con RIP.' : 'La clase cobrada no tiene coincidencia comprobada en RIP para esa fecha.', i, null, 'error');
        if (suggestedRipIndex !== null && date(l.date) !== date(refs[suggestedRipIndex].date))
          alert('POSIBLE_FECHA_DIFERENTE','Documento: '+l.date+'. Posible registro RIP: '+refs[suggestedRipIndex].date+'. Confirma la fecha; no se ha corregido ni asociado automáticamente.',i,suggestedRipIndex);
        if (suggestedRipIndex !== null && time(l.start)!==null && time(refs[suggestedRipIndex].start)!==null && time(l.start)!==time(refs[suggestedRipIndex].start))
          alert('POSIBLE_HORARIO_DIFERENTE','Inicio documento: '+l.start+'; posible registro RIP: '+refs[suggestedRipIndex].start+'. La asociación requiere confirmación.',i,suggestedRipIndex);
        matches.push({ line: i, ripIndex: null, suggestedRipIndex, status: 'review', candidates: [...new Set([...candidates, ...suggested])] });
        return;
      }
      const j = exact[0], r = refs[j]; used.add(j);
      const before = alerts.length;
      if (date(l.date) !== date(r.date)) alert('FECHA_DIFERENTE', 'Fecha documento: '+l.date+'; fecha RIP: '+r.date+'.', i, j);
      if (!sameService(l.service,r.service) && !r.special) {
        if((genericService(l)||genericService({service:r.service}))&&compatibleModality(l,r))
          alert('SERVICIO_RESUMIDO','Se concilió automáticamente por fecha y los datos disponibles. RIP clasifica '+r.category+' con tarifa del docente '+cop(r.rate)+' y valor '+cop(r.amount)+'. Una descripción es general; no se inventó el instrumento ni el horario.',i,j,'info');
        else alert('SERVICIO_DIFERENTE', 'Servicio documento: '+(l.service||'no indicado')+'; RIP: '+r.service+'. Confirma que corresponde a la misma clase.', i, j);
      }
      if (time(r.start)!==null && time(l.start)!==null && time(l.start)!==time(r.start))
        alert('HORARIO_DIFERENTE','Inicio documento: '+l.start+'; inicio RIP: '+r.start+'.',i,j);
      if (time(r.end)!==null && time(l.end)!==null && time(l.end)!==time(r.end))
        alert('HORARIO_DIFERENTE','Final documento: '+l.end+'; final RIP: '+r.end+'.',i,j);
      if (time(r.start) === null && !r.special) alert('RIP_INCOMPLETO', 'RIP no aporta la hora de inicio para comprobar esta clase.', i, j);
      if (time(r.end) === null || time(l.end) === null || time(l.start)===null)
        alert('HORARIO_PARCIAL','Se compararon fecha, valor y los horarios disponibles. Los horarios faltantes permanecen sin verificar; no se completaron ni se trataron como una diferencia de cobro.',i,j,'info');
      if (finite(l.durationMinutes) && finite(r.durationMinutes) && l.durationMinutes !== r.durationMinutes) alert('DURACION_DIFERENTE', 'La duración difiere de RIP.', i, j);
      if (l.modality && r.modality && norm(l.modality) !== norm(r.modality) && !compatibleModality(l,r)) alert('MODALIDAD_DIFERENTE', 'La modalidad difiere de RIP.', i, j);
      if (!same(l.amount, r.amount)) alert('VALOR_DIFERENTE', 'Documento: '+cop(l.amount)+'; RIP: '+cop(r.amount)+'; diferencia: '+(finite(l.amount)&&finite(r.amount)?cop(l.amount-r.amount):'sin determinar')+'.', i, j, 'error');
      if (finite(l.rate) && finite(r.rate) && !same(l.rate, r.rate)) alert('TARIFA_DIFERENTE', 'Tarifa declarada: '+cop(l.rate)+'; tarifa de '+reference.name+' para '+r.category+': '+cop(r.rate)+'. Integrantes registrados: '+(r.participantCount??'sin determinar')+'.', i, j, 'error');
      if (r.special) alert('JORNADA_ESPECIAL', 'Se aplicó la jornada configurada del '+r.date+' por '+cop(r.amount)+', sin modificar su valor fijo.', i, j,'info');
      if (r.unlinkedJornada) alert('JORNADA_SIN_REGISTROS','Esta jornada está configurada por '+cop(r.amount)+' pero no tiene clases activas vinculadas en RIP. Revisa la configuración de Jornadas.',i,j);
      const declaredType = norm([l.classType,l.modality].filter(Boolean).join(' '));
      const modality=declaredModality(l),family=norm(r.category).match(/^(MS|MH|MV) [PG]$/)?.[1];
      if(modality.conflict)alert('MODALIDAD_AMBIGUA','El documento contiene indicaciones contradictorias de modalidad o tipo de clase.',i,j);
      else if(!r.special&&modality.family&&family&&modality.family!==family)
        alert('MODALIDAD_DIFERENTE','Modalidad documento: '+modality.family+'; clasificación RIP: '+r.category+'.',i,j,'error');
      if (!r.special && /GRUPAL/.test(declaredType) && /^(MS|MH|MV) P$/.test(r.category))
        alert('CLASIFICACION_DIFERENTE','Se declara grupal, pero RIP liquida '+r.category+' con '+(r.participantCount??'cantidad desconocida de')+' integrante(s), usando la tarifa de este docente.',i,j,'error');
      if (!r.special && /PERSONALIZAD|INDIVIDUAL/.test(declaredType) && /^(MS|MH|MV) G$/.test(r.category))
        alert('CLASIFICACION_DIFERENTE','Se declara personalizada, pero RIP liquida '+r.category+' con '+(r.participantCount??'cantidad desconocida de')+' integrantes registrados.',i,j,'error');
      if (r.attendance || r.notes) alert('NOVEDAD_RIP', 'RIP contiene novedades que requieren revisión; se conserva el valor liquidado.', i, j);
      matches.push({ line: i, ripIndex: j, status: alerts.slice(before).some(a=>a.severity!=='info') ? 'difference' : 'match', manual: options.links?.[i] !== undefined });
    });
    if (reference) {
      if (refs.some(r=>r.category==='TALLER' && !(r.rate>0))) {
        alert('TARIFA_TALLER_PENDIENTE','Configura la tarifa TALLER del docente para completar la liquidación.',null,null,'error');
      }
      refs.forEach((r, j) => { if (!used.has(j)) {
        alert(r.unlinkedJornada?'JORNADA_SIN_REGISTROS':proposedAggregates.has(j)?'RIP_AGRUPACION_PENDIENTE':'RIP_SIN_COBRAR',
          r.unlinkedJornada?'Jornada configurada del '+r.date+' por '+cop(r.amount)+' sin clases activas vinculadas. Revisa Jornadas; no es una clase activa de RIP.':
          proposedAggregates.has(j)?'Este registro puede estar incluido en una fila que agrupa bloques; confirma el desglose.':'Registro liquidable de RIP sin clase cobrada asociada.', null, j, r.unlinkedJornada?'warning':'error');
        matches.push({ line: null, ripIndex: j, status: 'missing' });
      } });
      if (lines.length !== refs.length) alert('CANTIDAD_RIP', 'La cantidad de clases difiere de los registros liquidables.', null, null, 'error');
      if (!same(doc.total, reference.total)) alert('TOTAL_DIFERENTE', 'Total documento: '+cop(doc.total)+'; total esperado: '+cop(reference.total)+'; diferencia: '+(finite(doc.total)?cop(doc.total-reference.total):'sin determinar')+'.', null, null, 'error');
      if (!refs.length) alert('SIN_REGISTROS_LIQUIDABLES', 'El docente no tiene registros liquidables en el periodo.');
    }
    if (options.duplicateHash) alert('DOCUMENTO_DUPLICADO', 'Este archivo ya está registrado.', null, null, 'error');
    if (options.duplicateNumber) alert('CONSECUTIVO_REPETIDO', 'El consecutivo ya está registrado para este docente.', null, null, 'error');
    for (const a of alerts) { const decision = options.exceptions?.[a.id]; if (decision?.reason?.trim()) a.resolution = decision; }
    const pending = alerts.filter(a => !a.resolution && a.severity!=='info');
    return { version: VERSION, alerts, matches, ripCount: refs.length, documentCount: lines.length,
      ripTotal: reference?.total ?? null, ripBaseTotal: reference?.ripBaseTotal ?? reference?.total ?? null, additionalTotal: reference?.additionalTotal || 0, documentTotal: doc.total,
      difference: reference && finite(doc.total) ? doc.total - reference.total : null,
      status: pending.some(a => a.severity === 'error') ? 'No coincide' : pending.length ? 'Con alertas' : (alerts.some(a=>a.resolution) || reference?.additionalTotal > 0) ? 'Con excepciones' : 'Coincide' };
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
  function classLabel(line) {
    if (!line) return '';
    return [line.date || 'Sin fecha', line.start || 'Sin hora', line.service || 'Sin servicio', cop(line.amount)].join(' · ');
  }
  function explainAlert(a) {
    const titles = { RIP_SIN_COBRAR:'Clase de RIP sin asociación en la cuenta', CLASE_SIN_RIP:'Clase cobrada sin coincidencia en RIP',
      POSIBLE_FECHA_DIFERENTE:'Posible fecha equivocada', ASOCIACION_AMBIGUA:'Clase pendiente de asociar',
      VALOR_DIFERENTE:'El valor de esta clase no coincide', TARIFA_DIFERENTE:'La tarifa de esta clase no coincide',
      CANTIDAD_DECLARADA:'Revisa la cantidad escrita en la cuenta', SUMA_INTERNA:'Las clases no suman el total de la cuenta',
      CANTIDAD_RIP:'La cantidad de clases no coincide con RIP', TOTAL_DIFERENTE:'El total cobrado no coincide con el total esperado',
      INFORMACION_AMBIGUA:'Revisa la lectura de esta clase', INASISTENCIA_ESTUDIANTE:'Revisa la inasistencia del estudiante' };
    return { title: titles[a.code] || a.description, detail: [a.description,
      a.document ? 'Cuenta: ' + classLabel(a.document) + (a.document.end ? ' · termina ' + a.document.end : '') : '',
      a.rip ? 'RIP: ' + classLabel(a.rip) + (a.rip.end ? ' · termina ' + a.rip.end : '') : ''
    ].filter(Boolean).join('\n') };
  }
  // Explain saved results as well as new ones; never change links or approval.
  function reviewSummary(doc, reference, result) {
    const refs = reference?.classes || [], lines = doc.classes || [], matches = result.matches || [];
    const alerts = result.alerts || [];
    const issues = [];
    for (const m of matches) {
      if (m.status === 'match' && !alerts.some(a => a.line === m.line && a.line != null && !a.resolution && a.severity !== 'info')) continue;
      const d = m.line == null ? null : lines[m.line], r = m.ripIndex == null ? null : refs[m.ripIndex];
      const related = alerts.filter(a => !a.resolution && a.severity !== 'info' &&
        (m.line != null ? a.line === m.line : a.line == null && a.ripIndex === m.ripIndex));
      const proposed = matches.some(other => other.suggestedRipIndex === m.ripIndex || other.suggestedRipIndices?.includes(m.ripIndex));
      const title = !d ? (proposed ? 'RIP pendiente de confirmar asociación' : 'Clase de RIP sin asociación en la cuenta') : !r ? 'Clase cobrada sin asociación confirmada en RIP' : m.status === 'match' ? 'Revisa la observación de esta clase' : 'Esta clase no coincide';
      issues.push({ title, detail: [d ? 'Cuenta: ' + classLabel(d) : '', r ? 'RIP: ' + classLabel(r) : '',
        ...related.map(a => a.description)].filter(Boolean).join('\n') });
    }
    const difference = finite(doc.total) && finite(reference?.total) ? doc.total - reference.total : null;
    const money = difference === null ? 'Faltan datos para comparar los totales.' : same(difference, 0)
      ? 'La cuenta y RIP tienen el mismo total. Revisa las clases: el mismo valor no garantiza que coincidan.'
      : 'La cuenta cobra ' + cop(Math.abs(difference)) + (difference < 0 ? ' menos' : ' más') + ' que RIP.';
    const missing = matches.filter(m => m.line === null && m.status === 'missing');
    const extra = matches.filter(m => m.line != null && m.ripIndex === null);
    const uncertain = alerts.some(a => ['ASOCIACION_AMBIGUA','AGRUPACION_PENDIENTE','POSIBLE_FECHA_DIFERENTE'].includes(a.code)) || matches.some(m => m.suggestedRipIndex != null || m.suggestedRipIndices?.length);
    const allAmounts = lines.every(l => finite(l.amount)) && refs.every(r => finite(r.amount));
    const internalOK = allAmounts && same(lines.reduce((sum,l) => sum + l.amount,0),doc.total) && same(refs.reduce((sum,r) => sum+r.amount,0),reference?.total);
    const valuesOK = matches.filter(m => m.line != null && m.ripIndex != null).every(m => same(lines[m.line]?.amount,refs[m.ripIndex]?.amount));
    let cause = '';
    if (difference !== null && !same(difference,0)) {
      if (!uncertain && internalOK && valuesOK && difference < 0 && !extra.length && missing.length && same(missing.reduce((sum,m)=>sum+refs[m.ripIndex].amount,0),-difference))
        cause = 'La diferencia coincide con el valor de ' + missing.length + ' clase(s) de RIP sin asociar en la cuenta. Revisa las clases listadas abajo para confirmar si faltan en el documento o en su extracción.';
      else if (!uncertain && internalOK && valuesOK && difference > 0 && !missing.length && extra.length && same(extra.reduce((sum,m)=>sum+lines[m.line].amount,0),difference))
        cause = 'La diferencia coincide con ' + extra.length + ' clase(s) cobrada(s) sin asociación en RIP. Confirma si falta el registro en RIP o si sobra en la cuenta.';
      else cause = 'El total por sí solo no permite concluir que falta o sobra una clase. Revisa asociaciones, fechas, valores y suma interna.';
    }
    if (finite(doc.declaredCount) && doc.declaredCount !== lines.length)
      issues.push({title:'Cantidad declarada distinta del desglose',detail:'La cuenta declara '+doc.declaredCount+' clases; se extrajeron '+lines.length+'. Revisa el documento original.'});
    if (lines.every(l=>finite(l.amount)) && finite(doc.total) && !same(lines.reduce((sum,l)=>sum+l.amount,0),doc.total))
      issues.push({title:'La suma interna no coincide',detail:'Las clases extraídas suman '+cop(lines.reduce((sum,l)=>sum+l.amount,0))+'; la cuenta declara '+cop(doc.total)+'. Revisa valores o filas omitidas en la extracción.'});
    return { money: reference?.additionalTotal > 0 ? money.replace('que RIP.', 'que el total a pagar (RIP + valores adicionales).').replace('La cuenta y RIP tienen el mismo total.', 'La cuenta coincide con el total a pagar (RIP + valores adicionales).') : money, cause, issues };
  }
  function correctionMessage(doc, alerts) {
    return 'Hola, ' + (doc.teacherName || 'profe') + '. Esperamos que estés muy bien.\n\nDurante la revisión de tu cuenta de cobro encontramos los siguientes datos que necesitamos confirmar:\n\n' +
      alerts.map(a => '- ' + explainAlert(a).detail).join('\n') +
      '\n\nTe agradecemos revisar esta información y enviarnos la cuenta de cobro corregida o la aclaración correspondiente para continuar con el proceso.\n\nMuchas gracias.';
  }
  return { VERSION, norm, date, time, similarity, identify, reconcile, amountInWords, correctionMessage, classLabel, explainAlert, reviewSummary };
});
