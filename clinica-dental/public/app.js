// Clínica Dental — interfaz. Sin librerías.
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const money = n => (Number(n) || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const hoyISO = () => new Date().toLocaleDateString('sv');
const sumaDias = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv'); };
const fechaLarga = iso => new Date(iso + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
const fechaCorta = iso => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const edad = iso => iso ? Math.floor((Date.now() - new Date(iso)) / 31557600000) : null;

let yo = null, doctores = [];
const ESTADOS_CITA = ['programada', 'confirmada', 'atendida', 'cancelada', 'no asistió'];
const METODOS = ['efectivo', 'tarjeta', 'transferencia'];

async function api(url, metodo = 'GET', cuerpo) {
  const r = await fetch('/api/' + url, { method: metodo, headers: cuerpo ? { 'Content-Type': 'application/json' } : {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.error || 'Error'); e.status = r.status; throw e; }
  return d;
}
function toast(t) { const e = $('#toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => e.style.display = 'none', 2800); }
const falla = e => { if (e.status === 401) return iniciar(); toast(e.message); };

// ---- formularios en ventana ---------------------------------------------------------------
function campo(c, v) {
  const val = v ?? c.def ?? '';
  const id = 'f_' + c.k, req = c.req ? ' required' : '';
  let ctl;
  if (c.t === 'select') ctl = `<select id="${id}"${req}>${c.vacio ? '<option value="">—</option>' : ''}${c.opts.map(([a, b]) => `<option value="${esc(a)}"${String(a) === String(val) ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select>`;
  else if (c.t === 'area') ctl = `<textarea id="${id}" rows="${c.rows || 3}"${req}>${esc(val)}</textarea>`;
  else ctl = `<input id="${id}" type="${c.t || 'text'}" value="${esc(val)}"${req}${c.t === 'number' ? ' step="any" min="0" inputmode="decimal"' : ''}${c.list ? ` list="dl_${c.k}"` : ''}>${c.list ? `<datalist id="dl_${c.k}">${c.list.map(x => `<option value="${esc(x)}">`).join('')}</datalist>` : ''}`;
  return `<div class="${c.full ? 'full' : ''}"><label for="${id}">${esc(c.l)}${c.req ? ' *' : ''}</label>${ctl}</div>`;
}
function formulario(titulo, campos, valores, guardar, extra = '', idDel = null) {
  return new Promise(ok => {
    const dlg = document.createElement('dialog');
    dlg.innerHTML = `<form method="dialog"><h3 style="margin-top:0">${esc(titulo)}</h3><div class="f2">${campos.map(c => campo(c, valores?.[c.k])).join('')}</div>${extra}
      <p class="row" style="justify-content:flex-end;margin-bottom:0"><button type="button" class="btn sec" value="x">Cancelar</button><button class="btn">Guardar</button></p></form>`;
    dlg._del = idDel; document.body.append(dlg); dlg.showModal();
    $('button[value=x]', dlg).onclick = () => { dlg.close(); dlg.remove(); ok(false); };
    $('form', dlg).onsubmit = async e => {
      e.preventDefault();
      const d = {}; for (const c of campos) d[c.k] = $('#f_' + c.k, dlg).value;
      try { await guardar(d); await catalogos(); dlg.close(); dlg.remove(); ok(true); } catch (er) { if (er.status === 409 && er.forzable) { if (confirm(er.message + '\n\n¿Guardar de todos modos?')) { try { await er.forzar(); await catalogos(); dlg.close(); dlg.remove(); ok(true); } catch (e2) { toast(e2.message); } } } else falla(er); }
    };
    $('input,select,textarea', dlg)?.focus();
  });
}
// guardar con aviso de empalme de citas
async function guardarCita(id, d) {
  const url = id ? `citas/${id}` : 'citas', m = id ? 'PUT' : 'POST';
  try { await api(url, m, d); } catch (e) { if (e.status === 409 && /Choca/.test(e.message)) { e.forzable = true; e.forzar = () => api(url + '?forzar=1', m, d); } throw e; }
}

// ---- definiciones de campos ---------------------------------------------------------------
const docOpts = () => doctores.map(d => [d.id, d.nombre + (d.especialidad ? ` (${d.especialidad})` : '')]);
const C = {
  paciente: [
    { k: 'nombre', l: 'Nombre completo', req: 1, full: 1 }, { k: 'telefono', l: 'Teléfono / WhatsApp', t: 'tel' }, { k: 'email', l: 'Correo', t: 'email' },
    { k: 'fecha_nacimiento', l: 'Fecha de nacimiento', t: 'date' }, { k: 'sexo', l: 'Sexo', t: 'select', vacio: 1, opts: [['F', 'Femenino'], ['M', 'Masculino']] },
    { k: 'ocupacion', l: 'Ocupación' }, { k: 'contacto_emergencia', l: 'Contacto de emergencia' }, { k: 'direccion', l: 'Dirección', full: 1 },
    { k: 'alergias', l: 'Alergias', t: 'area', rows: 2, full: 1 }, { k: 'enfermedades', l: 'Enfermedades (diabetes, hipertensión…)', t: 'area', rows: 2, full: 1 },
    { k: 'medicamentos', l: 'Medicamentos que toma', t: 'area', rows: 2, full: 1 }, { k: 'antecedentes', l: 'Antecedentes dentales / historial clínico', t: 'area', rows: 3, full: 1 }, { k: 'notas', l: 'Observaciones', t: 'area', rows: 2, full: 1 },
  ],
  doctor: () => [
    { k: 'nombre', l: 'Nombre', req: 1, full: 1 }, { k: 'especialidad', l: 'Especialidad', list: ['Odontología general', 'Ortodoncia', 'Endodoncia', 'Periodoncia', 'Cirugía maxilofacial', 'Odontopediatría', 'Implantología', 'Rehabilitación oral', 'Estética dental'] },
    { k: 'cedula', l: 'Cédula profesional' }, { k: 'telefono', l: 'Teléfono', t: 'tel' }, { k: 'comision_pct', l: '% de lo que se le cobra a sus pacientes', t: 'number', def: 0 },
  ],
  cita: pid => [
    ...(pid ? [] : [{ k: 'paciente_id', l: 'Paciente', t: 'select', req: 1, opts: window._pacs.map(p => [p.id, p.nombre]), full: 1 }]),
    { k: 'doctor_id', l: 'Doctor', t: 'select', vacio: 1, opts: docOpts(), full: 1 }, { k: 'fecha', l: 'Fecha', t: 'date', req: 1 }, { k: 'hora', l: 'Hora', t: 'time', req: 1 },
    { k: 'duracion', l: 'Duración (min)', t: 'select', opts: [15, 30, 45, 60, 90, 120].map(x => [x, x + ' min']), def: 30 }, { k: 'estado', l: 'Estado', t: 'select', opts: ESTADOS_CITA.map(x => [x, x]) },
    { k: 'motivo', l: 'Motivo', full: 1, list: ['Valoración', 'Limpieza', 'Resina', 'Extracción', 'Endodoncia', 'Ortodoncia – ajuste', 'Control', 'Urgencia'] }, { k: 'notas', l: 'Notas', full: 1 },
  ],
  tratamiento: () => [
    { k: 'nombre', l: 'Tratamiento', req: 1, full: 1, list: ['Ortodoncia', 'Endodoncia', 'Corona', 'Implante', 'Blanqueamiento', 'Resina', 'Extracción', 'Limpieza', 'Prótesis', 'Carillas'] },
    { k: 'doctor_id', l: 'Doctor / especialista', t: 'select', vacio: 1, opts: docOpts() }, { k: 'diente', l: 'Diente(s)' },
    { k: 'total', l: 'Costo total acordado', t: 'number', req: 1 }, { k: 'estado', l: 'Estado', t: 'select', opts: [['en curso', 'en curso'], ['terminado', 'terminado'], ['cancelado', 'cancelado']] },
    { k: 'fecha_inicio', l: 'Inicio', t: 'date', def: hoyISO() }, { k: 'notas', l: 'Notas', full: 1 },
  ],
  pago: tr => [
    { k: 'tratamiento_id', l: 'Aplicar a tratamiento', t: 'select', vacio: 1, full: 1, opts: tr.map(t => [t.id, `${t.nombre} — debe ${money(t.total - t.pagado)}`]) },
    { k: 'monto', l: 'Monto', t: 'number', req: 1 }, { k: 'metodo', l: 'Método', t: 'select', opts: METODOS.map(x => [x, x]) }, { k: 'fecha', l: 'Fecha', t: 'date', def: hoyISO(), req: 1 }, { k: 'notas', l: 'Nota', full: 1 },
  ],
  nota: () => [
    { k: 'fecha', l: 'Fecha', t: 'date', def: hoyISO(), req: 1 }, { k: 'doctor_id', l: 'Doctor', t: 'select', vacio: 1, opts: docOpts() },
    { k: 'tipo', l: 'Tipo', t: 'select', opts: ['nota clínica', 'diagnóstico', 'plan de tratamiento', 'receta', 'evolución'].map(x => [x, x]), full: 1 }, { k: 'texto', l: 'Nota', t: 'area', rows: 6, req: 1, full: 1 },
  ],
  gasto: () => [
    { k: 'tipo', l: 'Tipo', t: 'select', opts: [['fijo', 'Fijo (renta, luz, sueldos…)'], ['variable', 'Variable (material, laboratorio…)']], full: 1 },
    { k: 'concepto', l: 'Concepto', req: 1, full: 1 }, { k: 'categoria', l: 'Categoría', list: ['Renta', 'Luz', 'Agua', 'Internet', 'Sueldos administrativos', 'Material dental', 'Laboratorio', 'Publicidad', 'Mantenimiento', 'Impuestos', 'Otros'] },
    { k: 'monto', l: 'Monto', t: 'number', req: 1 }, { k: 'fecha', l: 'Fecha', t: 'date', def: hoyISO(), req: 1 }, { k: 'metodo', l: 'Método', t: 'select', opts: METODOS.map(x => [x, x]) }, { k: 'proveedor', l: 'Proveedor' },
  ],
  pagodoc: () => [
    { k: 'doctor_id', l: 'Doctor', t: 'select', req: 1, opts: docOpts(), full: 1 }, { k: 'monto', l: 'Monto', t: 'number', req: 1 }, { k: 'fecha', l: 'Fecha', t: 'date', def: hoyISO(), req: 1 }, { k: 'concepto', l: 'Concepto', full: 1, def: 'Pago de comisiones' },
  ],
};

// ---- navegación ---------------------------------------------------------------------------
const MENU = [['agenda', '📅', 'Agenda'], ['pacientes', '🧑', 'Pacientes'], ['cobros', '💰', 'Cobros'], ['doctores', '🩺', 'Doctores'], ['gastos', '🧾', 'Gastos', 1], ['resumen', '📊', 'Resumen', 1], ['ajustes', '⚙️', 'Ajustes']];
function marco() {
  $('#root').innerHTML = `<div class="app"><nav><h1>🦷 Clínica Dental</h1>${MENU.filter(m => !m[3] || yo.rol === 'admin').map(m => `<a data-v="${m[0]}"><span>${m[1]}</span><span>${m[2]}</span></a>`).join('')}<div class="pie">${esc(yo.nombre)}<br><a style="padding:0;color:var(--c);display:inline" id="salir">Cerrar sesión</a></div></nav><main id="main"></main></div>`;
  $$('nav a[data-v]').forEach(a => a.onclick = () => location.hash = '#/' + a.dataset.v);
  $('#salir').onclick = async () => { await api('logout', 'POST'); yo = null; iniciar(); };
}
async function ruta() {
  if (!yo) return;
  const [v, id] = location.hash.replace('#/', '').split('/');
  const vista = VISTAS[v] ? v : 'agenda';
  $$('nav a[data-v]').forEach(a => a.classList.toggle('on', a.dataset.v === (vista === 'paciente' ? 'pacientes' : vista)));
  try { await catalogos(); await VISTAS[vista](id); } catch (e) { falla(e); }
}
async function catalogos() { doctores = await api('doctores'); window._pacs = await api('pacientes'); }
addEventListener('hashchange', ruta);
const main = () => $('#main');

// ---- vistas -------------------------------------------------------------------------------
let fechaAgenda = hoyISO(), filtroDoc = '';
const VISTAS = {
  async agenda() {
    const d = fechaAgenda, citas = await api(`citas?desde=${d}&hasta=${d}${filtroDoc ? '&doctor_id=' + filtroDoc : ''}`);
    const mañana = await api(`citas?desde=${sumaDias(hoyISO(), 1)}&hasta=${sumaDias(hoyISO(), 1)}`);
    main().innerHTML = `<h2>Agenda <span class="sp"></span><button class="btn" id="nueva">+ Nueva cita</button></h2>
    <div class="row noprint" style="margin-bottom:12px"><button class="btn sec sm" id="ant">◀</button><input type="date" id="fd" value="${d}"><button class="btn sec sm" id="sig">▶</button><button class="btn sec sm" id="hoy">Hoy</button>
      <select id="fdoc"><option value="">Todos los doctores</option>${doctores.map(x => `<option value="${x.id}"${String(x.id) === String(filtroDoc) ? ' selected' : ''}>${esc(x.nombre)}</option>`).join('')}</select></div>
    <div class="card"><b style="text-transform:capitalize">${fechaLarga(d)}</b> <span class="mut">· ${citas.filter(c => !['cancelada', 'no asistió'].includes(c.estado)).length} citas</span>
    ${citas.length ? citas.map(c => `<div class="cita"><div class="h">${c.hora}</div><div class="i"><a href="#/paciente/${c.paciente_id}"><b>${esc(c.paciente)}</b></a><br><span class="mut">${esc(c.motivo || '')} ${c.doctor ? '· ' + esc(c.doctor) : ''} · ${c.duracion} min</span></div>
      <select data-est="${c.id}">${ESTADOS_CITA.map(e => `<option${e === c.estado ? ' selected' : ''}>${e}</option>`).join('')}</select>
      <button class="btn sec sm" data-ed="${c.id}">Editar</button></div>`).join('') : '<p class="mut">Sin citas este día.</p>'}</div>
    ${mañana.length && d === hoyISO() ? `<div class="card"><b>Recordatorios para mañana</b> <span class="mut">(un toque abre WhatsApp)</span>${mañana.filter(c => c.telefono && !['cancelada'].includes(c.estado)).map(c => `<div class="cita"><div class="i">${esc(c.paciente)} · ${c.hora}</div><a class="btn sm" target="_blank" href="${wa(c.telefono, `Hola ${c.paciente.split(' ')[0]}, le recordamos su cita en la clínica dental mañana ${fechaLarga(c.fecha)} a las ${c.hora}. ¿Nos confirma su asistencia?`)}">WhatsApp</a></div>`).join('') || '<p class="mut">Ninguno con teléfono.</p>'}</div>` : ''}`;
    const ir = n => { fechaAgenda = n; VISTAS.agenda(); };
    $('#ant').onclick = () => ir(sumaDias(d, -1)); $('#sig').onclick = () => ir(sumaDias(d, 1)); $('#hoy').onclick = () => ir(hoyISO()); $('#fd').onchange = e => e.target.value && ir(e.target.value);
    $('#fdoc').onchange = e => { filtroDoc = e.target.value; VISTAS.agenda(); };
    $('#nueva').onclick = async () => { if (await formulario('Nueva cita', C.cita(), { fecha: d, hora: '09:00', doctor_id: filtroDoc, estado: 'programada' }, x => guardarCita(null, x))) VISTAS.agenda(); };
    $$('[data-ed]').forEach(b => b.onclick = async () => { const c = citas.find(x => x.id == b.dataset.ed); if (await formulario('Editar cita', C.cita(1), c, x => guardarCita(c.id, x), `<p><button type="button" class="btn rojo sm" id="delc">Eliminar cita</button></p>`, c.id)) VISTAS.agenda(); });
    $$('[data-est]').forEach(s => s.onchange = async () => { try { await api('citas/' + s.dataset.est, 'PUT', { estado: s.value }); toast('Estado actualizado'); VISTAS.agenda(); } catch (e) { falla(e); } });
  },

  async pacientes() {
    main().innerHTML = `<h2>Pacientes <span class="sp"></span><button class="btn" id="nuevo">+ Nuevo paciente</button></h2><input id="bus" placeholder="Buscar por nombre o teléfono…" style="margin-bottom:12px"><div id="lista"></div>`;
    const pintar = async () => {
      const ps = await api('pacientes?q=' + encodeURIComponent($('#bus').value));
      $('#lista').innerHTML = `<div class="card" style="padding:4px 10px"><table><tr><th>Nombre</th><th class="hide-m">Teléfono</th><th class="hide-m">Última visita</th><th class="n">Saldo</th></tr>${ps.map(p => `<tr class="cl" data-id="${p.id}"><td><b>${esc(p.nombre)}</b>${p.alergias ? ' <span title="Alergias" class="deb">⚠</span>' : ''}</td><td class="hide-m">${esc(p.telefono || '')}</td><td class="hide-m">${fechaCorta(p.ultima_visita)}</td><td class="n ${p.saldo > 0.5 ? 'deb' : ''}">${p.saldo > 0.5 ? money(p.saldo) : '—'}</td></tr>`).join('') || '<tr><td class="mut">Sin resultados</td></tr>'}</table></div>`;
      $$('#lista tr.cl').forEach(r => r.onclick = () => location.hash = '#/paciente/' + r.dataset.id);
    };
    let tm; $('#bus').oninput = () => { clearTimeout(tm); tm = setTimeout(pintar, 200); };
    $('#nuevo').onclick = async () => { if (await formulario('Nuevo paciente', C.paciente, {}, async d => { const r = await api('pacientes', 'POST', d); location.hash = '#/paciente/' + r.id; })) { } };
    pintar();
  },

  async paciente(id) {
    const ex = await api('expediente/' + id), p = ex.paciente;
    const deuda = ex.tratamientos.filter(t => t.estado !== 'cancelado').reduce((s, t) => s + t.total - t.pagado, 0);
    const tab = VISTAS._tab || 'tratamientos';
    const dato = (l, v) => v ? `<div><span class="mut">${l}:</span> ${esc(v)}</div>` : '';
    main().innerHTML = `<h2><a href="#/pacientes" class="mut" style="text-decoration:none">←</a> ${esc(p.nombre)} <span class="sp"></span>
      ${p.telefono ? `<a class="btn sec sm" target="_blank" href="${wa(p.telefono, '')}">WhatsApp</a>` : ''}<button class="btn sec sm" id="edp">Editar datos</button><button class="btn sm" id="cita">+ Cita</button></h2>
    ${p.alergias ? `<div class="alerta">⚠ <b>Alergias:</b> ${esc(p.alergias)}</div>` : ''}
    <div class="grid"><div class="kpi"><span>Costo de tratamientos</span><b>${money(ex.tratamientos.filter(t => t.estado !== 'cancelado').reduce((s, t) => s + t.total, 0))}</b></div><div class="kpi"><span>Pagado</span><b class="ok">${money(ex.pagos.reduce((s, x) => s + x.monto, 0))}</b></div><div class="kpi"><span>Saldo pendiente</span><b class="${deuda > 0.5 ? 'deb' : ''}">${money(Math.max(deuda, 0))}</b></div></div>
    <div class="tabs">${[['tratamientos', 'Tratamientos y pagos'], ['notas', 'Notas clínicas'], ['historial', 'Historial clínico'], ['citas', 'Citas']].map(([k, l]) => `<a data-t="${k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</div><div id="cont"></div>`;
    $$('.tabs a').forEach(a => a.onclick = () => { VISTAS._tab = a.dataset.t; VISTAS.paciente(id); });
    const recargar = () => VISTAS.paciente(id);
    $('#edp').onclick = async () => { if (await formulario('Datos del paciente', C.paciente, p, d => api('pacientes/' + id, 'PUT', d), yo.rol === 'admin' ? '<p><button type="button" class="btn rojo sm" id="delp">Dar de baja al paciente</button></p>' : '', id)) recargar(); };
    $('#cita').onclick = async () => { if (await formulario('Nueva cita', C.cita(1), { fecha: hoyISO(), hora: '09:00', estado: 'programada' }, d => guardarCita(null, { ...d, paciente_id: id }))) { VISTAS._tab = 'citas'; recargar(); } };
    const cont = $('#cont');
    if (tab === 'tratamientos') {
      cont.innerHTML = `<div class="row" style="margin-bottom:10px"><button class="btn sm" id="ntr">+ Tratamiento</button><button class="btn sm sec" id="npg">+ Registrar abono</button></div>
      ${ex.tratamientos.map(t => `<div class="card"><div class="row"><b>${esc(t.nombre)}</b>${t.diente ? `<span class="mut">dientes: ${esc(t.diente)}</span>` : ''}<span class="tag t-${t.estado}">${t.estado}</span><span style="flex:1"></span><button class="btn sec sm" data-tr="${t.id}">Editar</button></div>
        <div class="mut">${t.doctor ? esc(t.doctor) + ' · ' : ''}${t.fecha_inicio ? 'desde ' + fechaCorta(t.fecha_inicio) : ''}</div>
        <div class="bar" style="margin:8px 0"><i style="width:${Math.min(100, t.total ? t.pagado / t.total * 100 : 0)}%"></i></div>
        <div class="row"><span>Total <b>${money(t.total)}</b></span><span>Pagado <b class="ok">${money(t.pagado)}</b></span><span>Resta <b class="${t.total - t.pagado > 0.5 ? 'deb' : 'ok'}">${money(Math.max(t.total - t.pagado, 0))}</b></span><span style="flex:1"></span>${t.estado !== 'cancelado' && t.total - t.pagado > 0.5 ? `<button class="btn sm" data-ab="${t.id}">Abonar</button>` : ''}</div></div>`).join('') || '<p class="mut">Sin tratamientos.</p>'}
      <h3>Historial de pagos</h3><div class="card" style="padding:4px 10px"><table>${ex.pagos.map(g => `<tr><td>${fechaCorta(g.fecha)}</td><td>${esc(g.tratamiento || 'General')}<br><span class="mut">${esc(g.notas || '')}</span></td><td>${g.metodo}</td><td class="n"><b>${money(g.monto)}</b></td>${yo.rol === 'admin' ? `<td><button class="btn sec sm" data-dp="${g.id}">✕</button></td>` : ''}</tr>`).join('') || '<tr><td class="mut">Sin pagos.</td></tr>'}</table></div>`;
      $('#ntr').onclick = async () => { if (await formulario('Nuevo tratamiento', C.tratamiento(), { estado: 'en curso' }, d => api('tratamientos', 'POST', { ...d, paciente_id: id }))) recargar(); };
      const abonar = async tid => { if (await formulario('Registrar abono', C.pago(ex.tratamientos.filter(t => t.estado !== 'cancelado')), { tratamiento_id: tid || '' }, d => api('pagos', 'POST', { ...d, paciente_id: id }))) recargar(); };
      $('#npg').onclick = () => abonar(); $$('[data-ab]').forEach(b => b.onclick = () => abonar(b.dataset.ab));
      $$('[data-tr]').forEach(b => b.onclick = async () => { const t = ex.tratamientos.find(x => x.id == b.dataset.tr); if (await formulario('Editar tratamiento', C.tratamiento(), t, d => api('tratamientos/' + t.id, 'PUT', d), '<p><button type="button" class="btn rojo sm" id="deltr">Eliminar</button></p>', t.id)) recargar(); });
      $$('[data-dp]').forEach(b => b.onclick = async () => { if (confirm('¿Eliminar este pago?')) { await api('pagos/' + b.dataset.dp, 'DELETE').catch(falla); recargar(); } });
    } else if (tab === 'notas') {
      cont.innerHTML = `<p><button class="btn sm" id="nn">+ Nueva nota</button></p>${ex.notas.map(n => `<div class="card"><div class="row"><b>${fechaCorta(n.fecha)}</b><span class="tag">${esc(n.tipo)}</span><span class="mut">${esc(n.doctor || '')}</span><span style="flex:1"></span><button class="btn sec sm" data-n="${n.id}">Editar</button></div><div style="white-space:pre-wrap;margin-top:6px">${esc(n.texto)}</div></div>`).join('') || '<p class="mut">Sin notas.</p>'}`;
      $('#nn').onclick = async () => { if (await formulario('Nota clínica', C.nota(), {}, d => api('notas', 'POST', { ...d, paciente_id: id }))) recargar(); };
      $$('[data-n]').forEach(b => b.onclick = async () => { const n = ex.notas.find(x => x.id == b.dataset.n); if (await formulario('Editar nota', C.nota(), n, d => api('notas/' + n.id, 'PUT', d), yo.rol === 'admin' ? '<p><button type="button" class="btn rojo sm" id="deln">Eliminar</button></p>' : '', n.id)) recargar(); });
    } else if (tab === 'historial') {
      cont.innerHTML = `<div class="card">${dato('Edad', edad(p.fecha_nacimiento) != null ? edad(p.fecha_nacimiento) + ' años' : '')}${dato('Teléfono', p.telefono)}${dato('Correo', p.email)}${dato('Ocupación', p.ocupacion)}${dato('Emergencia', p.contacto_emergencia)}${dato('Dirección', p.direccion)}<hr style="border:0;border-top:1px solid var(--bd)">
        ${dato('Alergias', p.alergias)}${dato('Enfermedades', p.enfermedades)}${dato('Medicamentos', p.medicamentos)}${dato('Antecedentes', p.antecedentes)}${dato('Observaciones', p.notas)}</div><p class="mut">Usa “Editar datos” para actualizar el historial clínico.</p>`;
    } else {
      cont.innerHTML = `<div class="card" style="padding:4px 10px"><table>${ex.citas.map(c => `<tr><td>${fechaCorta(c.fecha)} ${c.hora}</td><td>${esc(c.motivo || '')}<br><span class="mut">${esc(c.doctor || '')}</span></td><td><span class="tag t-${c.estado}">${c.estado}</span></td></tr>`).join('') || '<tr><td class="mut">Sin citas.</td></tr>'}</table></div>`;
    }
  },

  async cobros() {
    const [trats, pagos] = await Promise.all([api('tratamientos?estado=en curso'), api(`pagos?desde=${hoyISO().slice(0, 8)}01`)]);
    const deb = trats.filter(t => t.total - t.pagado > 0.5).sort((a, b) => (b.total - b.pagado) - (a.total - a.pagado));
    const total = deb.reduce((s, t) => s + t.total - t.pagado, 0);
    main().innerHTML = `<h2>Cobros</h2><div class="grid"><div class="kpi"><span>Por cobrar (tratamientos en curso)</span><b class="deb">${money(total)}</b></div><div class="kpi"><span>Cobrado este mes</span><b class="ok">${money(pagos.reduce((s, x) => s + x.monto, 0))}</b></div></div>
    <h3>Pacientes con saldo</h3><div class="card" style="padding:4px 10px"><table><tr><th>Paciente</th><th>Tratamiento</th><th class="n">Pagado</th><th class="n">Resta</th></tr>${deb.map(t => `<tr class="cl" data-p="${t.paciente_id}"><td><b>${esc(t.paciente)}</b></td><td>${esc(t.nombre)}<br><span class="mut">${esc(t.doctor || '')}</span></td><td class="n">${money(t.pagado)}</td><td class="n deb">${money(t.total - t.pagado)}</td></tr>`).join('') || '<tr><td class="mut">Nadie debe nada 🎉</td></tr>'}</table></div>
    <h3>Pagos de este mes</h3><div class="card" style="padding:4px 10px"><table>${pagos.map(g => `<tr><td>${fechaCorta(g.fecha)}</td><td>${esc(g.paciente)}<br><span class="mut">${esc(g.tratamiento || 'General')}</span></td><td class="hide-m">${g.metodo}</td><td class="n"><b>${money(g.monto)}</b></td></tr>`).join('') || '<tr><td class="mut">Sin pagos.</td></tr>'}</table></div>`;
    $$('tr.cl').forEach(r => r.onclick = () => { VISTAS._tab = 'tratamientos'; location.hash = '#/paciente/' + r.dataset.p; });
  },

  async doctores() {
    const admin = yo.rol === 'admin', res = admin ? await api('resumen?mes=' + hoyISO().slice(0, 7)) : null, pd = admin ? await api('pagos_doctores') : [];
    main().innerHTML = `<h2>Doctores y especialistas <span class="sp"></span>${admin ? '<button class="btn sec sm" id="npd">Registrar pago a doctor</button><button class="btn" id="nd">+ Doctor</button>' : ''}</h2>
    ${doctores.map(d => { const r = res?.doctores.find(x => x.id === d.id); return `<div class="card"><div class="row"><b>${esc(d.nombre)}</b><span class="mut">${esc(d.especialidad || '')}</span><span style="flex:1"></span>${admin ? `<button class="btn sec sm" data-ed="${d.id}">Editar</button>` : ''}</div>
      <div class="mut">${esc(d.telefono || '')} ${d.cedula ? '· Céd. ' + esc(d.cedula) : ''} · Comisión ${d.comision_pct}%</div>
      ${r ? `<div class="grid" style="margin:10px 0 0"><div class="kpi"><span>Cobrado a sus pacientes (mes)</span><b>${money(r.cobrado_mes)}</b></div><div class="kpi"><span>Comisión del mes</span><b>${money(r.comision_mes)}</b></div><div class="kpi"><span>Pendiente de pagarle (acumulado)</span><b class="${r.pendiente > 0.5 ? 'deb' : 'ok'}">${money(r.pendiente)}</b></div></div>` : ''}</div>`; }).join('') || '<p class="mut">Aún no hay doctores. Agrega el primero.</p>'}
    ${admin ? `<h3>Pagos realizados a doctores</h3><div class="card" style="padding:4px 10px"><table>${pd.map(x => `<tr><td>${fechaCorta(x.fecha)}</td><td>${esc(x.doctor)}<br><span class="mut">${esc(x.concepto || '')}</span></td><td class="n"><b>${money(x.monto)}</b></td><td><button class="btn sec sm" data-dpd="${x.id}">✕</button></td></tr>`).join('') || '<tr><td class="mut">Sin pagos.</td></tr>'}</table></div>` : ''}`;
    if (!admin) return;
    $('#nd').onclick = async () => { if (await formulario('Nuevo doctor', C.doctor(), {}, d => api('doctores', 'POST', d))) VISTAS.doctores(); };
    $('#npd').onclick = async () => { if (await formulario('Pago a doctor', C.pagodoc(), {}, d => api('pagos_doctores', 'POST', d))) VISTAS.doctores(); };
    $$('[data-ed]').forEach(b => b.onclick = async () => { const d = doctores.find(x => x.id == b.dataset.ed); if (await formulario('Editar doctor', C.doctor(), d, x => api('doctores/' + d.id, 'PUT', x))) VISTAS.doctores(); });
    $$('[data-dpd]').forEach(b => b.onclick = async () => { if (confirm('¿Eliminar este pago?')) { await api('pagos_doctores/' + b.dataset.dpd, 'DELETE').catch(falla); VISTAS.doctores(); } });
  },

  async gastos() {
    const mes = VISTAS._mesG || hoyISO().slice(0, 7), gs = await api(`gastos?desde=${mes}-01&hasta=${mes}-31`);
    const tot = t => gs.filter(g => g.tipo === t).reduce((s, g) => s + g.monto, 0);
    main().innerHTML = `<h2>Gastos <span class="sp"></span><input type="month" id="mes" value="${mes}" style="width:auto"><button class="btn" id="ng">+ Gasto</button></h2>
    <div class="grid"><div class="kpi"><span>Fijos</span><b>${money(tot('fijo'))}</b></div><div class="kpi"><span>Variables</span><b>${money(tot('variable'))}</b></div><div class="kpi"><span>Total del mes</span><b>${money(tot('fijo') + tot('variable'))}</b></div></div>
    <div class="card" style="padding:4px 10px"><table><tr><th>Fecha</th><th>Concepto</th><th>Tipo</th><th class="n">Monto</th><th></th></tr>${gs.map(g => `<tr><td>${fechaCorta(g.fecha)}</td><td>${esc(g.concepto)}<br><span class="mut">${esc(g.categoria || '')} ${g.proveedor ? '· ' + esc(g.proveedor) : ''}</span></td><td><span class="tag">${g.tipo}</span></td><td class="n"><b>${money(g.monto)}</b></td><td class="n"><button class="btn sec sm" data-g="${g.id}">Editar</button></td></tr>`).join('') || '<tr><td class="mut">Sin gastos este mes.</td></tr>'}</table></div>`;
    $('#mes').onchange = e => { VISTAS._mesG = e.target.value; VISTAS.gastos(); };
    $('#ng').onclick = async () => { if (await formulario('Nuevo gasto', C.gasto(), { tipo: 'variable' }, d => api('gastos', 'POST', d))) VISTAS.gastos(); };
    $$('[data-g]').forEach(b => b.onclick = async () => { const g = gs.find(x => x.id == b.dataset.g); if (await formulario('Editar gasto', C.gasto(), g, d => api('gastos/' + g.id, 'PUT', d), '<p><button type="button" class="btn rojo sm" id="delg">Eliminar</button></p>', g.id)) VISTAS.gastos(); });
  },

  async resumen() {
    const mes = VISTAS._mesR || hoyISO().slice(0, 7), r = await api('resumen?mes=' + mes);
    main().innerHTML = `<h2>Resumen del mes <span class="sp"></span><input type="month" id="mes" value="${mes}" style="width:auto"><button class="btn sec noprint" onclick="print()">Imprimir</button></h2>
    <div class="grid"><div class="kpi"><span>Ingresos</span><b class="ok">${money(r.ingresos)}</b></div><div class="kpi"><span>Gastos fijos</span><b>${money(r.gFijos)}</b></div><div class="kpi"><span>Gastos variables</span><b>${money(r.gVar)}</b></div><div class="kpi"><span>Pagos a doctores</span><b>${money(r.pagoDocs)}</b></div><div class="kpi"><span>Utilidad del mes</span><b class="${r.utilidad < 0 ? 'deb' : 'ok'}">${money(r.utilidad)}</b></div><div class="kpi"><span>Por cobrar (total)</span><b class="deb">${money(r.porCobrar)}</b></div></div>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(280px,1fr))"><div class="card"><b>Ingresos por método</b><table>${r.porMetodo.map(m => `<tr><td>${m.metodo}</td><td class="n">${money(m.total)}</td></tr>`).join('') || '<tr><td class="mut">—</td></tr>'}</table></div>
    <div class="card"><b>Gastos por categoría</b><table>${r.porCategoria.map(m => `<tr><td>${esc(m.categoria || 'Sin categoría')} <span class="tag">${m.tipo}</span></td><td class="n">${money(m.total)}</td></tr>`).join('') || '<tr><td class="mut">—</td></tr>'}</table></div>
    <div class="card"><b>Citas</b><table>${r.citas.map(m => `<tr><td>${m.estado}</td><td class="n">${m.n}</td></tr>`).join('') || '<tr><td class="mut">—</td></tr>'}</table></div></div>`;
    $('#mes').onchange = e => { VISTAS._mesR = e.target.value; VISTAS.resumen(); };
  },

  async ajustes() {
    const info = await api('info'), admin = yo.rol === 'admin', us = admin ? await api('usuarios') : [];
    main().innerHTML = `<h2>Ajustes</h2>
    <div class="card"><b>Entrar desde otra computadora o el celular</b><p class="mut">Conecta el dispositivo a la misma red Wi-Fi y abre cualquiera de estas direcciones en el navegador:</p>
      ${info.ips.map(ip => `<div><code style="font-size:16px">http://${ip}:${info.puerto}</code></div>`).join('') || '<p class="mut">No se detectó red local.</p>'}
      <p class="mut">Tip: en el celular, menú del navegador → “Agregar a pantalla de inicio” para usarlo como app. Si no abre, permite el puerto ${info.puerto} en el Firewall de Windows (la primera vez Windows pregunta).</p></div>
    ${admin ? `<div class="card"><b>Respaldo</b><p class="mut">Cada día se guarda una copia automática en la carpeta <code>datos/respaldos</code>. Descarga una copia y guárdala en USB o nube.</p><a class="btn sm" href="/api/respaldo">Descargar respaldo ahora</a></div>
    <div class="card"><div class="row"><b>Usuarios</b><span style="flex:1"></span><button class="btn sm" id="nu">+ Usuario</button></div><table>${us.filter(u => u.activo).map(u => `<tr><td>${esc(u.nombre)}<br><span class="mut">${esc(u.usuario)}</span></td><td>${u.rol === 'admin' ? 'Administrador' : 'Recepción (sin gastos ni resumen)'}</td><td class="n">${u.id !== yo.id ? `<button class="btn sec sm" data-du="${u.id}">Desactivar</button>` : ''}</td></tr>`).join('')}</table></div>` : ''}
    <div class="card"><button class="btn sec sm" id="cc">Cambiar mi contraseña</button></div>`;
    $('#cc').onclick = () => formulario('Cambiar contraseña', [{ k: 'actual', l: 'Contraseña actual', t: 'password', req: 1, full: 1 }, { k: 'nueva', l: 'Nueva contraseña (mín. 6)', t: 'password', req: 1, full: 1 }], {}, d => api('clave', 'POST', d)).then(ok => ok && toast('Contraseña cambiada'));
    if (admin) {
      $('#nu').onclick = async () => { if (await formulario('Nuevo usuario', [{ k: 'nombre', l: 'Nombre', req: 1, full: 1 }, { k: 'usuario', l: 'Usuario (sin espacios)', req: 1 }, { k: 'clave', l: 'Contraseña', t: 'password', req: 1 }, { k: 'rol', l: 'Rol', t: 'select', opts: [['recepcion', 'Recepción'], ['admin', 'Administrador']], full: 1 }], {}, d => api('usuarios', 'POST', d))) VISTAS.ajustes(); };
      $$('[data-du]').forEach(b => b.onclick = async () => { if (confirm('¿Desactivar este usuario?')) { await api('usuarios/' + b.dataset.du, 'DELETE').catch(falla); VISTAS.ajustes(); } });
    }
  },
};
const wa = (tel, txt) => { let n = String(tel).replace(/\D/g, ''); if (n.length === 10) n = '52' + n; return `https://wa.me/${n}${txt ? '?text=' + encodeURIComponent(txt) : ''}`; };

// Los botones "Eliminar" viven dentro de los formularios; se resuelven por el elemento abierto.
document.addEventListener('click', async e => {
  const b = e.target.closest('button[id^=del]'); if (!b) return;
  const mapa = { delp: 'pacientes', deltr: 'tratamientos', deln: 'notas', delc: 'citas', delg: 'gastos' };
  const dlg = b.closest('dialog'); if (!dlg || !dlg._del) return;
  if (!confirm('¿Seguro? Esta acción no se puede deshacer.')) return;
  try { await api(`${mapa[b.id]}/${dlg._del}`, 'DELETE'); dlg.close(); dlg.remove(); toast('Eliminado'); if (b.id === 'delp') location.hash = '#/pacientes'; else ruta(); } catch (er) { falla(er); }
});

// ---- inicio de sesión ---------------------------------------------------------------------
async function iniciar() {
  const st = await api('estado');
  if (st.usuario) { yo = st.usuario; marco(); if (!location.hash) location.hash = '#/agenda'; return ruta(); }
  $('#root').innerHTML = `<div class="login card"><h2 style="justify-content:center">🦷 Clínica Dental</h2>${st.configurado ? `<p class="mut" style="text-align:center">Inicia sesión</p><form id="lf"><label>Usuario</label><input id="u" autocomplete="username" required><label>Contraseña</label><input id="c" type="password" autocomplete="current-password" required><p><button class="btn" style="width:100%">Entrar</button></p></form>` :
    `<p class="mut">Bienvenido. Crea la contraseña del administrador (usuario: <b>admin</b>).</p><form id="lf"><label>Tu nombre</label><input id="n" required><label>Contraseña (mín. 6)</label><input id="c" type="password" minlength="6" autocomplete="new-password" required><p><button class="btn" style="width:100%">Crear y entrar</button></p></form>`}</div>`;
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    try { const r = st.configurado ? await api('login', 'POST', { usuario: $('#u').value, clave: $('#c').value }) : await api('configurar', 'POST', { nombre: $('#n').value, clave: $('#c').value }); location.hash = '#/agenda'; iniciar(); } catch (er) { toast(er.message); }
  };
}
iniciar();
