/* Read-only adapter over the existing liquidation. No payment formula lives here. */
function conciliacionReference() {
  if (!last || !firestoreLoaded || !tarifasLoaded || !jornadasLoaded) throw new Error('Carga la liquidación de RIP antes de conciliar.');
  const period = { from: last.filtros.desdeStr, to: last.filtros.hastaStr };
  if (!period.from || !period.to) throw new Error('Selecciona ambas fechas del periodo.');
  const teachers = last.out.map(t => {
    const id = keyDocente(t.docente), classes = [];
    for (const [key, items] of last.details) {
      if (!key.startsWith(id + '||')) continue;
      const category = key.slice(id.length + 2);
      items.forEach((item, index) => {
        if (!item.jornada && item.qty === 0) return; // rows already deduplicated by the existing group calculator
        const meta = item.reference || {};
        const fixed = item.jornada ? jornadas.find(j=>jornadaKeyFor(id,j)===item.jornadaKey) : null;
        const rate = tarifaFor(t.docente, category);
        classes.push({ id: meta.id || item.jornadaKey || key + ':' + index,
          date: ymd(item.fecha), service: meta.service || (item.jornada ? (item.clases?.length ? 'Jornada' : 'Jornada configurada sin clases RIP') : category),
          origin: item.jornada ? 'jornada_configurada' : 'registro', unlinkedJornada: !!item.jornada && !item.clases?.length,
          start: item.jornada ? fixed?.desde || null : meta.start || (minutesFromDate(item.fecha) === null ? null : String(item.fecha.getHours()).padStart(2, '0') + ':' + String(item.fecha.getMinutes()).padStart(2, '0')),
          end: item.jornada ? fixed?.hasta || null : meta.end || null, durationMinutes: meta.durationMinutes ?? null,
          modality: meta.modality || null, category, rate: item.jornada ? null : rate,
          participantCount: meta.participantCount ?? null, sourceIds: meta.sourceIds || [],
          attendanceVerified: false,
          quantity: item.qty, amount: item.jornada ? Number(item.valor || 0) + rate * item.qty : rate * item.qty,
          special: !!item.jornada, linkedClasses: item.clases?.map(c => ({ key: c.key, date: ymd(c.fecha), category: c.categoria })) || [],
          attendance: meta.attendance || null, notes: item.jornada && fixed?.modalidad === "semanal" ? item.nombre : meta.notes || null });
      });
    }
    return { id, name: t.docente, identifications: [], aliases: [], total: t.value, ripBaseTotal: t.value - (t.additionalTotal || 0), additionalTotal: t.additionalTotal || 0, additionalItems: t.additionalItems || [], classes };
  });
  // Teachers known to RIP or tariff configuration remain identifiable with no liquidable rows.
  for (const name of new Set([...docentesAll, ...Object.values(tarifasDocentes).map(t => t.docente)])) {
    const id = keyDocente(name);
    if (id && !teachers.some(t => t.id === id)) teachers.push({ id, name, identifications: [], aliases: [], total: 0, classes: [] });
  }
  return { period, teachers, additionalValues };
}
