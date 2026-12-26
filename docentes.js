/* Portal de cuentas: no direct Firestore reads or client-side liquidation. */
(() => {
  'use strict';
  const $=s=>document.querySelector(s), h=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=v=>'$'+Number(v||0).toLocaleString('es-CO',{maximumFractionDigits:2});
  const number=v=>Number(v||0).toLocaleString('es-CO',{maximumFractionDigits:2});
  const names={draft:'Sin radicar',submitted:'En revisión',returned:'Por corregir',approved:'Aprobada',stale:'Desactualizada',open:'Pendiente',resolved:'Resuelta'};
  let role=null, data=null, selected=null, epoch=0, busy=false, tab='review', reviewAction=null, reviewReport=null;
  const periodLabel=p=>p?`${p.from} al ${p.to}`:'';
  const badge=s=>`<span class="badge ${h(s)}">${h(names[s]||s)}</span>`;
  const setNotice=(message='',type='')=>{const n=$('#notice');n.hidden=!message;n.textContent=message;n.className='notice '+type;};
  const setBusy=v=>{busy=v;document.querySelectorAll('#periodForm input,#periodForm button,#periodForm select').forEach(el=>el.disabled=v);document.querySelectorAll('button[data-action],dialog button[type="submit"],#settings button[type="submit"]').forEach(b=>b.disabled=v||b.dataset.disabled==='1');};
  const dateParts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  const monthDate=new Date(Date.UTC(+dateParts.year,+dateParts.month-1+(+dateParts.day>25?1:0),1));
  $('#month').value=monthDate.toISOString().slice(0,7);
  if(!window.firebase){setNotice('No fue posible cargar Firebase. Comprueba la conexión y vuelve a abrir el portal.','error');
    $('#signIn').disabled=true; return;}
  const fApp=firebase.apps.length?firebase.app():firebase.initializeApp(window.RIP_CONFIG.FIREBASE_CONFIG);
  const auth=fApp.auth(), fn=fApp.functions('us-central1').httpsCallable('portalCuentasDocentes',{timeout:120000});
  let activePeriod=null;
  const periodFields=()=>({from:$('#periodFrom').value,to:$('#periodTo').value});
  const call=async(payload)=> (await fn({month:$('#month').value,...(activePeriod?{period:activePeriod}:{}),...payload})).data;
  function showPeriod(period){
    activePeriod=period;
    $('#periodFrom').value=period.from;
    $('#periodTo').value=period.to;
    $('#periodTo').setCustomValidity('');
    const end=new Date(period.to+'T00:00:00Z');
    const start=new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth()-1,26));
    $('#month').value=period.to.endsWith('-25')&&start.toISOString().slice(0,10)===period.from?period.to.slice(0,7):'';
    $('#cutoff').textContent='Periodo consultado del '+periodLabel(period);
    const saved=data.savedPeriods||[];
    $('#savedLabel').hidden=!saved.length;
    $('#savedPeriods').innerHTML='<option value="">Abrir otra cuenta…</option>'+saved.map((item,i)=>{
      const who=role==='admin'&&tab!=='preview'?item.name+' · ':'';
      const status=item.pendingCount?'Novedad pendiente':names[item.status]||item.status;
      return `<option value="${i}">${h(who+periodLabel(item.period)+' · '+status)}</option>`;
    }).join('');
  }
  function current(){return role==='teacher'||tab==='preview'?data:data?.accounts.find(x=>x.profile.teacherId===selected);}
  function warn(r){return r.warnings?.length?`<div class="warn-list"><b>Revisa estas novedades de RIP</b><ul>${r.warnings.map(x=>`<li>${h(x)}</li>`).join('')}</ul></div>`:'';}
  function summary(r,a){return `<div class="summary"><div class="metric total"><span>Total de la liquidación</span><strong>${money(r.total)}</strong><small>COP · según RIP</small></div><div class="metric"><span>Clases / unidades</span><strong>${number(r.lines.filter(x=>!x.special).reduce((s,x)=>s+x.quantity,0))}</strong><small>Sin duplicar jornadas</small></div><div class="metric"><span>Jornadas fijas</span><strong>${r.lines.filter(x=>x.special).length}</strong><small>Configuradas en RIP</small></div><div class="metric"><span>Novedades pendientes</span><strong>${a.reports.filter(x=>x.status==='open').length}</strong><small>Por verificar</small></div></div>`;}
  const checksByReference=new Map(),paymentByPeriod=new Map();
  function details(r,a,isAdmin){const canReport=!isAdmin&&a.status!=='approved';const review=!isAdmin&&['draft','returned'].includes(a.status);
    const rows=r.lines.map((x,i)=>`<tr><td><strong>${h(x.date)}</strong><small>${h(x.start||'Hora sin registro')}${x.end?' – '+h(x.end):''}</small></td><td><strong>${h(x.special?'Jornada fija':x.category)}</strong><small>${h(x.service)}</small>${x.special?`<details><summary>${x.linkedClasses.length} ${x.linkedClasses.length===1?'clase vinculada':'clases vinculadas'}</summary>${x.linkedClasses.map(c=>`<small>${h(c.date)} · ${h(c.category||'Clase')}</small>`).join('')}</details>`:''}${isAdmin&&x.sourceIds.length?`<details><summary>Registros RIP (${x.sourceIds.length})</summary><small>${x.sourceIds.map(h).join('<br>')}</small></details>`:''}</td><td class="attendance-cell">${x.unlinkedJornada?'Sin clases vinculadas':(x.attendance||'Sin asistencia registrada').split(' · ').map((s,i)=>i?`<small>${h(s)}</small>`:h(s)).join('')}</td><td class="num">${number(x.quantity)}</td><td class="num">${x.special?'Fija':money(x.rate)}</td><td class="num"><strong>${money(x.amount)}</strong></td>${canReport?`<td><div class="review-actions">${review?`<label class="checkbox"><input type="checkbox" data-check="${i}" aria-label="Confirmar ${h(x.service)} del ${h(x.date)} ${h(x.start)} por ${money(x.amount)}">Confirmo</label>`:''}<button class="text-button" data-action="report-line" data-i="${i}">Reportar</button></div></td>`:''}</tr>`).join('');
    const extras=r.extras.map(x=>`<tr><td>—</td><td><strong>Valor adicional</strong><small>${h(x.reason)}</small></td><td>Configurado</td><td class="num">1</td><td class="num">—</td><td class="num"><strong>${money(x.amount)}</strong></td>${canReport?'<td>—</td>':''}</tr>`).join('');
    return `<section class="card"><div class="heading-row"><div><h2>${review?'Confirma tus clases':'Detalle de la liquidación'}</h2><p>${review?'Revisa la fecha, el horario y la tarifa de cada clase o jornada. Si algo no coincide, selecciona «Reportar».':'Registros de clases, jornadas y valores adicionales.'}</p></div>${canReport?'<div class="missing-actions"><button class="secondary" data-action="report">+ Falta una clase</button><button class="secondary" data-action="add-shift">+ Agregar jornada</button></div>':''}</div>${review&&r.lines.length?`<div class="review-progress"><span id="reviewCount" role="status"></span><progress aria-labelledby="reviewCount" max="${r.lines.length}" value="0"></progress></div>`:''}${warn(r)}${rows||extras?`<div class="table-scroll"><table><thead><tr><th>Fecha / horario</th><th>Concepto</th><th>Asistencia RIP</th><th class="num">Cant.</th><th class="num">Tarifa</th><th class="num">Valor</th>${canReport?'<th>Revisión</th>':''}</tr></thead><tbody>${rows}${extras}</tbody><tfoot><tr><td colspan="5"><b>Total</b></td><td class="num"><b>${money(r.total)}</b></td>${canReport?'<td></td>':''}</tr></tfoot></table></div>`:'<div class="empty">No hay conceptos liquidados en este corte. Si falta una clase o jornada, reporta la novedad.</div>'}<p class="footer-note">La asistencia corresponde a los registros de estudiantes en RIP. Si hay una diferencia, selecciona «Reportar» y elige «Asistencia / novedad».</p></section>`;}
  function shiftLabel(x){
    if(!x.shift)return '';
    const {endDate,start,end}=x.shift;
    return (endDate!==x.date?' al '+h(endDate):'')+' · '+(start?h(start)+' – '+h(end):'Todo el día');
  }
  function reports(a,isAdmin){return `<section class="card"><div class="heading-row"><div><h2>Novedades</h2><p>Seguimiento de las diferencias reportadas.</p></div>${!isAdmin&&a.status!=='approved'?'<button class="text-button" data-action="report">+ Nueva</button>':''}</div>${a.reports.length?[...a.reports].reverse().map(x=>`<article class="report"><div class="heading-row"><h3>${h(x.kind)}</h3>${badge(x.status)}</div><small>${h(x.date)}${shiftLabel(x)}${x.line?' · '+h(x.line.category):''}</small><p>${h(x.description)}</p>${x.line&&isAdmin?`<small>Valor al reportar: ${money(x.line.amount)} · RIP: ${h(x.line.sourceIds.join(', ')||'Sin vínculo')}</small>`:''}${x.resolution?`<div class="response"><strong>Respuesta de Musicala</strong><p>${h(x.resolution)}</p></div>`:''}${isAdmin&&x.status==='open'?`<button class="secondary" data-action="resolve" data-report="${h(x.id)}">Registrar verificación</button>`:''}</article>`).join(''):'<div class="empty">No hay novedades reportadas.</div>'}</section>`;}
  const methodName=m=>m.kind==='bank'?m.bank+' · '+m.type:'Bre-B · '+m.type;
  const maskedName=m=>methodName(m)+' · ••••'+m.ending+(m.adminAdded?' · Agregado por administración':'');
  function adminPayments(a){
    const methods=current().methods;
    const canRestore=a.submission?.payment&&['submitted','approved'].includes(a.status);
    return `<section class="card"><h2>Destinos guardados</h2>
      <p class="footer-note">Puedes copiar los datos de una cuenta de cobro anterior. El docente elegirá el destino al radicar. Las cuentas ya enviadas conservan sus datos.</p>
      <div class="action-stack">
      ${methods===undefined?'<button class="text-button" data-action="adminMethods">Consultar destinos guardados</button>':
        methods.length?methods.map(m=>`<div class="payment-box"><b>${h(maskedName(m))}</b>
          ${m.adminAdded?`<button class="text-button" data-action="adminRemoveMethod" data-id="${h(m.id)}">Quitar de los guardados</button>`:''}</div>`).join(''):'<small>No hay destinos guardados.</small>'}
      <button class="secondary" data-action="adminAddMethod">+ Ingresar cuenta o llave Bre-B</button>
      ${canRestore?`<button class="secondary" data-action="adminRestoreMethod">Guardar destino de ${h(a.submission.number)}</button>`:''}
      </div></section>`;
  }
  async function managePayments(action,fields={}){
    if(busy||role!=='admin'||tab!=='review')return;
    const item=current(),token=epoch;
    setBusy(true);
    try{
      const result=await call({...fields,action,teacherId:item.profile.teacherId,profileEmail:item.profile.email,version:item.account.version});
      if(token!==epoch||current()!==item)return;
      item.methods=result.methods;
      $('#paymentDialog').close();
      adminView();
      if(action!=='adminMethods')setNotice(action==='adminRemoveMethod'?'Destino retirado de los guardados.':'Destino guardado para '+item.profile.name+'.','success');
      else setNotice('');
    }catch(e){
      if(token!==epoch)return;
      if($('#paymentDialog').open)$('#paymentForm .dialog-error').textContent=e.message;
      else setNotice(e.message,'error');
    }finally{if(token===epoch)setBusy(false);}
  }
  function paymentSection(a,isAdmin){
    const payment=a.submission?.payment;
    if(tab==='preview')return '<div class="payment-box"><h3>Destino del pago</h3><small>Datos privados del docente</small></div>';
    if(isAdmin||!['draft','returned'].includes(a.status)){
      if(!a.submission||a.status==='returned')return '';
      return `<div class="payment-box"><h3>Destino del pago</h3>
        <p>${payment?h(maskedName(payment)):'Sin destino registrado en esta cuenta.'}</p>
        ${isAdmin&&payment?'<button class="secondary" data-action="payment-details">Ver datos de pago</button>':''}</div>`;
    }
    const methods=data.methods||[];
    return `<div class="payment-box"><h3>¿Dónde quieres recibir el pago?</h3>
      ${methods.length?`<label>Destino para esta cuenta<select id="paymentChoice"><option value="">Sin especificar</option>
        ${methods.map(m=>`<option value="${h(m.id)}">${h(maskedName(m))}</option>`).join('')}</select></label>
        <button class="text-button" data-action="remove-payment" hidden>Eliminar destino guardado</button>`:''}
      <button class="secondary" data-action="add-payment">+ Cuenta bancaria o llave Bre-B</button>
      <small>Opcional. Administración podrá consultar el destino que elijas cuando radiques la cuenta.</small></div>`;
  }
  function paymentInputs(){
    const bank=$('#paymentKind').value==='bank',type=$('#paymentType').value;
    const numeric=bank||type==='Celular';
    $('#paymentValueLabel').textContent=bank?'Número de cuenta':'Llave Bre-B';
    $('#paymentRepeatLabel').textContent=bank?'Repite el número de cuenta':'Repite la llave';
    $('#paymentHelp').textContent=bank?'Escribe solo números e incluye los ceros iniciales.':'Escribe la llave que ya registraste en tu entidad. El portal no registra ni verifica llaves en Bre-B.';
    for(const input of [$('#paymentValue'),$('#paymentRepeat')]){
      input.value='';
      input.inputMode=numeric?'numeric':type==='Correo'?'email':'text';
      input.placeholder=bank?'Sin espacios':type==='Celular'?'10 dígitos, sin +57':type==='Alfanumérica'?'@…':'';
    }
  }
  function paymentKind(){
    const bank=$('#paymentKind').value==='bank';
    $('#bankLabel').hidden=$('#paymentBank').disabled=!bank;
    $('#paymentTypeLabel').textContent=bank?'Tipo de cuenta':'Tipo de llave';
    $('#paymentType').innerHTML=(bank?['Ahorros','Corriente']:['Celular','Documento','Correo','Alfanumérica','Comercio']).map(t=>`<option>${t}</option>`).join('');
    paymentInputs();
  }
  $('#paymentKind').addEventListener('change',paymentKind);
  $('#paymentType').addEventListener('change',paymentInputs);
  $('#paymentDialog').addEventListener('close',()=>$('#paymentForm').reset());
  $('#paymentDetails').addEventListener('close',()=>$('#paymentBody').replaceChildren());
  function choosePayment(){
    const choice=$('#paymentChoice');
    if(!choice)return;
    paymentByPeriod.set(periodLabel(data.reference.period),choice.value);
    $('[data-action="remove-payment"]').hidden=!choice.value;
    if($('#confirm')){
      $('#confirm').checked=false;
      $('#confirm').dispatchEvent(new Event('change'));
    }
  }
  async function saveMethod(payload){
    if(busy||role!=='teacher')return;
    const token=epoch,adding=payload.action==='addMethod';
    setBusy(true);
    try{
      const result=await call(payload);
      if(token!==epoch)return;
      data.methods=result.methods;
      $('#paymentDialog').close();
      teacherView();
      if(adding)$('#paymentChoice').value=result.methods[0].id;
      choosePayment();
      setNotice(adding?'Destino guardado y seleccionado para esta cuenta.':'Destino eliminado de tus opciones guardadas.','success');
    }catch(e){
      if(token!==epoch)return;
      if($('#paymentDialog').open)$('#paymentForm .dialog-error').textContent=e.message;
      else setNotice(e.message,'error');
    }finally{if(token===epoch)setBusy(false);}
  }
  $('#paymentForm').addEventListener('submit',e=>{
    e.preventDefault();
    const fields={kind:$('#paymentKind').value,bank:$('#paymentBank').value,
      type:$('#paymentType').value,value:$('#paymentValue').value,repeat:$('#paymentRepeat').value};
    if(role==='admin')managePayments('adminAddMethod',fields);
    else saveMethod({action:'addMethod',...fields});
  });
  async function showPayment(a){
    if(role!=='admin'||tab!=='review')return;
    const token=epoch;
    setBusy(true);
    try{
      const m=await call({action:'paymentDetails',teacherId:selected,version:a.version});
      if(token!==epoch||tab!=='review'||current()?.account!==a)return;
      $('#paymentBody').innerHTML=`<p>${h(m.name)} · ${h(m.number)}</p><p>${h(methodName(m))}</p><strong>${h(m.value)}</strong>`;
      $('#paymentDetails').showModal();
    }catch(e){if(token===epoch)setNotice(e.message,'error');}
    finally{if(token===epoch)setBusy(false);}
  }
  function accountCard(r,a,isAdmin){
    const overlap=!isAdmin&&['draft','returned'].includes(a.status)&&(data.savedPeriods||[]).find(item=>
      ['submitted','approved'].includes(item.status)&&item.period.from<=r.period.to&&item.period.to>=r.period.from);
    const open=a.reports.some(x=>x.status==='open'), valid=!overlap&&r.totalConsistent&&r.total>0&&!open&&r.identification&&r.company.nit&&data.canSubmit;let buttons='';
    if(isAdmin){if(a.status==='submitted')buttons+=`<button class="primary" data-action="approve" ${open||a.stale?'disabled data-disabled="1"':''}>Aprobar cuenta</button><button class="secondary" data-action="return">Devolver al docente</button>`;else if(a.status==='approved')buttons+='<button class="secondary" data-action="return">Reabrir cuenta</button>';}
    else if(['draft','returned'].includes(a.status)){buttons+=`<label class="checkbox"><input type="checkbox" id="confirm" data-valid="${valid?1:0}" disabled> Acepto el total de ${money(r.total)}${r.extras.length?" incluidos los adicionales":""} y autorizo enviar mi cuenta a Musicala.</label><button class="primary" data-action="submit" data-disabled="1" disabled>Generar y radicar cuenta</button>`;}
    if(a.submission)buttons+='<button class="secondary" data-action="download">↓ Descargar PDF radicado</button>';
    const missing=!r.identification||!r.company.nit;
    return `<section class="card"><div class="heading-row"><div><h2>Cuenta de cobro</h2><p>${h(r.name)}</p></div>${badge(a.stale?`stale`:a.status)}</div><p class="muted">${a.submission?`Número: <b>${h(a.submission.number)}</b><br>Valor radicado: <b>${money(a.submission.total)}</b><br>Fecha: ${h(a.submission.issuedOn)}`:'Se genera con el total calculado; no tienes que digitar importes.'}</p>${a.stale?'<div class="warn-list">RIP o los datos de identificación cambiaron desde la radicación. La cuenta debe actualizarse antes de aprobar.</div>':''}${a.returnReason&&a.status==='returned'?`<div class="response"><b>Motivo de devolución</b><p>${h(a.returnReason)}</p></div>`:''}${a.approval&&a.status==='approved'?`<div class="response"><b>Verificación administrativa</b><p>${h(a.approval.note)}</p></div>`:''}${open?'<p class="footer-note">Hay novedades pendientes de resolver.</p>':''}${missing?'<p class="footer-note">Administración debe completar el NIT y la identificación docente.</p>':''}${!isAdmin&&!data.canSubmit?`<p class="footer-note">Podrás radicar cuando termine el ${h(r.period.to)}.</p>`:''}${!r.totalConsistent?'<p class="footer-note">La liquidación no cuadra con su detalle; contacta administración.</p>':''}${overlap?`<div class="warn-list">Ya hay una cuenta del ${h(periodLabel(overlap.period))}. Elige fechas que no se crucen o ábrela en «Periodos guardados».</div>`:''}${paymentSection(a,isAdmin)}<p class="footer-note" id="pendingChecks" hidden></p><div class="action-stack">${buttons}</div><p class="footer-note">Aprobar la cuenta no registra ni ejecuta un pago.</p></section>`;}
  function teacherView(){
    const {reference:r,account:a}=data;
    $('#dashboard').innerHTML=summary(r,a)+`<div class="layout"><div>${details(r,a,false)}</div><aside>${accountCard(r,a,false)}${reports(a,false)}</aside></div>`;
    if(tab==='preview'){
      $('#dashboard').querySelectorAll('button,input').forEach(el=>{
        el.disabled=true;
        el.dataset.disabled='1';
      });
      if($('#reviewCount'))$('#reviewCount').textContent=`0 de ${r.lines.length} registros confirmados`;
      return;
    }
    if($('#paymentChoice')){
      const prior=paymentByPeriod.get(periodLabel(r.period));
      if(data.methods.some(m=>m.id===prior))$('#paymentChoice').value=prior;
      $('#paymentChoice').addEventListener('change',choosePayment);
      choosePayment();
    }
    const confirm=$('#confirm');
    if(!confirm)return;
    const checks=checksByReference.get(r.referenceHash)||new Set();
    checksByReference.set(r.referenceHash,checks);
    const submit=$('[data-action="submit"]');
    function update(){
      const remaining=r.lines.length-checks.size;
      if(r.lines.length){
        $('#reviewCount').textContent=`${checks.size} de ${r.lines.length} registros confirmados`;
        $('.review-progress progress').value=checks.size;
      }
      const hint=$('#pendingChecks');
      hint.hidden=!remaining;
      hint.textContent=remaining===1?'Falta confirmar un registro.':`Falta confirmar ${remaining} registros.`;
      confirm.disabled=!!remaining||confirm.dataset.valid!=='1';
      if(confirm.disabled)confirm.checked=false;
      submit.disabled=!confirm.checked;
      submit.dataset.disabled=submit.disabled?'1':'0';
    }
    document.querySelectorAll('[data-check]').forEach(box=>{
      const i=Number(box.dataset.check);
      box.checked=checks.has(i);
      box.addEventListener('change',()=>{
        if(box.checked)checks.add(i);
        else checks.delete(i);
        update();
      });
    });
    confirm.addEventListener('change',update);
    update();
  }
  function adminView(){const accounts=data.accounts;const found=accounts.find(x=>x.profile.teacherId===selected);if(!found)selected=accounts[0]?.profile.teacherId||null;const item=current();$('#dashboard').innerHTML=`<div class="summary"><div class="metric total"><span>Valor radicado</span><strong>${money(accounts.filter(x=>['submitted','approved'].includes(x.account.status)).reduce((s,x)=>s+(x.account.submission?.total||0),0))}</strong><small>Sin ejecutar pagos</small></div><div class="metric"><span>En revisión</span><strong>${accounts.filter(x=>x.account.status==='submitted').length}</strong></div><div class="metric"><span>Aprobadas</span><strong>${accounts.filter(x=>x.account.status==='approved'&&!x.account.stale).length}</strong></div><div class="metric"><span>Novedades pendientes</span><strong>${accounts.reduce((s,x)=>s+x.account.reports.filter(r=>r.status==='open').length,0)}</strong></div></div><div class="admin-list"><section class="card"><div class="heading-row"><h2>Docentes vinculados</h2></div><div class="teacher-list">${accounts.length?accounts.map((x,i)=>`<button class="teacher-item ${x.profile.teacherId===selected?'active':''}" data-action="select" data-i="${i}"><span><b>${h(x.profile.name)}</b><small>${money(x.reference.total)}${!x.profile.enabled?' · Acceso desactivado':''}</small>${x.account.reports.some(n=>n.status==='open')?'<small class="pending-report">Novedad pendiente</small>':''}</span>${badge(x.account.stale?`stale`:x.account.status)}</button>`).join(''):'<div class="empty">Vincula docentes en Configuración de acceso.</div>'}</div></section><div>${item?`<div class="heading-row"><div><h2>${h(item.profile.name)}</h2><p>${h(item.profile.email)}</p></div>${badge(item.account.stale?`stale`:item.account.status)}</div>${accountCard(item.reference,item.account,true)}${adminPayments(item.account)}${reports(item.account,true)}${details(item.reference,item.account,true)}`:'<section class="card empty">Selecciona un docente para revisar su cuenta.</section>'}</div></div>`;}
  function settingsView(){const people=new Map(data.teachers.map(t=>[t.id,t.name]));for(const p of data.profiles)people.set(p.teacherId,p.name);$('#settings').innerHTML=`<div class="settings-grid"><section class="card"><h2>Datos de Musicala</h2><p class="footer-note">Aparecen en las cuentas generadas.</p><form id="companyForm" class="action-stack"><label>Razón social<input name="name" maxlength="150" value="${h(data.company.name)}" required></label><label>NIT<input name="nit" maxlength="40" value="${h(data.company.nit)}" required placeholder="NIT con dígito de verificación"></label><button class="primary" type="submit">Guardar datos</button></form></section><section class="card"><h2>Vincular acceso docente</h2><p class="footer-note">Selecciona la identidad exacta de RIP y autoriza únicamente su correo verificado.</p><form id="profileForm" class="form-grid"><label class="field-wide">Docente de RIP<select name="teacherId" id="profileSelect" required><option value="">Seleccionar docente</option>${[...people].sort((a,b)=>a[1].localeCompare(b[1],'es')).map(([id,name])=>`<option value="${h(id)}">${h(name)}</option>`).join('')}</select></label><label>Correo de Google<input type="email" name="email" required maxlength="254"></label><label>Identificación<input name="identification" maxlength="60" placeholder="Cédula / documento"></label><label class="checkbox field-wide"><input type="checkbox" name="enabled" checked> Habilitar acceso a su cuenta de cobro.</label><button class="primary field-wide" type="submit">Guardar vínculo</button></form></section></div><section class="card"><h2>Accesos actuales</h2><div class="table-scroll"><table><thead><tr><th>Docente</th><th>Correo</th><th>Identificación</th><th>Acceso</th><th></th></tr></thead><tbody>${data.profiles.map((p,i)=>`<tr><td>${h(p.name)}</td><td>${h(p.email)}</td><td>${h(p.identification||'Pendiente')}</td><td>${p.enabled?'Activo':'Desactivado'}</td><td><button class="text-button" data-action="edit-profile" data-i="${i}">Editar</button></td></tr>`).join('')}</tbody></table></div></section>`;const fill=id=>{const p=data.profiles.find(x=>x.teacherId===id),f=$('#profileForm');f.email.value=p?.email||'';f.identification.value=p?.identification||'';f.enabled.checked=p?.enabled??true;};$('#profileSelect').addEventListener('change',e=>fill(e.target.value));$('#companyForm').addEventListener('submit',e=>{e.preventDefault();const f=new FormData(e.target);mutate({action:'setCompany',name:f.get('name'),nit:f.get('nit')},'Datos guardados.');});$('#profileForm').addEventListener('submit',e=>{e.preventDefault();const f=new FormData(e.target);mutate({action:'setProfile',teacherId:f.get('teacherId'),email:f.get('email'),identification:f.get('identification'),enabled:f.has('enabled')},'Acceso docente guardado.');});}
  function render(){
    if(!data)return;
    showPeriod(role==='teacher'?data.reference.period:data.period);
    if(tab==='preview'){
      if(!data.teachers.length){
        $('#dashboard').innerHTML='<section class="card empty">No hay docentes para este corte. Selecciona otro periodo.</section>';
        return;
      }
      selected=data.reference.teacherId;
      $('#previewTeacher').innerHTML=data.teachers.map(t=>`<option value="${h(t.id)}">${h(t.name)}</option>`).join('');
      $('#previewTeacher').value=selected;
      $('#previewHint').textContent=(data.enabled?'':'Este docente aún no tiene acceso activo. ')+'Puedes consultar sus clases, jornadas y novedades. Las acciones del docente están desactivadas.';
      $('#previewPanel').hidden=false;
      teacherView();
    }else if(role==='admin'){
      adminView();
      settingsView();
      $('#settings').hidden=tab!=='settings';
      $('#dashboard').hidden=tab==='settings';
    }else teacherView();
  }
  $('#previewTeacher').addEventListener('change',e=>{
    selected=e.target.value;
    refresh();
  });
  function changeTab(next){
    if(role!=='admin'||tab===next)return;
    const reload=tab==='preview'||next==='preview';
    tab=next;
    document.querySelectorAll('[data-tab]').forEach(x=>x.classList.toggle('active',x.dataset.tab===tab));
    if(reload||!data)refresh();
    else render();
  }
  async function refresh(silent=false){const token=++epoch;data=null;$('#previewPanel').hidden=true;$('#previewTeacher').innerHTML='';$('#dashboard').hidden=false;$('#settings').hidden=true;$('#dashboard').innerHTML='<section class="card empty">Consultando tarifas, jornadas y clases de RIP…</section>';$('#settings').innerHTML='';$('#savedLabel').hidden=true;$('#cutoff').textContent='';setBusy(true);if(!silent)setNotice('');try{const result=await call(tab==='preview'?{action:'preview',teacherId:selected}:{action:role==='admin'?'adminList':'get'});if(token!==epoch)return;data=result;render();}catch(e){if(token===epoch){$('#dashboard').innerHTML='<section class="card empty">No fue posible cargar el periodo.</section>';setNotice(e.message,'error');}}finally{if(token===epoch)setBusy(false);}}
  async function mutate(payload,message,dialog=null){if(busy||tab==='preview')return;const token=epoch;setBusy(true);setNotice('');try{await call(payload);if(token!==epoch)return;dialog?.close();setNotice(message,'success');await refresh(true);}catch(e){if(token!==epoch)return;if(dialog)dialog.querySelector('.dialog-error').textContent=e.message;else setNotice(e.message,'error');}finally{if(token===epoch)setBusy(false);}}
  function openReport(index,kind='Clase faltante'){const item=current();if(!item)return;const r=item.reference, x=index==null?null:r.lines[index];$('#reportForm').reset();$('#reportKind').value=x?(x.special?'Jornada incorrecta':'Clase incorrecta'):kind;$('#reportDate').min=r.period.from;$('#reportDate').max=r.period.to;$('#reportDate').value=x?.date||'';$('#reportLine').innerHTML='<option value="">Sin registro / otra novedad</option>'+r.lines.map(l=>`<option value="${h(l.id)}">${h(l.date)} · ${h(l.category)} ${h(l.start)} · ${money(l.amount)}</option>`).join('');$('#reportLine').value=x?.id||'';syncReportKind();$('#reportDialog .dialog-error').textContent='';$('#reportDialog').showModal();}
  function syncReportKind(){
    const shift=$('#reportKind').value==='Jornada faltante';
    const missing=shift||$('#reportKind').value==='Clase faltante';
    $('#shiftFields').hidden=$('#shiftFields').disabled=!shift;
    $('#reportDialog h2').textContent=shift?'Agregar jornada':'Reportar una diferencia';
    $('#shiftEndDate').max=$('#reportDate').max;
    validateShift();
    if(missing)$('#reportLine').value='';
    $('#reportLine').closest('label').hidden=missing;
    $('#reportDescription').placeholder=shift?'Indica la sede y la actividad realizada.':missing?'Indica el servicio, la hora y la duración de la clase que falta.':'Indica qué dato o tarifa debemos revisar.';
  }
  function validateShift(){
    const start=$('#shiftStart'),end=$('#shiftEnd');
    $('#shiftEndDate').min=$('#reportDate').value||$('#reportDate').min;
    start.required=!!end.value;
    end.required=!!start.value;
    end.setCustomValidity(start.value&&end.value&&end.value<=start.value?'La hora final debe ser posterior a la inicial.':'');
  }
  for(const id of ['#reportDate','#shiftStart','#shiftEnd'])$(id).addEventListener('input',validateShift);
  $('#reportKind').addEventListener('change',syncReportKind);
  $('#reportLine').addEventListener('change',e=>{const x=current()?.reference.lines.find(x=>x.id===e.target.value);if(x)$('#reportDate').value=x.date;});
  $('#reportForm').addEventListener('submit',e=>{e.preventDefault();const a=current()?.account;if(!a)return;mutate({action:'report',version:a.version,kind:$('#reportKind').value,...($('#shiftFields').disabled?{}:{endDate:$('#shiftEndDate').value,start:$('#shiftStart').value,end:$('#shiftEnd').value}),date:$('#reportDate').value,lineId:$('#reportLine').value,description:$('#reportDescription').value,requestId:crypto.randomUUID()},'Novedad enviada. Musicala podrá revisarla.',$('#reportDialog'));});
  function openReview(action,id){reviewAction=action;reviewReport=id;$('#reviewForm').reset();$('#reviewDialog .dialog-error').textContent='';$('#reviewTitle').textContent={approve:'Aprobar cuenta',return:'Devolver o reabrir cuenta',resolve:'Resolver novedad'}[action];$('#reviewHelp').textContent={approve:'Confirma la evidencia antes de aprobar. Esto no ejecuta el pago.',return:'El docente podrá revisar los cambios y radicar nuevamente.',resolve:'Verifica la evidencia en RIP o en el registro de asistencia. Si hay un error real, corrígelo en su sistema de origen antes de resolver.'}[action];if(action==='resolve'&&current().account.reports.find(n=>n.id===id)?.shift)$('#reviewHelp').textContent='Verifica la jornada. Si corresponde, registra las fechas, el horario y el valor en Jornadas del contador antes de resolver. Si ya existe, evita duplicarla.';
    $('#checkReview').hidden=action!=='approve';$('#verified').required=action==='approve';$('#reviewSubmit').textContent=action==='approve'?'Confirmar aprobación':'Guardar revisión';$('#reviewDialog').showModal();}
  $('#reviewForm').addEventListener('submit',e=>{e.preventDefault();const item=current();if(!item)return;mutate({action:reviewAction,teacherId:item.profile.teacherId,version:item.account.version,reportId:reviewReport,reason:$('#reviewReason').value,verified:$('#verified').checked},'Revisión guardada.',$('#reviewDialog'));});
  document.addEventListener('click',e=>{const close=e.target.closest('[data-close]');if(close){close.closest('dialog').close();return;}const t=e.target.closest('[data-tab]');if(t){if(!busy)changeTab(t.dataset.tab);return;}if(tab==='preview')return;const b=e.target.closest('[data-action]');if(!b||busy||!data)return;const a=current()?.account;switch(b.dataset.action){
    case'adminMethods':managePayments('adminMethods');break;
    case'adminRestoreMethod':
      if(window.confirm('¿Guardar '+maskedName(a.submission.payment)+' para '+current().profile.name+'?'))managePayments('adminRestoreMethod');
      break;
    case'adminRemoveMethod':
      if(window.confirm('¿Quitar este destino guardado? Las cuentas ya radicadas conservarán sus datos.'))managePayments('adminRemoveMethod',{methodId:b.dataset.id});
      break;
    case'adminAddMethod':case'add-payment':
      $('#paymentForm').reset();paymentKind();$('#paymentForm .dialog-error').textContent='';
      $('#paymentOwner').textContent=role==='admin'?'Verifica que los datos de la cuenta anterior correspondan a '+current().profile.name+' ('+current().profile.email+').':'Usa una cuenta o llave a tu nombre.';
      $('#paymentDialog').showModal();break;
    case'remove-payment':if($('#paymentChoice').value&&window.confirm('¿Eliminar este destino guardado? Las cuentas ya radicadas conservarán sus datos.'))saveMethod({action:'removeMethod',methodId:$('#paymentChoice').value});break;
    case'payment-details':showPayment(a);break;
    case'select':selected=data.accounts[+b.dataset.i].profile.teacherId;adminView();break;case'edit-profile':$('#profileSelect').value=data.profiles[+b.dataset.i].teacherId;$('#profileSelect').dispatchEvent(new Event('change'));$('#profileForm').scrollIntoView({behavior:'smooth'});break;case'add-shift':openReport(null,'Jornada faltante');break;case'report':openReport();break;case'report-line':openReport(+b.dataset.i);break;case'submit':if($('#confirm')?.checked)mutate({action:'submit',methodId:$('#paymentChoice')?.value||null,confirmedLineIds:Array.from(document.querySelectorAll('[data-check]:checked'),box=>data.reference.lines[box.dataset.check].id),version:a.version,referenceHash:current().reference.referenceHash,confirmed:true},'Cuenta radicada. Ya puedes descargar el PDF.');break;case'download':try{window.PortalPDF.download(a);}catch(err){setNotice(err.message,'error');}break;case'approve':case'return':case'resolve':openReview(b.dataset.action,b.dataset.report);break;}});
  function applyPeriod(period){
    if(busy||!role)return;
    if(tab==='preview'&&data&&!data.enabled&&(!period||period.from!==activePeriod?.from||period.to!==activePeriod?.to))selected=null;
    activePeriod=period;
    refresh();
  }
  $('#periodForm').addEventListener('submit',e=>{
    e.preventDefault();
    applyPeriod(periodFields());
  });
  for(const id of ['#periodFrom','#periodTo'])$(id).addEventListener('input',()=>{
    const {from,to}=periodFields();
    $('#periodTo').setCustomValidity(from&&to&&from>to?'La fecha final debe ser igual o posterior a la inicial.':'');
    $('#month').value='';
    $('#cutoff').textContent='Pulsa «Aplicar rango» para consultar las nuevas fechas.';
    $('#dashboard').hidden=true;
    $('#previewPanel').hidden=true;
    $('#settings').hidden=true;
  });
  $('#month').addEventListener('change',()=>{
    if($('#month').value&&$('#month').validity.valid)applyPeriod(null);
  });
  $('#savedPeriods').addEventListener('change',e=>{
    if(!e.target.value||busy)return;
    const entry=data?.savedPeriods?.[Number(e.target.value)];
    if(!entry)return;
    if(role==='admin'&&tab!=='preview'){
      selected=entry.teacherId;
      tab='review';
      document.querySelectorAll('[data-tab]').forEach(x=>x.classList.toggle('active',x.dataset.tab===tab));
    }
    applyPeriod(entry.period);
  });
  $('#signIn').addEventListener('click',async()=>{try{await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());}catch(e){setNotice(e.message,'error');}});$('#logout').addEventListener('click',()=>auth.signOut());
  auth.onAuthStateChanged(async user=>{const token=++epoch;checksByReference.clear();paymentByPeriod.clear();activePeriod=null;$('#savedPeriods').innerHTML='';$('#savedLabel').hidden=true;
    $('#month').value=monthDate.toISOString().slice(0,7);$('#periodFrom').value='';$('#periodTo').value='';role=null;data=null;selected=null;tab='review';$('#previewPanel').hidden=true;$('#previewTeacher').innerHTML='';$('#workspace').hidden=true;$('#dashboard').innerHTML='';$('#settings').innerHTML='';$('#login').hidden=!!user;$('#logout').hidden=!user;$('#adminLink').hidden=true;$('#who').textContent=user?.email||'';document.querySelectorAll('dialog[open]').forEach(d=>d.close());setNotice('');if(!user){setBusy(false);return;}try{setNotice('Validando acceso…');const result=await call({action:'session'});if(token!==epoch)return;role=result.role;
    if(role==='viewer')tab='preview';
    document.querySelectorAll('[data-tab]').forEach(x=>x.classList.toggle('active',x.dataset.tab===tab));
    $('#roleLabel').textContent=role!=='teacher'?'ADMINISTRACIÓN':'MIS CUENTAS';$('#greeting').textContent=role!=='teacher'?'Cuentas docentes':`Hola, ${result.name.split(' ')[0]}`;$('#subtitle').textContent=role==='viewer'?'Elige el periodo y el docente que quieres consultar.':role==='admin'?'Revisa las cuentas radicadas y resuelve las novedades de tu equipo.':'Elige las fechas de tu cuenta, confirma tus clases y revisa el total.';$('#adminTools').hidden=role!=='admin';$('#adminLink').hidden=role!=='admin';$('#dashboard').hidden=false;$('#workspace').hidden=false;await refresh();}catch(e){if(token===epoch)setNotice(e.message,'error');}});
})();
