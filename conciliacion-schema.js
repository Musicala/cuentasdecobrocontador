(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ConciliacionSchema = api;
})(globalThis, function() {
  const nullable = type => ({ type: [type, 'null'] });
  const object = properties => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });
  const schema = object({
    teacherName: nullable('string'), identification: nullable('string'), accountNumber: nullable('string'),
    issuedOn: nullable('string'), recipient: nullable('string'), recipientTaxId: nullable('string'),
    periodFrom: nullable('string'), periodTo: nullable('string'), declaredCount: nullable('integer'),
    total: nullable('number'), totalWords: nullable('string'), signaturePresent: nullable('boolean'), notes: nullable('string'),
    classes: { type: 'array', items: object({
      service: nullable('string'), date: nullable('string'), start: nullable('string'), end: nullable('string'),
      durationMinutes: nullable('number'), modality: nullable('string'), classType: nullable('string'),
      rate: nullable('number'), amount: nullable('number'), attendance: nullable('string'), notes: nullable('string'),
      page: nullable('integer'), originalText: nullable('string'), ambiguous: { type: 'boolean' }
    }) }
  });
  function validate(value, node = schema, path = 'documento') {
    if (value === null && Array.isArray(node.type) && node.type.includes('null')) return value;
    const type = Array.isArray(node.type) ? node.type[0] : node.type;
    if (type === 'object') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(path + ': objeto requerido.');
      for (const key of node.required) { if (!Object.hasOwn(value, key)) throw Error(path + ': falta ' + key); validate(value[key], node.properties[key], path + '.' + key); }
      for (const key of Object.keys(value)) if (!Object.hasOwn(node.properties, key)) throw Error(path + ': campo desconocido ' + key);
    } else if (type === 'array') {
      if (!Array.isArray(value) || value.length > 2000) throw Error(path + ': máximo 2000 clases.');
      value.forEach((item, index) => validate(item, node.items, path + '[' + index + ']'));
    } else if (type === 'number' || type === 'integer') {
      if (typeof value !== 'number' || !Number.isFinite(value) || (type === 'integer' && !Number.isInteger(value))) throw Error(path + ': número inválido.');
    } else if (typeof value !== type || (type === 'string' && value.length > 10000)) throw Error(path + ': tipo o longitud inválidos.');
    return value;
  }
  return { schema, validate };
});
