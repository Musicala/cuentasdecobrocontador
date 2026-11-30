const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function app() {
 const context = vm.createContext({ window: { RIP_CONFIG: { IDX: { FECHA: 4, DOCENTE: 7, CANT: 14, CAT: 15 }, DEFAULT_TARIFAS: {} } }, document: { querySelector: () => ({}) }, localStorage: { getItem: () => null }, structuredClone });
 const source = fs.readFileSync('app.js', 'utf8').replace(/\r\n/g, '\n');
 vm.runInContext(source.slice(0, source.lastIndexOf('try {\n  setup();')), context);
 return context;
}
for (const family of ['MS', 'MH', 'MV']) {
 test(`${family}: grupal de un integrante se cobra personalizada; dos siguen grupal`, () => {
  const c = app(); c.record = { clasificacion: `${family} G` };
  assert.equal(vm.runInContext('finalCategory(record, 1)', c), `${family} P`);
  assert.equal(vm.runInContext('finalCategory(record, 2)', c), `${family} G`);
  c.record = { clasificacion: `${family} P` };
  assert.equal(vm.runInContext('finalCategory(record, 2)', c), `${family} P`);
 });
}
test('aplica a pagos, talleres y filas antiguas', () => {
 const c = app();
 for (const record of [{ tipo: 'PAGO', servicio: 'MS G' }, { servicio: 'Taller Musicala Sede' }, { row: Object.assign([], { 15: 'MS G' }) }]) {
  c.record = record;
  assert.equal(vm.runInContext('finalCategory(record, 1)', c), 'MS P');
  assert.equal(vm.runInContext('finalCategory(record, 2)', c), 'MS G');
 }
});
test('clasifica según integrantes de cada sesión y cuenta la grupal una sola vez', () => {
 const c = app();
 vm.runInContext(`firestoreDocsById = new Map([
 ['a', { claseId: 'individual', docente: 'Ana', estudiante: 'Uno', clasificacion: 'MS G', cantidad: 1 }],
 ['b', { claseId: 'grupo', docente: 'Ana', estudiante: 'Dos', clasificacion: 'MS G', cantidad: 1 }],
 ['c', { claseId: 'grupo', docente: 'Ana', estudiante: 'Tres', clasificacion: 'MS G', cantidad: 1 }]
 ]);`, c);
 const rows = vm.runInContext('getFirestoreRows()', c);
 assert.deepEqual(Array.from(rows, r => r[15]), ['MS P', 'MS G', 'MS G']);
 assert.deepEqual(Array.from(rows, r => r[14]), [1, 1, 0]);
});
test('taller empresarial es grupal incluso con una sola fila y sin importar el prefijo', () => {
 const c=app();
 for(const servicio of ['MH Taller Empresarial','MS: Taller empresarial','MV Taller corporativo']){
  c.record={servicio,clasificacion:'MH P'};
  assert.equal(vm.runInContext('finalCategory(record,1)',c),'MS G');
  assert.equal(vm.runInContext('finalCategory(record,3)',c),'MS G');
 }
 c.record={servicio:'MH: Guitarra',clasificacion:'MH G'};
 assert.equal(vm.runInContext('finalCategory(record,1)',c),'MH P');
});
test('identificadores compuestos normalizan mayúsculas tildes fecha y hora',()=>{
 const c=app();c.rows=[
 {classUniqueId:'2026-11-05|ms: musikids - artes plasticas|18:00|leydy diaz'},
 {fecha:'05/11/2026',hora:'6:00 p. m.',servicio:'MS: Musikids - Artes plásticas',profesor:'Leydy Díaz'}
 ];
 assert.equal(vm.runInContext('classCountKey(rows[0])',c),vm.runInContext('classCountKey(rows[1])',c));
});
test('canceladas explícitas se excluyen sin interpretar observaciones como cancelación',()=>{
 const c=app();c.rows=[
 {tipo:'Clase',comentario:'CANCELED · [OBJECT OBJECT]'},
 {tipo:'Clase',wixStatus:'CANCELLED'},
 {tipo:'Clase',estado:'Cancelada'},
 {tipo:'Clase',comentario:'No cancelada'},
 {tipo:'Pago',estado:'Cancelado'},
 {tipo:'Clase',comentario:'No avisó con anticipación de la cancelación'}
 ];
 assert.deepEqual(Array.from(vm.runInContext('rows.map(isCanceledRecord)',c)),[true,true,true,false,false,false]);
});

test('No se presentó no aparece en el detalle grupal ni consume la cantidad de la sesión',()=>{
 const c=app();
 vm.runInContext(`firestoreDocsById = new Map([
 ['ausente',{claseId:'grupo',docente:'Ana',estudiante:'Ausente',clasificacion:'MS G',comentario:'No se presentó',cantidad:1}],
 ['presente',{claseId:'grupo',docente:'Ana',estudiante:'Presente',clasificacion:'MS G',comentario:'Reservado',cantidad:1}]
 ]);`,c);
 const rows=vm.runInContext('getFirestoreRows()',c);
 assert.equal(rows.length,1); assert.equal(rows[0][3],'Presente'); assert.equal(rows[0][14],1);
 assert.equal(rows[0][15],'MS G'); assert.equal(rows[0]._reference.participantCount,2);
 assert.deepEqual(Array.from(rows[0]._reference.sourceIds),['presente']);
});
test('único participante ausente cuenta; varios ausentes no generan clase',()=>{
 const c=app();
 vm.runInContext(`firestoreDocsById = new Map([
 ['a',{claseId:'solo',docente:'Ana',estudiante:'Uno',clasificacion:'MS G',comentario:'NO SE PRESENTO',cantidad:1}]
 ]);`,c);
 let rows=vm.runInContext('getFirestoreRows()',c);
 assert.equal(rows.length,1); assert.equal(rows[0][14],1); assert.equal(rows[0][15],'MS P');
 vm.runInContext(`firestoreDocsById.set('b',{claseId:'solo',docente:'Ana',estudiante:'Dos',clasificacion:'MS G',comentario:'No se presentó',cantidad:1})`,c);
 assert.equal(vm.runInContext('getFirestoreRows().length',c),0);
});
