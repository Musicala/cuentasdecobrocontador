process.env.TZ='America/Bogota';
const { test }=require('node:test');
const assert=require('node:assert/strict');
const {calculateReference,hash}=require('../backend/reference.cjs');
const period={from:'2026-10-26',to:'2026-11-25'};
const record=extra=>({docente:'Ana',fecha:'2026-11-12',hora:'09:00',horaFin:'10:00',servicio:'MS P',cantidad:1,year:2026,...extra});
const calculate=(records,rates={defaults:{'MS P':30000,'MS G':20000}},jornadas=[])=>calculateReference({records,rates,jornadas,period});
test('backend ejecuta el calculador original y reutiliza tarifas por docente',()=>{
  const s=calculate([['a',record()]],{defaults:{'MS P':30000},docentes:{ANA:{docente:'Ana',rates:{'MS P':36000}}}});
  assert.equal(s.teachers[0].total,36000);assert.equal(s.teachers[0].classes[0].amount,36000);assert.equal(s.teachers[0].classes[0].id,'a');
});
test('grupales se liquidan una vez y una sola persona conserva clasificación personalizada',()=>{
  const s=calculate([['a',record({claseId:'grupo',clasificacion:'MS G'})],['b',record({claseId:'grupo',clasificacion:'MS G'})]]);
  assert.equal(s.teachers[0].classes.length,1);assert.equal(s.teachers[0].total,20000);
  assert.equal(s.teachers[0].classes[0].participantCount,2);assert.equal(s.teachers[0].classes[0].sourceIds.length,2);
  const one=calculate([['a',record({claseId:'solo',clasificacion:'MS G'})]]);
  assert.equal(one.teachers[0].total,30000);
});
test('jornadas por franja reemplazan solo las clases correspondientes',()=>{
  const s=calculate([['a',record()],['b',record({hora:'13:00',horaFin:'14:00'})]],undefined,[{docente:'Ana',fecha:'2026-11-12',desde:'09:00',hasta:'12:00',valor:100000}]);
  assert.equal(s.teachers[0].total,130000);assert.equal(s.teachers[0].classes.length,2);
  assert.equal(s.teachers[0].classes.reduce((s,c)=>s+c.amount,0),130000);
});
test('jornada de varios días se liquida una sola vez',()=>{
  const s=calculate([['a',record()],['b',record({fecha:'2026-11-13'})]],undefined,[{docente:'Ana',fecha:'2026-11-12',fechaHasta:'2026-11-13',valor:150000}]);
  assert.equal(s.teachers[0].total,150000);assert.equal(s.teachers[0].classes.length,1);
});
test('jornada sin franja no usa la hora de la primera clase como horario oficial',()=>{
  const s=calculate([['a',record({hora:'15:00'})]],undefined,[{docente:'Ana',fecha:'2026-11-12',valor:150000}]);
  assert.equal(s.teachers[0].classes[0].start,null);assert.equal(s.teachers[0].classes[0].amount,150000);
});
test('hash detecta cambios del RIP y no cambia al reconciliar una copia igual',()=>{
  const s=calculate([['a',record()]]), same=calculate([['a',record()]]);
  assert.equal(hash(s),hash(same));assert.notEqual(hash(s),hash(calculate([['a',record({cantidad:2})]])));
});
test('no migra ni escribe tarifas, jornadas, RIP o Flujo al calcular en backend',()=>{
  const input=record(),before=JSON.stringify(input);calculate([['a',input]]);
  assert.equal(JSON.stringify(input),before);
});
test('empresarial usa tarifa grupal de cada docente y no duplica integrantes',()=>{
  const s=calculate([['a',record({servicio:'MH Taller Empresarial',claseId:'empresa'})],
    ['b',record({servicio:'MH Taller Empresarial',claseId:'empresa'})],
    ['c',record({docente:'Luis',servicio:'MH Taller Empresarial',claseId:'otra-empresa'})]],
    {defaults:{'MS G':44000,'MH P':36000},docentes:{ANA:{docente:'Ana',rates:{'MS G':48000}},LUIS:{docente:'Luis',rates:{'MS G':42000}}}});
  assert.equal(s.teachers.find(t=>t.id==='ANA').total,48000);
  assert.equal(s.teachers.find(t=>t.id==='ANA').classes.length,1);
  assert.equal(s.teachers.find(t=>t.id==='LUIS').total,42000);
  assert.equal(s.teachers.find(t=>t.id==='LUIS').classes[0].category,'MS G');
});
test('sesión con clave histórica y filas nuevas se agrupa una sola vez',()=>{
  const s=calculate([['a',record({classUniqueId:'2026-11-12|ms: piano|09:00|ana',servicio:'MS: Piano',clasificacion:'MS G'})],
    ['b',record({servicio:'MS: Piáno',clasificacion:'MS G'})],['c',record({servicio:'ms: piano',clasificacion:'MS G'})]]);
  assert.equal(s.teachers[0].classes.length,1);assert.equal(s.teachers[0].classes[0].category,'MS G');
  assert.equal(s.teachers[0].classes[0].participantCount,3);assert.equal(s.teachers[0].total,20000);
});
test('cancelada no es clase activa; una jornada independiente sigue identificada como configuración',()=>{
  const s=calculate([['canceled',record({tipo:'Clase',comentario:'CANCELED · [OBJECT OBJECT]'})]],undefined,
    [{docente:'Ana',fecha:'2026-11-12',desde:'08:00',hasta:'20:00',valor:1}]);
  assert.equal(s.teachers[0].classes.length,1);assert.equal(s.teachers[0].classes[0].unlinkedJornada,true);
  assert.equal(s.teachers[0].classes[0].origin,'jornada_configurada');assert.equal(s.teachers[0].total,1);
  assert.match(s.teachers[0].classes[0].service,/sin clases RIP/);
});
test('clase cancelada no aumenta integrantes de una sesión activa',()=>{
  const s=calculate([['a',record({tipo:'Clase',servicio:'MS: Piano',clasificacion:'MS G'})],
    ['b',record({tipo:'Clase',servicio:'MS: Piano',clasificacion:'MS G',wixStatus:'CANCELED'})]]);
  assert.equal(s.teachers[0].classes.length,1);assert.equal(s.teachers[0].classes[0].category,'MS P');
  assert.equal(s.teachers[0].classes[0].participantCount,1);assert.equal(s.teachers[0].total,30000);
});

test('referencia excluye ausentes de grupos y conserva la excepción del participante único',()=>{
 const group=calculate([['a',record({claseId:'grupo',clasificacion:'MS G',comentario:'No se presentó'})],['b',record({claseId:'grupo',clasificacion:'MS G',comentario:'Reservado'})]]);
 assert.equal(group.teachers[0].total,20000); assert.equal(group.teachers[0].classes[0].id,'b');
 assert.deepEqual(group.teachers[0].classes[0].sourceIds,['b']);
 const allAbsent=calculate([['a',record({claseId:'grupo',comentario:'No se presentó'})],['b',record({claseId:'grupo',comentario:'No se presentó'})]]);
 assert.equal(allAbsent.teachers.flatMap(t=>t.classes).length,0);
 const solo=calculate([['a',record({claseId:'solo',clasificacion:'MS G',comentario:'No se presentó'})]]);
 assert.equal(solo.teachers[0].total,30000);
});
