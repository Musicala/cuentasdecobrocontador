/* Small, dependency-free PDF writer. The document uses the immutable submitted snapshot,
   not totals supplied by the browser. WinAnsi octal escapes keep Spanish text readable. */
(function(root){
  const esc = value => Array.from(String(value??'').replace(/[\r\n\t]/g,' ')).map(c=>{
    const n=c.charCodeAt(0);if(c==='('||c===')'||c==='\\')return '\\'+c;
    return n>=32&&n<=126?c:n>=160&&n<=255?'\\'+n.toString(8).padStart(3,'0'):'?';
  }).join('');
  const money=n=>'$ '+Number(n||0).toLocaleString('es-CO',{minimumFractionDigits:0,maximumFractionDigits:2});
  const truncate=(text,n)=>String(text||'').length>n?String(text).slice(0,n-3)+'...':String(text||'');
  function build(account){
    const s=account.submission;if(!s)throw Error('Primero radica la cuenta.');
    const pages=[];let body='',y=0;const line=(x,yy,t,size=10,bold=false,color='0.15 0.12 0.23')=>{body+=`BT /${bold?'F2':'F1'} ${size} Tf ${color} rg 1 0 0 1 ${x} ${yy} Tm (${esc(t)}) Tj ET\n`;};
    const rect=(x,yy,w,h,color)=>{body+=`${color} rg ${x} ${yy} ${w} ${h} re f\n`;};
    function heading(first){
      body='';rect(0,744,595,98,'0.133 0.039 0.388');line(38,804,'Musicala',24,true,'1 1 1');line(38,778,'CUENTA DE COBRO',14,true,'1 1 1');line(390,798,s.number,10,true,'1 1 1');line(390,778,s.issuedOn,10,false,'1 1 1');
      if(first){line(38,711,s.company.name,17,true);line(38,691,'NIT: '+s.company.nit);line(38,665,'DEBE A:',10,true);line(38,641,truncate(s.name,65),17,true);line(38,622,'Identificación: '+s.identification);line(38,601,'Periodo: '+s.period.from+' al '+s.period.to);line(38,580,'Por servicios artísticos / educativos prestados durante el periodo.');rect(38,507,519,50,'0.94 0.92 0.98');line(52,536,'TOTAL A COBRAR',11,true);line(52,516,money(s.total)+' COP',17,true);line(38,477,'DETALLE DE LIQUIDACIÓN',12,true);y=452;}
      else {line(38,711,'Detalle de liquidación (continuación)',15,true);line(38,689,s.name+' | '+s.period.from+' a '+s.period.to,10);y=663;}
      rect(38,y-5,519,22,'0.90 0.88 0.95');line(45,y+2,'Fecha',9,true);line(115,y+2,'Servicio / concepto',9,true);line(345,y+2,'Cant.',9,true);line(396,y+2,'Tarifa',9,true);line(482,y+2,'Importe',9,true);y-=24;
    }
    function endPage(){pages.push(body);}
    function row(date,concept,qty,rate,amount){if(y<105){endPage();heading(false);}line(45,y,date,9);line(115,y,truncate(concept,44),9);line(345,y,String(qty),9);line(396,y,rate==null?'Fija':money(rate),9);line(482,y,money(amount),9,true);rect(38,y-9,519,0.5,'0.89 0.87 0.93');y-=23;}
    heading(true);
    for(const c of s.lines){
      const schedule=(c.start||'')+(c.end?' - '+c.end:'');
      const activity=String(c.service||'').match(/taller(?:es)?\s*[-:]?\s*vacacional(?:es)?[\s:-]*(.*)/i);
      const label=activity&&!c.special?' · '+(activity[1]||'Taller vacacional'):'';
      row(c.date,(c.special?'Jornada':c.category)+' '+schedule+label,c.quantity,c.rate,c.amount);
    }
    for(const x of s.extras)row('',x.reason,1,null,x.amount);
    if(y<155){endPage();heading(false);}line(38,y-3,'Total del periodo: '+money(s.total)+' COP',15,true);line(38,y-29,'Nombre del prestador: '+truncate(s.name,70),10);line(38,y-56,'Firma: __________________________________________',10);line(38,y-76,'Radicada en el portal de Musicala. Verificación: '+(account.stale?'requiere nueva revisión':account.status==='approved'?'aprobada':'pendiente')+'.',9);
    endPage();
    const objects=['<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
    const kids=[];pages.forEach((p,i)=>{const page=objects.length+1,stream=page+1;kids.push(page+' 0 R');const footer=`BT /F1 9 Tf 0.4 0.37 0.47 rg 1 0 0 1 38 30 Tm (Musicala | ${i+1} de ${pages.length}) Tj ET\n`;const b=p+footer;objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${stream} 0 R >>`,`<< /Length ${b.length} >>\nstream\n${b}endstream`);});
    objects[1]=`<< /Type /Pages /Count ${pages.length} /Kids [${kids.join(' ')}] >>`;
    let pdf='%PDF-1.4\n',offsets=[0];objects.forEach((obj,i)=>{offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;});const start=pdf.length;pdf+=`xref\n0 ${offsets.length}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
    return new TextEncoder().encode(pdf);
  }
  function download(account){const blob=new Blob([build(account)],{type:'application/pdf'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='Cuenta-'+account.submission.number+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
  if(typeof module==='object'&&module.exports)module.exports={build};else root.PortalPDF={build,download};
})(typeof window==='undefined'?globalThis:window);
