const { test } = require('node:test');
const assert = require('node:assert/strict');
const E = require('../conciliacion-engine.js');
const S = require('../conciliacion-schema.js');
const period = { from:'2026-10-26', to:'2026-11-25' };
const line = extra => ({ service:'Danza Urbana',date:'2026-11-12',start:'09:00',end:'10:00',durationMinutes:60,
  modality:'Presencial',classType:null,rate:36000,amount:36000,attendance:null,notes:null,page:1,originalText:'Clase Danza Urbana',ambiguous:false,...extra });
const document = extra => ({teacherName:'Erika Tatiana López Yate',identification:'123',accountNumber:'003',issuedOn:'2026-11-25',
  recipient:'Musicala',recipientTaxId:null,periodFrom:period.from,periodTo:period.to,declaredCount:1,total:36000,
  totalWords:'Treinta y seis mil pesos',signaturePresent:true,notes:null,classes:[line()],...extra});
const reference = extra => ({id:'ERIKA',name:'Erika Tatiana López Yate',identifications:['123'],aliases:[],total:36000,classes:[line({id:'rip-1'})],...extra});
const codes = r => r.alerts.map(a => a.code);
test('una cuenta correcta coincide sin aprobarse automáticamente', () => {
  const result = E.reconcile(document(), reference(), period);
  assert.equal(result.status,'Coincide'); assert.equal(result.matches[0].ripIndex,0); assert.equal(result.approved,undefined);
});
test('total correcto con clase equivocada no se aprueba', () => {
  const result = E.reconcile(document({classes:[line({date:'2026-11-13'})]}),reference(),period);
  assert.ok(codes(result).includes('CLASE_SIN_RIP')); assert.ok(codes(result).includes('RIP_SIN_COBRAR')); assert.equal(result.difference,0); assert.equal(result.status,'No coincide');
});
test('clase adicional y omisión se detectan en ambas direcciones', () => {
  const extra = E.reconcile(document({classes:[line(),line({date:'2026-11-14'})],declaredCount:2,total:72000}),reference(),period);
  assert.ok(codes(extra).includes('CLASE_SIN_RIP'));
  const missing = E.reconcile(document(),reference({classes:[line(),line({date:'2026-11-14'})],total:72000}),period);
  assert.ok(codes(missing).includes('RIP_SIN_COBRAR')); assert.equal(missing.difference,-36000);
});
test('tarifa diferente conserva el valor del RIP', () => {
  const result = E.reconcile(document({classes:[line({amount:44000,rate:44000})],total:44000}),reference(),period);
  assert.ok(codes(result).includes('TARIFA_DIFERENTE')); assert.ok(codes(result).includes('VALOR_DIFERENTE')); assert.equal(result.ripTotal,36000);
});
test('fechas imposibles se conservan sin normalización silenciosa', () => {
  assert.equal(E.date('31/11/2026'),null); assert.equal(E.date('19/09/2026'),'2026-09-19');
  const doc=document({classes:[line({date:'31/11/2026'})]});
  assert.ok(codes(E.reconcile(doc,reference(),period)).includes('FECHA_INVALIDA')); assert.equal(doc.classes[0].date,'31/11/2026');
});
test('identidad exacta por identificación y nombre sin tildes', () => {
  assert.equal(E.identify(document(),[reference()]).teacherId,'ERIKA');
  assert.equal(E.identify(document({identification:null,teacherName:'ERIKA TATIANA LOPEZ YATE'}),[reference()]).teacherId,'ERIKA');
});
test('nombres similares y evidencia de archivo solo proponen candidatos', () => {
  const teachers=[reference(),reference({id:'OTRA',name:'Erika López Gómez',identifications:['456']})];
  assert.equal(E.identify(document({identification:null,teacherName:'Erika Lopez'}),teachers).teacherId,null);
  assert.equal(E.identify(document({identification:null,teacherName:null}),teachers,'cuenta_Erika_Lopez.pdf').teacherId,null);
});
test('identificación contradictoria bloquea la asignación', () => {
  const result=E.identify(document({teacherName:'Otra Profesora',identification:'123'}),[reference()]);
  assert.equal(result.teacherId,null); assert.equal(result.code,'IDENTIFICACION_CONTRADICTORIA');
  assert.equal(E.identify(document({identification:'999'}),[reference()]).code,'IDENTIFICACION_CONTRADICTORIA');
});
test('alias manual confirmado se reutiliza y puede corregirse', () => {
  assert.equal(E.identify(document({identification:null,teacherName:'Erika Lopez'}),[reference()],'',{'ERIKA LOPEZ':'ERIKA'}).teacherId,'ERIKA');
});
test('dos filas no pueden consumir el mismo registro de RIP', () => {
  const r=E.reconcile(document({classes:[line(),line()],declaredCount:2,total:72000}),reference(),period);
  assert.equal(r.matches.filter(m=>m.ripIndex===0).length,1); // only the unmatched RIP evidence row
  assert.equal(r.matches.filter(m=>m.line!==null && m.ripIndex!==null).length,0);
  assert.ok(codes(r).includes('CLASE_DUPLICADA'));
});
test('asociación manual uno a uno conserva las diferencias de dinero', () => {
  const doc=document({classes:[line({service:'Danza U.',amount:44000})],total:44000});
  const r=E.reconcile(doc,reference(),period,{links:{0:0}});
  assert.equal(r.matches[0].ripIndex,0); assert.ok(codes(r).includes('VALOR_DIFERENTE')); assert.ok(codes(r).includes('SERVICIO_DIFERENTE'));
});
test('excepciones tienen motivo y no transforman el resultado en coincidencia exacta', () => {
  const r=E.reconcile(document({signaturePresent:null}),reference(),period,{exceptions:{'FIRMA_NO_CONFIRMADA::':{reason:'Firma verificada en original',email:'admin'}}});
  assert.equal(r.status,'Con excepciones'); assert.ok(r.alerts[0].resolution);
});
test('cuenta duplicada y consecutivo repetido generan bloqueo', () => {
  const r=E.reconcile(document(),reference(),period,{duplicateHash:true,duplicateNumber:true});
  assert.ok(codes(r).includes('DOCUMENTO_DUPLICADO')); assert.ok(codes(r).includes('CONSECUTIVO_REPETIDO'));
});
test('jornada fija no se transforma en pago por horas', () => {
  const ref=reference({classes:[line({amount:150000,rate:null,special:true})],total:150000});
  const r=E.reconcile(document({classes:[line({amount:150000,rate:null})],total:150000,totalWords:'ciento cincuenta mil pesos'}),ref,period);
  assert.equal(r.difference,0); assert.ok(codes(r).includes('JORNADA_ESPECIAL')); assert.ok(!codes(r).includes('VALOR_DIFERENTE'));
});
test('cuenta de docente sin registros liquidables necesita revisión', () => {
  assert.ok(codes(E.reconcile(document(),reference({classes:[],total:0}),period)).includes('SIN_REGISTROS_LIQUIDABLES'));
});
test('caso Erika: 13 clases y $500.000 conserva 19/09 y detecta cruce, duración y asistencia', () => {
  const classes=Array.from({length:13},(_,i)=>line({date:'2026-11-'+String(i+1).padStart(2,'0'),amount:i<9?36000:44000,rate:i<9?36000:44000}));
  classes[0].date='19/09/2026'; classes[10].date='2026-11-12'; classes[10].start='09:30';classes[10].end='10:30';
  classes[1].end='11:00';classes[1].durationMinutes=120;classes[2].attendance='Inasistencia estudiante';
  const doc=document({classes,declaredCount:13,total:500000,totalWords:'quinientos mil pesos'});
  const r=E.reconcile(doc,reference({classes:classes.map(l=>({...l,date:E.date(l.date)==='2026-09-19'?'2026-11-19':l.date})),total:500000}),period);
  assert.equal(r.difference,0);assert.ok(codes(r).includes('FECHA_FUERA_PERIODO'));assert.ok(codes(r).includes('CRUCE_HORARIOS'));
  assert.ok(codes(r).includes('INASISTENCIA_ESTUDIANTE'));assert.equal(doc.classes[0].date,'19/09/2026');assert.notEqual(r.status,'Coincide');
});
test('validación de esquema rechaza tipos, campos y omisiones', () => {
  S.validate(document()); assert.throws(()=>S.validate({...document(),extra:'x'})); assert.throws(()=>S.validate(document({total:'36000'})));
  const d=document();delete d.signaturePresent;assert.throws(()=>S.validate(d));
});
test('total en letras se comprueba de forma determinística y conservadora', () => {
  assert.equal(E.amountInWords('Quinientos mil pesos colombianos'),500000);
  assert.equal(E.amountInWords('Un millón doscientos treinta y cuatro mil quinientos sesenta y siete pesos'),1234567);
  assert.equal(E.amountInWords('dos dos pesos'),null);assert.equal(E.amountInWords('mil mil pesos'),null);
  assert.ok(codes(E.reconcile(document({totalWords:'cuarenta mil pesos'}),reference(),period)).includes('TOTAL_LETRAS'));
});
test('mensajes solo incluyen las alertas explícitamente seleccionadas', () => {
  const message=E.correctionMessage(document(),[{description:'Fecha fuera del periodo.'}]);
  assert.ok(message.includes('- Fecha fuera del periodo.')); assert.ok(!message.includes('tarifa'));
});
test('horarios AM/PM y horas inválidas', () => {
  assert.equal(E.time('9:30 p. m.'),1290);assert.equal(E.time('12:00 AM'),0);assert.equal(E.time('25:00'),null);assert.equal(E.time('13:00 PM'),null);
});
test('nombre completo identifica un nombre RIP más corto solo si es único',()=>{
  const teachers=[reference({name:'Erika Tatiana López',identifications:[]})];
  assert.equal(E.identify(document(),teachers).teacherId,'ERIKA');
  assert.equal(E.identify(document(),teachers.concat(reference({id:'OTHER',name:'Erika López',identifications:[]}))).teacherId,null);
});
test('una identidad sin clases no oculta otra variante del nombre con registros',()=>{
  const teachers=[reference({id:'FULL',name:'Tania Isabel Gómez Gómez',classes:[],total:0}),reference({id:'SHORT',name:'Isabel Gómez Gómez'})];
  const r=E.identify({teacherName:'Tania Isabel Gómez Gómez'},teachers);
  assert.equal(r.teacherId,null);assert.equal(r.code,'IDENTIDAD_AMBIGUA');assert.ok(r.candidates.includes('SHORT'));
});
test('prefijos y etiquetas del servicio no impiden comparar fecha y valor',()=>{
  const doc=document({classes:[line({service:'Piano',amount:36000})]});
  const ref=reference({classes:[line({service:'MS: Piano (Personalizada)',amount:30000,rate:30000,category:'MS P',participantCount:1})],total:30000});
  const r=E.reconcile(doc,ref,period);
  assert.equal(r.matches[0].ripIndex,0);assert.ok(codes(r).includes('VALOR_DIFERENTE'));assert.ok(!codes(r).includes('SERVICIO_DIFERENTE'));
  assert.match(r.alerts.find(a=>a.code==='VALOR_DIFERENTE').description,/36.000/);
});
test('misma fecha y hora compara importes aunque los servicios requieran confirmación',()=>{
  const r=E.reconcile(document({classes:[line({service:'Kick Boxing',amount:44000})]}),reference({classes:[line({service:'MH Taller Empresarial',amount:36000})]}),period);
  assert.equal(r.matches[0].ripIndex,0);assert.ok(codes(r).includes('SERVICIO_DIFERENTE'));assert.ok(codes(r).includes('VALOR_DIFERENTE'));
});
test('fecha diferente solo sugiere registro sin consumirlo ni corregirla',()=>{
  const doc=document({classes:[line({date:'2026-09-19'})]});
  const r=E.reconcile(doc,reference({classes:[line({date:'2026-11-19'})]}),period);
  assert.equal(r.matches[0].ripIndex,null);assert.equal(r.matches[0].suggestedRipIndex,0);
  assert.ok(codes(r).includes('POSIBLE_FECHA_DIFERENTE'));assert.ok(codes(r).includes('RIP_SIN_COBRAR'));assert.equal(doc.classes[0].date,'2026-09-19');
});
test('cambio de hora no impide detectar la diferencia con el mismo servicio y fecha',()=>{
  const r=E.reconcile(document({classes:[line({start:'09:30'})]}),reference(),period);
  assert.equal(r.matches[0].ripIndex,0);assert.ok(codes(r).includes('HORARIO_DIFERENTE'));
});
test('clasificación grupal declarada se contrasta con integrantes y tarifa del profe',()=>{
  const r=E.reconcile(document({classes:[line({classType:'Grupal',amount:44000,rate:44000})]}),
    reference({classes:[line({category:'MS P',participantCount:1,amount:36000,rate:36000})]}),period);
  assert.ok(codes(r).includes('CLASIFICACION_DIFERENTE'));assert.ok(codes(r).includes('TARIFA_DIFERENTE'));
});
test('dos bloques explícitos se proponen como agrupación sin inventar sobrecobro',()=>{
  const d=document({total:112000,classes:[line({start:'08:30',end:'12:00',amount:112000,rate:112000,notes:'Clase dividida en dos bloques'})]});
  const r=E.reconcile(d,reference({total:112000,classes:[line({start:'08:30',amount:56000}),line({start:'10:30',amount:56000})]}),period);
  assert.ok(codes(r).includes('AGRUPACION_PENDIENTE'));assert.ok(!codes(r).includes('VALOR_DIFERENTE'));
  assert.equal(r.matches[0].ripIndex,null);assert.equal(r.matches[0].suggestedRipIndices.length,2);
});
test('hora final ausente no exige justificar ni asociar manualmente si fecha inicio y valor coinciden',()=>{
  const r=E.reconcile(document({classes:[line({end:null})]}),reference({classes:[line({end:null})]}),period);
  assert.equal(r.status,'Coincide');assert.equal(r.matches[0].status,'match');assert.equal(r.matches[0].ripIndex,0);
  assert.ok(r.alerts.some(a=>a.code==='HORARIO_PARCIAL'&&a.severity==='info'));
});
test('horario parcial no oculta un valor diferente',()=>{
  const r=E.reconcile(document({classes:[line({end:null,amount:44000})],total:44000}),reference({classes:[line({end:null})]}),period);
  assert.equal(r.status,'No coincide');assert.ok(codes(r).includes('VALOR_DIFERENTE'));
});
test('jornada ya configurada que coincide se asocia sin justificarla nuevamente',()=>{
  const r=E.reconcile(document({classes:[line({special:true,end:null})]}),reference({classes:[line({special:true,end:null})]}),period);
  assert.equal(r.status,'Coincide');assert.equal(r.matches[0].status,'match');
});
test('cantidad positiva de asistentes no es una novedad que deba justificarse',()=>{
  const r=E.reconcile(document({classes:[line({attendance:'3',end:null})]}),reference({classes:[line({end:null})]}),period);
  assert.equal(r.status,'Coincide');assert.ok(!codes(r).includes('NOVEDAD_ASISTENCIA'));
});
test('personalizada sin horario equivale a MS P y se concilia por fecha y tarifa del docente',()=>{
 const d=document({total:30000,totalWords:'treinta mil pesos',classes:[line({service:'Personalizada',modality:'Personalizada',start:null,end:null,amount:30000,rate:30000})]});
 const r=E.reconcile(d,reference({total:30000,classes:[line({service:'MS: Canto (personalizada)',category:'MS P',rate:30000,amount:30000})]}),period);
 assert.equal(r.matches[0].ripIndex,0);assert.equal(r.matches[0].status,'match');assert.equal(r.status,'Coincide');
 assert.ok(!codes(r).includes('SERVICIO_DIFERENTE'));assert.equal(d.classes[0].start,null);
});
test('clases de música sin horario se asocia a la única fecha y valor compatibles',()=>{
 const r=E.reconcile(document({classes:[line({service:'Clases de música',modality:null,start:null,end:null})]}),
 reference({classes:[line({service:'MS: Canto (personalizada)',category:'MS P'})]}),period);
 assert.equal(r.matches[0].status,'match');assert.equal(r.matches[0].ripIndex,0);assert.ok(!codes(r).includes('DATOS_INCOMPLETOS'));
});
test('misma fecha distingue grupal y personalizada por clasificación y valor',()=>{
 const d=document({declaredCount:2,total:80000,totalWords:'ochenta mil pesos',classes:[
 line({service:'Personalizada',modality:null,start:null,end:null}),line({service:'Grupal',modality:null,start:null,end:null,amount:44000,rate:44000})]});
 const r=E.reconcile(d,reference({total:80000,classes:[
 line({service:'MS: Piano',category:'MS P'}),line({service:'MS: Canto',category:'MS G',amount:44000,rate:44000})]}),period);
 assert.equal(r.matches.filter(m=>m.line!==null&&m.ripIndex!==null).length,2);assert.equal(new Set(r.matches.map(m=>m.ripIndex)).size,2);
});
test('valor por sí solo no asocia una fecha distinta ni dos candidatos equivalentes',()=>{
 const d=document({classes:[line({service:'Personalizada',start:null,end:null})]});
 const r=E.reconcile(d,reference({classes:[line({category:'MS P'}),line({category:'MS P',service:'MS: Piano'})]}),period);
 assert.equal(r.matches[0].ripIndex,null);assert.ok(codes(r).includes('ASOCIACION_AMBIGUA'));
 const other=E.reconcile(d,reference({classes:[line({category:'MS P',date:'2026-11-13'})]}),period);
 assert.equal(other.matches[0].ripIndex,null);
});
test('una tarifa diferente sigue siendo inconsistencia aunque la fecha sea única',()=>{
 const r=E.reconcile(document({classes:[line({service:'Personalizada',start:null,end:null,amount:44000,rate:44000})],total:44000}),
 reference({classes:[line({category:'MS P'})]}),period);
 assert.equal(r.matches[0].ripIndex,0);assert.ok(codes(r).includes('VALOR_DIFERENTE'));assert.ok(codes(r).includes('TARIFA_DIFERENTE'));
});
test('referencia genérica MS P conserva su tarifa sin exigir un instrumento',()=>{
 const r=E.reconcile(document({classes:[line({service:'Piano',start:null,end:null})]}),reference({classes:[line({service:'MS P',category:'MS P'})]}),period);
 assert.equal(r.matches[0].ripIndex,0);assert.equal(r.matches[0].status,'match');assert.ok(!codes(r).includes('SERVICIO_DIFERENTE'));
});

test('resumen explica menor cobro por clase sin asociación con datos concretos', () => {
  const ref=reference({classes:[line(),line({date:'2026-11-14'})],total:72000});
  const doc=document(); const summary=E.reviewSummary(doc,ref,E.reconcile(doc,ref,period));
  assert.match(summary.money,/36.000 menos/);
  assert.match(summary.cause,/coincide con el valor de 1 clase/);
  assert.ok(summary.issues.some(i=>i.detail.includes('2026-11-14') && i.detail.includes('Danza Urbana')));
});
test('resumen explica mayor cobro y no atribuye tarifas o ambigüedades a clases faltantes', () => {
  const doc=document({classes:[line(),line({date:'2026-11-14',start:'11:00',end:'12:00',service:'Piano'})],declaredCount:2,total:72000});
  let summary=E.reviewSummary(doc,reference(),E.reconcile(doc,reference(),period));
  assert.match(summary.money,/36.000 más/); assert.match(summary.cause,/clase\(s\) cobrada/);
  const expensive=document({classes:[line({amount:44000})],total:44000});
  summary=E.reviewSummary(expensive,reference(),E.reconcile(expensive,reference(),period));
  assert.match(summary.cause,/no permite concluir/);
  const wrongDate=document({classes:[line({date:'2026-10-12'})],total:36000});
  summary=E.reviewSummary(wrongDate,reference({total:72000}),E.reconcile(wrongDate,reference({total:72000}),period));
  assert.match(summary.cause,/no permite concluir/);
});
test('mensaje de corrección incluye clase, fecha y valor sin abrir datos técnicos', () => {
  const doc=document({classes:[line({amount:44000})],total:44000});
  const result=E.reconcile(doc,reference(),period);
  assert.match(E.correctionMessage(doc,result.alerts),/Cuenta: 2026-11-12 · 09:00 · Danza Urbana · \$44.000/);
});

test('adicional se compara con total esperado, conserva base RIP y requiere revisión individual',()=>{
 const doc=document({total:72000,totalWords:'Setenta y dos mil pesos'});
 const ref=reference({total:72000,ripBaseTotal:36000,additionalTotal:36000,additionalItems:[{amount:36000,reason:'Excepción'}]});
 const result=E.reconcile(doc,ref,period);
 assert.equal(result.difference,0);assert.equal(result.ripBaseTotal,36000);assert.equal(result.additionalTotal,36000);
 assert.equal(result.ripCount,1);assert.ok(result.status!=='Coincide');
 assert.match(E.reviewSummary(doc,ref,result).money,/valores adicionales/);
});
