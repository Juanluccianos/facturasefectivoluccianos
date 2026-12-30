/* =============================================================================
 *  Gastos con tarjeta y efectivo — Lucciano's (frontend)
 *  Vanilla JS, sin build. Habla con el Worker (window.GASTOS_API).
 *  Rutas: #/inicio, #/revisar, #/comprobantes, #/comprobante/ID, #/shares,
 *         #/resumenes, #/resumen/ID, #/admin, #/guia, #/cuenta
 * ============================================================================= */
'use strict';

/* Entrada desde Herramientas: si en este navegador quedó la sesión de OTRA persona (o una sesión vieja,
   anterior al login único), se descarta y el portal consigue la de quien está usando la compu. */
(function controlarCuenta() {
  const m = location.hash.match(/^#portal(?:!(\d+))?(?:=.*)?$/);
  if (!m) return;
  try {
    const uid = m[1], claves = ['gastos_token'];
    const tok = localStorage.getItem(claves[0]) || '';
    const token = (() => { try { const j = JSON.parse(tok); return (j && j.token) || j || ''; } catch { return tok; } })();
    const central = /^[A-Za-z0-9_-]{43}$/.test(String(token));
    const dueno = localStorage.getItem('herr_uid');
    if (token && (!central || (uid && dueno !== uid))) { claves.forEach(k => localStorage.removeItem(k)); localStorage.removeItem('herr_uid'); }
    if (uid) history.replaceState(null, '', location.pathname + location.search + location.hash.replace('!' + uid, ''));
  } catch (e) { /* sin storage */ }
})();

// ---------------------------------------------------------------------------
//  Estado y utilidades
// ---------------------------------------------------------------------------
// La dirección del servidor es fija: no se puede cambiar desde un link ni queda guardada en el navegador.
// Se borra la que pudo haber quedado de versiones anteriores.
try { localStorage.removeItem('gastos_api'); } catch (e) { /* sin storage */ }
const API = String(window.GASTOS_API).replace(/\/$/, '');

// Login único: la sesión viene del portal de Herramientas (Worker acceso-api)
const PORTAL = 'https://herramientas.luccianos.com.ar';
const ACCESO_API = 'https://acceso-api.lucciano-viaticos.workers.dev';
const ACCESO_APP = 'efectivo';
// Se entra solo desde el portal de Herramientas: los usuarios y las claves se manejan ahí.
const LOGIN_VIEJO = false;
const esTokenViejo = (t) => /^[a-f0-9]{64}$/i.test(t || '');
// Operativos con una sola app (supervisores, escaneo): sin botón para volver a Herramientas
try { if (localStorage.getItem('herr_portal') === '0') document.head.insertAdjacentHTML('beforeend', '<style>[aria-label="Volver al portal"]{display:none!important}</style>'); } catch (e) { /* sin storage */ }

const S = { token: null, user: null, arca: 'off', cuentas: null, pdfUrl: null, vista: null };
try { S.token = localStorage.getItem('gastos_token'); } catch { /* sin storage */ }

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const pl = (n, uno, varios) => `${n} ${Number(n) === 1 ? uno : varios}`;
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NIVEL = { carga: 1, aprobador: 2, admin: 3 };
const puede = (rol) => S.user && NIVEL[S.user.rol] >= NIVEL[rol];

const fmtNum = new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Formateadores a prueba de datos raros: nunca devuelven "undefined", "NaN" ni "Invalid Date".
const $$m = (n) => { if (n === null || n === undefined || n === '') return '—'; const x = Number(n); return Number.isFinite(x) ? '$ ' + fmtNum.format(x) : '—'; };
// Fechas: acepta AAAA-MM-DD (nuestra base) y DD/MM/AAAA (Shares); cualquier otra cosa se muestra tal cual
const fmtF = (v) => {
  if (!v) return '—';
  const s = String(v).trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return `${m[3].padStart(2, '0')}/${m[2].padStart(2, '0')}/${m[1]}`;
  if ((m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/))) return `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}/${m[3]}`;
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return `${m[3]}/${m[2]}/${m[1]}`;
  return s;
};
const fmtFH = (s) => {
  if (!s) return '—';
  const t = String(s);
  const d = new Date(t.replace(' ', 'T') + (/Z|[+-]\d{2}:?\d{2}$/.test(t) || !/\d{2}:\d{2}/.test(t) ? '' : 'Z'));
  return Number.isNaN(d.getTime()) ? fmtF(t) : d.toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
};
const nroCbte = (f) => (f.pto_vta != null && f.numero != null) ? `${String(f.pto_vta).padStart(5, '0')}-${String(f.numero).padStart(8, '0')}` : '—';
const fmtCuit = (c) => { c = String(c || ''); return c.length === 11 ? `${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}` : (c || '—'); };
const TIPOS = { 1: 'FA', 2: 'ND A', 3: 'NC A', 6: 'FB', 7: 'ND B', 8: 'NC B', 11: 'FC', 12: 'ND C', 13: 'NC C', 51: 'FM', 52: 'ND M', 53: 'NC M', 201: 'FCE A', 202: 'ND FCE A', 203: 'NC FCE A', 206: 'FCE B', 207: 'ND FCE B', 208: 'NC FCE B', 211: 'FCE C', 212: 'ND FCE C', 213: 'NC FCE C', 17: 'LSP A', 18: 'LSP B', 81: 'TFA', 82: 'TFB', 83: 'Tique' };
const ESTADOS = { leyendo: 'Leyendo', pendiente_lectura: 'Lectura en cola', error_lectura: 'No se pudo leer', excepcion: 'Para revisar', lista: 'Lista para Shares', cargada: 'Cargada en Shares', error_shares: 'Error Shares', rechazada: 'Rechazada' };
const badgeEstado = (e) => `<span class="badge b-${esc(e)}">${esc(ESTADOS[e] || e)}</span>`;
const JURIS = ['SIRCIP', 'BUENOS AIRES', 'CABA', 'CORDOBA', 'SANTA FE', 'MENDOZA', 'NEUQUEN', 'SALTA', 'TUCUMAN', 'CHACO', 'MISIONES', 'RIO NEGRO', 'CORRIENTES', 'CHUBUT', 'LA PAMPA', 'TIERRA DEL FUEGO', 'CATAMARCA', 'SANTA CRUZ', 'ENTRE RIOS'];

function toast(msg, error = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'ver' + (error ? ' error' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.className = ''; }, error ? 6000 : 3000);
}

/* Redibujo suave: cuando llegan datos nuevos de fondo, la pantalla se actualiza sin saltos (sin animaciones,
   en el mismo lugar del scroll). Si la persona está escribiendo o tiene una ventana abierta, espera a que termine. */
let redibujoPendiente = null;
function ocupadoParaRedibujar() {
  const a = document.activeElement;
  if (a && a.matches && a.matches('input, textarea, select, [contenteditable="true"]')) return true;
  // Solo cuenta una ventana que se esté viendo de verdad (la caja de la ventana existe siempre, adentro de un contenedor oculto)
  return [...document.querySelectorAll('dialog[open], .modal-bg:not(.hidden), .modal.abierto, .hoja.abierta, .overlay.abierto, [aria-modal="true"]')]
    .some(e => !e.closest('[hidden]') && e.getClientRects().length > 0);
}
function redibujoSuave(dibujar) {
  clearTimeout(redibujoPendiente);
  if (ocupadoParaRedibujar()) { redibujoPendiente = setTimeout(() => redibujoSuave(dibujar), 2500); return; }
  if (!document.getElementById('estilo-redibujo')) document.head.insertAdjacentHTML('beforeend', '<style id="estilo-redibujo">.redibujo-suave *, .redibujo-suave *::before, .redibujo-suave *::after { animation: none !important; transition: none !important; }</style>');
  const y = window.scrollY, raiz = document.documentElement;
  const scrolls = [...document.querySelectorAll('main, .main, .contenido, .tabla-wrap')].map(e => [e, e.scrollTop]);
  raiz.classList.add('redibujo-suave');
  Promise.resolve().then(dibujar).catch(() => null).then(() => new Promise(r => setTimeout(r, 60))).then(() => {
    window.scrollTo(0, y);
    scrolls.forEach(([e, t]) => { if (e.isConnected) e.scrollTop = t; });
    requestAnimationFrame(() => requestAnimationFrame(() => raiz.classList.remove('redibujo-suave')));
  });
}

/* ---- Pantallas rápidas: el inicio y la salud muestran al instante lo último que se vio y se actualizan solas
   de fondo (si llegó algo nuevo, la pantalla se vuelve a dibujar). Se guarda en este navegador, por persona. ---- */
const RAPIDAS = /^\/api\/(tablero|salud)(\?|$)/;
const RAPIDA_FRESCA_MS = 15000;
const rapidaEnCurso = new Set();
let rapidaRedibujo = null;
function rapidaClave(path) { let u = ''; try { u = localStorage.getItem('herr_uid') || ''; } catch (e) { /* sin storage */ } return 'rapida:' + u + ':' + path; }
function rapidaGuardar(k, d) { try { localStorage.setItem(k, JSON.stringify({ at: Date.now(), data: d })); } catch (e) { /* sin lugar: se ignora */ } }
// ---------------------------------------------------------------------------
//  Personas: nombre y apellido (como está cargado en el portal) en vez del mail. Se guarda en el
//  navegador para que las pantallas abran al instante y se renueva por atrás al entrar.
// ---------------------------------------------------------------------------
const PERSONAS_K = 'personas_v1:' + location.host;
let PERSONAS = (() => { try { return JSON.parse(localStorage.getItem(PERSONAS_K) || '{}') || {}; } catch (e) { return {}; } })();
function persona(x) {
  const s = String(x ?? '').trim();
  if (!s) return '';
  if (!s.includes('@')) return s === 'sistema' ? 'Sistema' : s;
  const e = s.toLowerCase().replace(/#reemplazado-\d+$/, '');
  if (PERSONAS[e]) return PERSONAS[e];
  const yo = S.user;
  if (yo && String(yo.email || '').toLowerCase() === e && yo.nombre && !String(yo.nombre).includes('@')) return yo.nombre;
  return e.split('@')[0];
}
function cargarPersonas(alCambiar) {
  return api('/api/personas').then(r => {
    const nuevo = (r && r.personas) || {};
    const cambio = JSON.stringify(nuevo) !== JSON.stringify(PERSONAS);
    PERSONAS = nuevo;
    try { localStorage.setItem(PERSONAS_K, JSON.stringify(nuevo)); } catch (e) { /* sin lugar */ }
    if (cambio && alCambiar) alCambiar();
  }).catch(() => null);
}
async function api(path, opts = {}) {
  const metodo = String(opts.method || 'GET').toUpperCase();
  if (metodo !== 'GET') {
    // se cambió algo: lo guardado de las pantallas rápidas (tablero, contadores) ya no vale
    const r = await apiRed(path, opts);
    try { const pre = rapidaClave(''); Object.keys(localStorage).filter(k => k.startsWith(pre)).forEach(k => localStorage.removeItem(k)); } catch (e) { /* sin storage */ }
    return r;
  }
  if (opts.raw || !RAPIDAS.test(path)) return apiRed(path, opts);
  const k = rapidaClave(path);
  let c = null;
  try { c = JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { c = null; }
  if (c && Date.now() - c.at < RAPIDA_FRESCA_MS) return c.data;
  if (!c) { const d = await apiRed(path, opts); rapidaGuardar(k, d); return d; }
  if (!rapidaEnCurso.has(k)) {
    rapidaEnCurso.add(k);
    const hash = location.hash;
    apiRed(path, opts).then(d => {
      const cambio = JSON.stringify(d) !== JSON.stringify(c.data);
      rapidaGuardar(k, d);
      if (cambio && location.hash === hash) { clearTimeout(rapidaRedibujo); rapidaRedibujo = setTimeout(() => redibujoSuave(() => { if (typeof router === 'function') return router(); }), 150); }
    }).catch(() => { /* sin conexión: queda lo guardado */ }).finally(() => rapidaEnCurso.delete(k));
  }
  return c.data;
}

async function apiRed(path, { method = 'GET', body, raw = false } = {}) {
  // "Failed to fetch" = no llegó ninguna respuesta (corte de red, el Worker se reinició o se pasó de tiempo).
  // Las consultas (GET) se reintentan solas 2 veces; las que modifican datos no, para no duplicar nada.
  let res;
  for (let intento = 0; ; intento++) {
    try {
      res = await fetch(API + path, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (method === 'GET' && [502, 503, 504].includes(res.status) && intento < 2) throw new TypeError('HTTP ' + res.status);
      break;
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      if (method !== 'GET' || intento >= 2) throw new Error(method === 'GET' ? 'No hay conexión con el servidor. Probá de nuevo en unos segundos.' : 'Se cortó la conexión y no sé si se guardó. Recargá la factura antes de volver a intentar.');
      await new Promise(r => setTimeout(r, 700 * (intento + 1)));
    }
  }
  if (res.status === 401 && S.token && !path.startsWith('/api/login')) {
    salir(false);
    throw new Error('La sesión venció. Volvé a ingresar.');
  }
  if (raw) { if (!res.ok) throw new Error('HTTP ' + res.status); return res; }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'HTTP ' + res.status);
  return data;
}

// Envuelve un botón: lo deshabilita con spinner mientras corre la acción
async function conBoton(btn, fn) {
  const txt = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="cargando"></span>'; }
  try { return await fn(); }
  catch (e) { toast(e.message, true); }
  finally { if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = txt; } }
}

function modal(html, { ancho = false, alMontar } = {}) {
  const m = $('#modal');
  $('.modal-box', m).classList.toggle('ancho', ancho);
  $('.modal-cuerpo', m).innerHTML = html;
  m.hidden = false;
  const cerrar = () => { m.hidden = true; $('.modal-cuerpo', m).innerHTML = ''; };
  $('.modal-cerrar', m).onclick = cerrar;
  m.onclick = (e) => { if (e.target === m) cerrar(); };
  if (alMontar) alMontar($('.modal-cuerpo', m), cerrar);
  const primero = $('input, textarea, select', m);
  if (primero) setTimeout(() => primero.focus(), 30);
  return cerrar;
}

// Confirmación propia (en vez de confirm() del navegador, que Chrome puede bloquear en silencio
// si alguna vez se tildó "no permitir más diálogos": ahí el botón parece no hacer nada)
function confirmar(texto, { boton = 'Sí, seguir', peligro = false } = {}) {
  return new Promise((resolve) => {
    let hecho = false;
    modal(`<h2 style="margin-bottom:6px">¿Confirmás?</h2><p class="muted" style="white-space:pre-line;margin:0 0 18px">${esc(texto)}</p>
      <div class="acciones" style="justify-content:flex-end"><button class="btn" data-no>Cancelar</button><button class="btn ${peligro ? 'btn-rojo' : 'btn-acento'}" data-si>${esc(boton)}</button></div>`, {
      alMontar: (el, cerrar) => {
        const fin = (v) => { if (hecho) return; hecho = true; cerrar(); resolve(v); };
        $('[data-si]', el).onclick = () => fin(true);
        $('[data-no]', el).onclick = () => fin(false);
        setTimeout(() => $('[data-si]', el)?.focus(), 0);
        const obs = new MutationObserver(() => { if ($('#modal').hidden) { obs.disconnect(); if (!hecho) { hecho = true; resolve(false); } } });
        obs.observe($('#modal'), { attributes: true });
      },
    });
  });
}

function pedirTexto({ titulo, ayuda = '', etiqueta = 'Comentario', boton = 'Confirmar', minimo = 5, valor = '' }) {
  return new Promise((resolve) => {
    let listo = false;
    modal(`<h2>${esc(titulo)}</h2>${ayuda ? `<p class="muted">${esc(ayuda)}</p>` : ''}
      <div class="campo"><label>${esc(etiqueta)}</label><textarea id="pt-txt">${esc(valor)}</textarea></div>
      <div class="acciones"><button class="btn btn-negro" id="pt-ok">${esc(boton)}</button><button class="btn" id="pt-no">Cancelar</button></div>`, {
      alMontar: (el, cerrar) => {
        $('#pt-ok', el).onclick = () => {
          const v = $('#pt-txt', el).value.trim();
          if (v.length < minimo) { toast(`Escribí al menos ${minimo} caracteres.`, true); return; }
          listo = true; cerrar(); resolve(v);
        };
        $('#pt-no', el).onclick = () => { cerrar(); resolve(null); };
        const obs = new MutationObserver(() => { if ($('#modal').hidden) { obs.disconnect(); if (!listo) resolve(null); } });
        obs.observe($('#modal'), { attributes: true });
      },
    });
  });
}

async function cuentas(forzar = false) {
  if (!S.cuentas || forzar) S.cuentas = (await api('/api/cuentas')).cuentas;
  return S.cuentas;
}
function nombreCuenta(cod) {
  const c = (S.cuentas || []).find(x => String(x.codigo_concepto) === String(cod));
  return c ? c.denominacion : '';
}
function datalistCuentas() {
  return `<datalist id="dl-cuentas">${(S.cuentas || []).map(c => `<option value="${c.codigo_concepto}">${esc(c.denominacion)}</option>`).join('')}</datalist>`;
}

// Lee un Excel/CSV con SheetJS → array de filas (array de arrays)
async function leerPlanilla(file) {
  if (!window.XLSX) throw new Error('No cargó la librería de Excel. Revisá la conexión.');
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
}
// Un texto que empieza con = + - @ Excel lo toma como fórmula: se le antepone un apóstrofo. Los números quedan igual
const celdaCsv = (v) => { const s = String(v ?? ''); return `"${(/^([=+@\t\r]|-.)/.test(s) && !/^[+-]?[\d.,]+ ?%?$/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
function descargarCsv(nombre, filas) {
  const csv = filas.map(f => f.map(celdaCsv).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------------------------------------------------------------------------
//  Sesión
// ---------------------------------------------------------------------------
function guardarToken(t) { S.token = t; try { t ? localStorage.setItem('gastos_token', t) : localStorage.removeItem('gastos_token'); } catch { } }
async function salir(llamarApi = true) {
  // Sesión del portal: se cierra en el portal
  if (llamarApi && S.token && !esTokenViejo(S.token)) {
    await fetch(ACCESO_API + '/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + S.token } }).catch(() => null);
    guardarToken(null); S.user = null;
    location.href = PORTAL;
    return;
  }
  return salirViejo(llamarApi);
}

// Llegada desde el portal: si ya tiene sesión entra al instante; si no, el portal le consigue una y lo devuelve
async function canjearAcceso() {
  // #portal o #portal=<ruta>: llega desde Herramientas (con la ruta a abrir, si vino del buscador o de un pendiente)
  const mPortal = location.hash.match(/^#portal(?:=(.+))?$/);
  if (mPortal) {
    const destino = mPortal[1] ? decodeURIComponent(mPortal[1]) : '';
    history.replaceState(null, '', location.pathname + location.search + destino);
    if (!S.token) { location.replace(PORTAL + '/#ir=' + ACCESO_APP); return 'redirigiendo'; }
    return;
  }
  const m = location.hash.match(/^#acceso=([\w-]+)$/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search + '');
  try {
    const res = await fetch(ACCESO_API + '/canjear', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ codigo: m[1], app: ACCESO_APP }),
    });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(r.error || 'No se pudo ingresar.');
    guardarToken(r.token);
    try { localStorage.setItem('herr_uid', String(r.usuario?.id || '')); } catch (e2) { /* sin storage */ }
    try { localStorage.setItem('herr_portal', r.ve_portal === false ? '0' : '1'); } catch (e2) { /* sin storage */ }
  } catch (e) {
    setTimeout(() => toast(e.message.includes('fetch') ? 'No se pudo conectar para ingresar. Volvé a entrar desde el portal.' : e.message, true), 400);
  }
}

async function salirViejo(llamarApi = true) {
  if (llamarApi) await api('/api/logout', { method: 'POST' }).catch(() => null);
  guardarToken(null); S.user = null; S.cuentas = null;
  location.hash = '';
  vistaLogin();
}

// ---------------------------------------------------------------------------
//  Íconos (trazo de 2px, estilo feather) y avatares
// ---------------------------------------------------------------------------
const svgI = (p) => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICO = {
  local: svgI('<path d="M3 9.5 12 3l9 6.5"/><path d="M5 8.5V21h14V8.5"/><path d="M10 21v-6h4v6"/>'),
  home: svgI('<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>'),
  inbox: svgI('<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>'),
  doc: svgI('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>'),
  send: svgI('<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/>'),
  users: svgI('<path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/><circle cx="9" cy="8" r="4"/><path d="M17 11a3 3 0 1 0 0-6M21 21v-2a4 4 0 0 0-3-3.87"/>'),
  gear: svgI('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
  search: svgI('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
  upload: svgI('<path d="M12 15V3M8 7l4-4 4 4"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>'),
  refresh: svgI('<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>'),
  logout: svgI('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>'),
  check: svgI('<path d="M20 6 9 17l-5-5"/>'),
  arrow: svgI('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  back: svgI('<path d="M19 12H5M11 18l-6-6 6-6"/>'),
  user: svgI('<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>'),
  copy: svgI('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>'),
  shield: svgI('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>'),
  calc: svgI('<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01M8 19h8"/>'),
  x: svgI('<path d="M6 6l12 12M18 6 6 18"/>'),
  mail: svgI('<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>'),
  sparkle: svgI('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>'),
  sun: svgI('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  moon: svgI('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
  info: svgI('<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>'),
  alert: svgI('<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>'),
  coin: svgI('<circle cx="12" cy="12" r="9"/><path d="M14.5 9.5a2.5 2.5 0 0 0-2.5-1.5c-1.4 0-2.5.8-2.5 2s1.1 1.7 2.5 2 2.5.8 2.5 2-1.1 2-2.5 2a2.6 2.6 0 0 1-2.5-1.5M12 6.5V8M12 16v1.5"/>'),
  ojo: svgI('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  ojoNo: svgI('<path d="M9.9 4.2A10 10 0 0 1 12 4c6.5 0 10 8 10 8a17 17 0 0 1-2.2 3.2M6.6 6.6A17 17 0 0 0 2 12s3.5 8 10 8a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M2 2l20 20"/>'),
  clock: svgI('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  calendar: svgI('<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01"/>'),
  chart: svgI('<path d="M3 3v18h18"/><path d="M7 16v-5M12 16V8M17 16v-8"/>'),
  chat: svgI('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z"/>'),
  phone: svgI('<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>'),
  sliders: svgI('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'),
  camara: svgI('<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>'),
  tarjeta: svgI('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>'),
  mas: svgI('<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>'),
  link: svgI('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>'),
  book: svgI('<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>'),
};
const COLORES_AV = ['#b0254a', '#2d5bba', '#1f7a45', '#a85a07', '#6b4bb8', '#0f7d86', '#7a4a2e', '#c0392b'];
const iniciales = (s) => String(s || '?').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w.length > 2 && !/^(SRL|SAS|S\.?A\.?|SA|SOCIEDAD|ANONIMA)$/i.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase() || String(s || '?').slice(0, 1).toUpperCase();
const colorDe = (s) => COLORES_AV[[...String(s || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORES_AV.length];
const cuad = (s) => `<span class="cuad" style="background:${colorDe(s)}" aria-hidden="true">${esc(iniciales(s))}</span>`;
const nombreProv = (f) => f.razon_social_emisor || 'Sin identificar';
const $$corto = (n) => { n = Number(n) || 0; return Math.abs(n) >= 1e6 ? '$ ' + (n / 1e6).toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' M' : $$m(n); };

// Ojito para ver la contraseña: se agrega solo a cualquier campo de contraseña que aparezca (login, Mi cuenta, modales)
function ojosClave(root = document) {
  $$('input[type="password"]:not([data-ojo])', root).forEach(inp => {
    inp.dataset.ojo = '1';
    const caja = document.createElement('span');
    caja.className = 'clave-caja';
    inp.parentNode.insertBefore(caja, inp);
    caja.appendChild(inp);
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'clave-ojo'; b.tabIndex = -1;
    b.setAttribute('aria-label', 'Mostrar contraseña'); b.title = 'Mostrar contraseña';
    b.innerHTML = ICO.ojo;
    b.onclick = () => {
      const ver = inp.type === 'password';
      inp.type = ver ? 'text' : 'password';
      b.innerHTML = ver ? ICO.ojoNo : ICO.ojo;
      const t = ver ? 'Ocultar contraseña' : 'Mostrar contraseña';
      b.setAttribute('aria-label', t); b.title = t;
      inp.focus();
    };
    caja.appendChild(b);
  });
}
new MutationObserver(() => ojosClave()).observe(document.documentElement, { childList: true, subtree: true });

// Tema claro/oscuro (lo inicializa index.html antes de pintar)
function temaActual() { const t = document.documentElement.dataset.theme; return t || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); }
function alternarTema() {
  const nuevo = temaActual() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = nuevo;
  try { localStorage.setItem('gastos_tema', nuevo); } catch { }
  const b = $('#b-tema'); if (b) b.innerHTML = nuevo === 'dark' ? ICO.sun : ICO.moon;
}


// ---- Actualizar: trae datos frescos y, si hay una versión nueva de la app, la carga ----
async function actualizar() {
  const b = $('#b-actualizar');
  if (b) b.classList.add('girando');
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg) {
      await reg.update().catch(() => null);
      if (reg.waiting || reg.installing) { location.reload(); return; }
    }
    S.cnt = null; S.cuentas = null; S.cuentasTodas = null;
    await router();
    toast('Actualizado');
  } finally { const x = $('#b-actualizar'); if (x) x.classList.remove('girando'); }
}

// ---- App instalable (celular) ----
const esStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const esIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.instalar = e; $$('[data-instalar]').forEach(x => pintarInstalar(x)); });
window.addEventListener('appinstalled', () => { S.instalar = null; toast('Listo: la app quedó en tu pantalla de inicio'); });
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => null));
}
// Tarjeta "Instalar en el celular" (Mi cuenta)
function pintarInstalar(el) {
  if (esStandalone()) { el.innerHTML = `<p class="con-ico">${ICO.check}Ya la estás usando como app instalada.</p>`; return; }
  if (S.instalar) {
    el.innerHTML = `<p class="muted">Queda con el logo de Lucciano's en tu pantalla de inicio y abre directo, sin el navegador.</p><button class="btn btn-acento" data-btn-instalar>${ICO.phone}Instalar la app</button>`;
    $('[data-btn-instalar]', el).onclick = async () => { const p = S.instalar; S.instalar = null; p.prompt(); await p.userChoice.catch(() => null); pintarInstalar(el); };
    return;
  }
  el.innerHTML = esIOS()
    ? `<p class="muted">En el iPhone, abrí la app en <b>Safari</b>, tocá el botón <b>Compartir</b> (el cuadrado con la flecha para arriba) y elegí <b>“Agregar a inicio”</b>.</p>`
    : `<p class="muted">Abrí la app en <b>Chrome</b> desde el celular, tocá el menú <b>⋮</b> y elegí <b>“Instalar app”</b> o <b>“Agregar a la pantalla principal”</b>.</p>`;
}
const bloqueInstalar = () => `<div class="panel panel-pad" style="max-width:560px"><h2 style="margin-bottom:8px">Instalar en el celular</h2><div data-instalar></div></div>`;
function montarInstalar(root = document) { $$('[data-instalar]', root).forEach(x => pintarInstalar(x)); }


const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
let _pdfjsCarga = null;
function cargarPdfjs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!_pdfjsCarga) _pdfjsCarga = new Promise((ok, mal) => {
    const sc = document.createElement('script');
    sc.src = PDFJS + 'pdf.min.js'; sc.integrity = 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e'; sc.crossOrigin = 'anonymous';
    sc.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js'; ok(window.pdfjsLib); };
    sc.onerror = () => { _pdfjsCarga = null; mal(new Error('no cargó pdf.js')); };
    document.head.appendChild(sc);
  });
  return _pdfjsCarga;
}

async function cargarPdf(ruta) {
  if (!$('#visor')) return;
  try {
    const res = await api(ruta, { raw: true });
    const blob = await res.blob();
    if (S.pdfUrl) URL.revokeObjectURL(S.pdfUrl);
    S.pdfUrl = URL.createObjectURL(blob);
    S.pdfBytes = new Uint8Array(await blob.arrayBuffer());
    await mostrarPdf();
  } catch (e) {
    if ($('#visor')) $('#visor').innerHTML = `<div class="vacio">No se pudo cargar el PDF: ${esc(e.message)}</div>`;
  }
}

async function mostrarPdf() {
  const visor = $('#visor');
  if (!visor || !S.pdfUrl) return;
  S.pdfZoom = S.pdfZoom || 1;
  visor.innerHTML = `<div class="pdf-barra">
      <button class="ibtn" data-z="-" title="Alejar" aria-label="Alejar">${svgI('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M8 11h6"/>')}</button>
      <span class="pdf-zoom">${Math.round(S.pdfZoom * 100)}%</span>
      <button class="ibtn" data-z="+" title="Acercar" aria-label="Acercar">${svgI('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/>')}</button>
      <button class="ibtn" data-z="1" title="Ajustar al ancho" aria-label="Ajustar al ancho">${svgI('<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>')}</button>
      <span style="flex:1"></span>
      <a class="ibtn" href="${S.pdfUrl}" target="_blank" rel="noopener" title="Abrir en pestaña nueva" aria-label="Abrir en pestaña nueva">${svgI('<path d="M14 3h7v7M10 14 21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>')}</a>
      <a class="ibtn" href="${S.pdfUrl}" download="factura.pdf" title="Descargar" aria-label="Descargar">${svgI('<path d="M12 3v12M8 11l4 4 4-4M4 21h16"/>')}</a>
    </div><div class="pdf-paginas" id="pdf-paginas"><div class="vacio"><span><span class="cargando"></span> Abriendo PDF…</span></div></div>`;
  $$('[data-z]', visor).forEach(b => b.onclick = () => {
    S.pdfZoom = b.dataset.z === '1' ? 1 : Math.min(3, Math.max(0.5, S.pdfZoom + (b.dataset.z === '+' ? 0.25 : -0.25)));
    mostrarPdf();
  });
  const cont = $('#pdf-paginas', visor);
  let pdfjs;
  try { pdfjs = await cargarPdfjs(); }
  catch { cont.innerHTML = `<iframe src="${S.pdfUrl}#view=FitH&navpanes=0" title="PDF de la factura"></iframe>`; cont.classList.add('con-iframe'); return; }
  try {
    const doc = await pdfjs.getDocument({ data: S.pdfBytes.slice(), isEvalSupported: false }).promise;
    if (!cont.isConnected) return;
    cont.innerHTML = '';
    const ancho = Math.max(280, cont.clientWidth - 24) * S.pdfZoom;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    for (let n = 1; n <= doc.numPages; n++) {
      const pag = await doc.getPage(n);
      const base = pag.getViewport({ scale: 1 });
      const vp = pag.getViewport({ scale: (ancho / base.width) * dpr });
      const cv = document.createElement('canvas');
      cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
      cv.style.width = Math.floor(vp.width / dpr) + 'px';
      cv.title = 'Doble clic: abrir en pestaña nueva';
      cv.ondblclick = () => window.open(S.pdfUrl, '_blank', 'noopener');
      if (!cont.isConnected) return;
      cont.appendChild(cv);
      await pag.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    }
    if (doc.numPages > 1) cont.insertAdjacentHTML('beforeend', `<div class="pdf-pie">${doc.numPages} páginas</div>`);
  } catch (e) {
    cont.innerHTML = `<iframe src="${S.pdfUrl}#view=FitH&navpanes=0" title="PDF de la factura"></iframe>`; cont.classList.add('con-iframe');
  }
}


function vacioDatos() {
  return { emisor: {}, receptor: {}, comprobante: { moneda: 'PES', tipo_autorizacion: 'CAE' }, importes: { gravado: [] }, percepciones: [], pago: {}, imputacion: {} };
}
function filaGravado(g = {}) {
  return `<div class="grid-items" data-grav>
    <select data-k="alicuota">${[21, 10.5, 27, 5, 2.5].map(a => `<option value="${a}" ${Number(g.alicuota) === a ? 'selected' : ''}>${String(a).replace('.', ',')}%</option>`).join('')}</select>
    <input data-k="neto" class="num" value="${esc(g.neto ?? '')}"><input data-k="iva" class="num" value="${esc(g.iva ?? '')}">
    <button type="button" class="btn btn-chico" data-quitar title="Quitar">×</button></div>`;
}
function filaPercepcion(p = {}) {
  return `<div class="grid-perc" data-perc>
    <select data-k="tipo">${['IVA', 'IIBB', 'GANANCIAS', 'MUNICIPAL', 'OTRO'].map(t => `<option ${p.tipo === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <select data-k="jurisdiccion"><option value="">—</option>${JURIS.map(j => `<option ${p.jurisdiccion === j ? 'selected' : ''}>${j}</option>`).join('')}</select>
    <input data-k="importe" class="num" value="${esc(p.importe ?? '')}">
    <button type="button" class="btn btn-chico" data-quitar title="Quitar">×</button></div>`;
}
const numAR = (v) => { let s = String(v ?? '').trim().replace(/[$\s]/g, ''); if (!s) return 0; if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); else s = s.replace(/,/g, ''); return Number(s) || 0; };

function leerFormulario(base) {
  const f = $('#f-datos');
  const d = JSON.parse(JSON.stringify(base || vacioDatos()));
  for (const el of $$('[name]', f)) {
    const [a, b] = el.name.split('.');
    d[a] = d[a] || {};
    d[a][b] = el.value === '' ? null : el.value;
  }
  d.importes.gravado = $$('[data-grav]', f).map(row => ({ alicuota: Number($('[data-k=alicuota]', row).value), neto: numAR($('[data-k=neto]', row).value), iva: numAR($('[data-k=iva]', row).value) }));
  for (const k of ['sin_discriminar', 'no_gravado', 'exento', 'otros_tributos', 'total']) d.importes[k] = numAR(d.importes[k]);
  d.percepciones = $$('[data-perc]', f).map(row => ({ tipo: $('[data-k=tipo]', row).value, jurisdiccion: $('[data-k=jurisdiccion]', row).value || null, importe: numAR($('[data-k=importe]', row).value) }));
  return d;
}

function actualizarCuadre() {
  const box = $('#cuadre');
  if (!box) return;
  const d = leerFormulario();
  let s = 0;
  for (const g of d.importes.gravado) s += g.neto + g.iva;
  s += d.importes.sin_discriminar + d.importes.no_gravado + d.importes.exento + d.importes.otros_tributos;
  for (const p of d.percepciones) s += p.importe;
  s = Math.round(s * 100) / 100;
  const dif = Math.round((s - d.importes.total) * 100) / 100;
  box.innerHTML = `<div class="cuadre ${Math.abs(dif) <= 1 ? 'ok' : 'mal'}"><span>Suma de componentes ${$$m(s)}</span><span>${Math.abs(dif) <= 1 ? 'Cierra' : 'Diferencia ' + $$m(dif)}</span></div>`;
}


async function adminConfig(el) {
  const r = await api('/api/config');
  const cfg = r.config, def = r.defaults;
  const igual = (k) => JSON.stringify(cfg[k]) === JSON.stringify(def[k]);
  const guardar = async (k, valor, { silencio = false } = {}) => {
    const x = await api('/api/config', { method: 'PUT', body: { clave: k, valor } });
    Object.assign(cfg, x.config);
    if (!silencio) toast(valor === null ? 'Volvió al valor original' : 'Guardado');
    return x;
  };
  const control = (it) => {
    const v = cfg[it.k];
    if (it.tipo === 'switch') return `<label class="switch"><input type="checkbox" data-sw="${it.k}" ${v ? 'checked' : ''} aria-label="${esc(it.t)}"><span></span></label><span class="sw-txt" data-swtxt="${it.k}">${esc(v ? (it.si || 'Activado') : (it.no || 'Apagado'))}</span>`;
    if (it.tipo === 'numero') return `${it.pre ? `<span class="muted">${it.pre}</span>` : ''}<input type="number" data-num="${it.k}" value="${esc(v)}" min="0" step="${it.step || 1}" inputmode="decimal">${it.suf ? `<span class="muted">${it.suf}</span>` : ''}`;
    if (it.tipo === 'opciones') return `<div class="seg" data-op="${it.k}">${it.ops.map(([val, txt]) => `<button type="button" data-v="${val}" class="${v === val ? 'on' : ''}">${txt}</button>`).join('')}</div>`;
    if (it.tipo === 'dia') return `<div class="seg" data-op="${it.k}" data-numerico="1">${DIAS_SEMANA.map(([val, txt]) => `<button type="button" data-v="${val}" class="${String(v) === val ? 'on' : ''}">${txt}</button>`).join('')}</div>`;
    if (it.tipo === 'tel') return `<span class="muted">${ICO.phone}</span><input data-tel="${it.k}" value="${esc(v || '')}" placeholder="5492235123456" inputmode="tel" style="width:190px"><button class="btn btn-chico" data-tel-ok="${it.k}">Guardar</button>`;
    return '';
  };
  const fila = (it) => `<div class="cfg-row" data-fila="${it.k}"><div><div class="t">${esc(it.t)} ${igual(it.k) || it.tipo === 'switch' ? '' : `<button class="btn-link small" data-reset="${it.k}">volver al original</button>`}</div><div class="d">${esc(it.d)}</div></div>
    <div class="cfg-ctrl">${control(it)}</div></div>`;
  el.innerHTML = `${CFG_UI.map(sec => `<section class="cfg-sec"><h3 class="cfg-h">${ICO[sec.ico]}${esc(sec.t)}</h3><div class="panel">${sec.items.map(fila).join('')}</div></section>`).join('')}
    <p class="small muted" style="margin-top:14px">Los cambios se guardan automáticamente y quedan en Auditoría. Los mapeos técnicos de Shares no se tocan desde acá: se cambian con una versión nueva de la app.</p>`;
  const recargar = () => adminConfig(el);

  $$('[data-sw]', el).forEach(c => c.onchange = async () => {
    const it = CFG_UI.flatMap(x => x.items).find(x => x.k === c.dataset.sw);
    const msg = c.checked ? it.confirmarSi : it.confirmarNo;
    if (msg && !await confirmar(msg)) { c.checked = !c.checked; return; }
    try { await guardar(it.k, c.checked); $(`[data-swtxt="${it.k}"]`, el).textContent = c.checked ? (it.si || 'Activado') : (it.no || 'Apagado'); }
    catch (e) { c.checked = !c.checked; toast(e.message, true); }
  });
  $$('[data-num]', el).forEach(i => i.onchange = async () => {
    try { await guardar(i.dataset.num, Number(String(i.value).replace(',', '.'))); }
    catch (e) { i.value = cfg[i.dataset.num]; toast(e.message, true); }
  });
  $$('[data-op]', el).forEach(g => $$('button', g).forEach(b => b.onclick = async () => {
    const val = g.dataset.numerico ? Number(b.dataset.v) : b.dataset.v;
    try { await guardar(g.dataset.op, val); $$('button', g).forEach(x => x.classList.toggle('on', x === b)); }
    catch (e) { toast(e.message, true); }
  }));
  $$('[data-tel-ok]', el).forEach(b => b.onclick = () => conBoton(b, async () => { const i = $(`[data-tel="${b.dataset.telOk}"]`, el); const x = await guardar(b.dataset.telOk, i.value); i.value = x.config[b.dataset.telOk] || ''; }));
  $$('[data-reset]', el).forEach(b => b.onclick = async () => await confirmar('¿Volver al valor original?') && conBoton(b, async () => { await guardar(b.dataset.reset, null); recargar(); }));
}


async function adminAuditoria(el) {
  const r = await api('/api/auditoria');
  el.innerHTML = `<div class="tabla-wrap tabla-scroll" style="max-height:65vh"><table><thead><tr><th>Cuándo</th><th>Quién</th><th>Entidad</th><th>Acción</th><th>Campo</th><th>Antes → Después</th></tr></thead><tbody>
    ${r.auditoria.map(a => `<tr><td class="small mono">${fmtFH(a.ts)}</td><td class="small">${esc(persona(a.usuario))}</td><td class="small">${a.entidad === 'factura' ? `<a href="#/factura/${esc(a.entidad_id)}">factura #${esc(a.entidad_id)}</a>` : esc([a.entidad, a.entidad_id].filter(x => x != null && x !== '').join(' ') || '—')}</td><td class="small">${esc(a.accion)}</td><td class="small mono">${esc(a.campo || '')}</td><td class="small mono">${esc(String(a.valor_anterior ?? '').slice(0, 80))} → ${esc(String(a.valor_nuevo ?? '').slice(0, 80))}</td></tr>`).join('')}
  </tbody></table></div>`;
}

// ---------------------------------------------------------------------------
//  Mi cuenta
// ---------------------------------------------------------------------------

async function vistaMiCuenta(el) {
  const inst = typeof bloqueInstalar === 'function' ? bloqueInstalar() : '';
  el.innerHTML = `<div class="encabezado"><div><h1>Mi cuenta</h1><p>${esc(persona(S.user.email))} · ${esc(S.user.email)} · rol ${esc(S.user.rol)}</p></div></div>
    ${inst}
    <div class="panel panel-pad" style="max-width:560px"><h2 style="margin-bottom:12px">Usuario y contraseña</h2>
      <p class="muted">Usás el mismo usuario en todas las herramientas de Lucciano's. La contraseña y los permisos se manejan desde el portal.</p>
      <a class="btn btn-negro" href="${PORTAL}" style="text-decoration:none">Ir al portal</a></div>`;
  if (typeof montarInstalar === 'function') montarInstalar(el);
}


async function copiar(txt) { try { await navigator.clipboard.writeText(txt); toast('Copiado: ' + txt); } catch { toast('No se pudo copiar', true); } }

// ---------------------------------------------------------------------------
//  Motivos de revisión en criollo
// ---------------------------------------------------------------------------
const MOTIVOS = {
  LECTURA: ['No se pudo leer', 'La IA no pudo leerlo: cargá los datos a mano o tocá "Volver a leer".'],
  NO_ES_COMPROBANTE: ['No parece un comprobante', 'Puede ser un remito, presupuesto o el cupón de la tarjeta. Si no corresponde, rechazalo.'],
  SIN_CUIT: ['Falta el CUIT', 'Cargá el CUIT del comercio.'],
  CUIT_INVALIDO: ['CUIT inválido', 'El dígito verificador no cierra: revisalo contra el comprobante.'],
  CUIT_PROPIO: ['Quedó el CUIT de Franchris', 'Franchris es el cliente: cargá el del comercio.'],
  SIN_RAZON: ['Falta el comercio', 'Cargá la razón social del comercio.'],
  SIN_TIPO: ['Falta el tipo', 'Elegí el tipo de comprobante.'],
  TIPO: ['Tipo desconocido', 'Revisá el tipo de comprobante.'],
  SIN_FECHA: ['Falta la fecha', 'Cargá la fecha del comprobante.'],
  FECHA: ['Fecha rara', 'La fecha es futura: revisala.'],
  FECHA_DUDOSA: ['Fecha dudosa', 'Podría tener el día y el mes dados vuelta: verificala contra el comprobante.'],
  FECHA_CORREGIDA: ['Fecha corregida', 'La lectura había dado vuelta el día y el mes.'],
  FECHA_VIEJA: ['Comprobante viejo', 'Revisá el período.'],
  SIN_NUMERO: ['Falta el número', 'Cargá el punto de venta y el número.'],
  SIN_TOTAL: ['Falta el total', 'Cargá el total.'],
  CUADRE: ['No cierra', 'Neto + IVA + percepciones no da el total.'],
  PERC_SIN_CUENTA: ['Percepción sin cuenta', 'No se encontró la cuenta de esa percepción: sincronizá el plan o consultá con contabilidad.'],
  PERC_NO_GRAVADO: ['Percepción como no gravado', 'Va a la cuenta de percepción de la provincia como no gravado.'],
  IVA_ALICUOTA: ['IVA raro', 'El IVA no coincide con neto × alícuota.'],
  RECEPTOR: ['A nombre de otro', 'La factura A no está a nombre de Franchris.'],
  SIN_CREDITO_FISCAL: ['Sin crédito fiscal', 'B, C o tique a consumidor final.'],
  MONEDA: ['Moneda extranjera', 'Cargá la cotización.'],
  CUENTA: ['Falta la cuenta', 'Elegí el concepto de gasto.'],
  CUENTA_IA: ['Cuenta sugerida por IA', 'Confirmala o elegí otra.'],
  DUPLICADO: ['Duplicado', 'Ya está cargado: rechazá este.'],
  VIATICO: ['Viático para revisar', 'Revisá los datos y la cuenta, y marcalo como revisado.'],
  ARCA_RECHAZADO: ['ARCA no lo reconoce', 'El CAE no corresponde: revisalo.'],
  ARCA_ERROR: ['ARCA no respondió', 'No se pudo constatar el CAE.'],
  ARCA_OBSERVADO: ['ARCA con observaciones', ''],
  IA_OBS: ['Observación de la IA', ''],
  QR_INCONSISTENTE: ['QR distinto de lo leído', 'Se usaron los datos del QR de ARCA: verificalos contra el comprobante.'],
  ILEGIBLE: ['Se lee mal', 'Verificá CUIT, número y total contra la imagen o volvé a escanearlo.'],
  VIATICO_TOTAL: ['Total distinto al rendido', 'Lo que rindió el supervisor no coincide con el comprobante.'],
  VIATICO_CORREGIDO: ['Viático corregido', 'El supervisor lo modificó después de enviarlo: compará con la imagen.'],
  VIATICO_DATOS: ['Datos del supervisor', 'Se tomaron los datos que confirmó el supervisor en Viáticos.'],
  IA_MODELO: ['Lectura automática', ''],
};
const motivoT = (c) => (MOTIVOS[c] || [c])[0];
function chipsExc(s, max = 2) {
  if (!s) return '';
  const l = String(s).split(',').map(x => x.split(':'));
  const tono = (sev) => sev === 'critica' ? 'b-critica' : 'b-acc';
  return `<div class="chips">${l.slice(0, max).map(([c, sev]) => `<span class="badge ${tono(sev)}">${esc(motivoT(c))}</span>`).join('')}${l.length > max ? `<span class="tag">+${l.length - max}</span>` : ''}</div>`;
}
const MEDIOS = { efectivo: 'Efectivo', tc: 'Tarjeta corporativa' };
const quienCargo = (x) => x === 'viaticos' ? 'app Viáticos' : persona(x);
const badgeMedio = (m, origen) => (origen === 'viatico' ? `<span class="badge b-viatico">Viático</span>` : '') + `<span class="badge ${m === 'tc' ? 'b-recibida' : 'b-warn'}">${m === 'tc' ? 'Tarjeta' : 'Efectivo'}</span>`;

// ---------------------------------------------------------------------------
//  Versión celular para el rol "escaneo": un botón grande y la lista de lo suyo
// ---------------------------------------------------------------------------
const ESTADO_SIMPLE = { leyendo: 'Leyendo con IA…', pendiente_lectura: 'En cola de lectura', error_lectura: 'No se pudo leer', excepcion: 'Recibido', lista: 'Recibido', cargada: 'Cargado', error_shares: 'Recibido', rechazada: 'Rechazado' };
const badgeSimple = (e) => `<span class="badge b-${e === 'rechazada' || e === 'error_lectura' ? 'rechazada' : e === 'cargada' ? 'cargada' : 'lista'}">${esc(ESTADO_SIMPLE[e] || e)}</span>`;

async function vistaEscaneo() {
  // Estilo pistacho del sistema unificado: dos botones grandes, fáciles de tocar en el celular
  if (!document.getElementById('estilo-escaneo')) document.head.insertAdjacentHTML('beforeend', `<style id="estilo-escaneo">
    .esc-botones { gap: 12px !important; }
    .esc-boton { min-height: 168px !important; border: 0 !important; border-radius: 26px !important; background: #A8C686 !important; color: #1d2f0d !important; font: 800 18px/1.2 Manrope, sans-serif !important; box-shadow: 0 10px 28px rgba(79,122,40,.22) !important; transition: transform .15s cubic-bezier(.2,0,0,1) !important; }
    .esc-boton:active { transform: scale(.97); }
    .esc-boton svg { width: 42px !important; height: 42px !important; }
    .esc-boton-2 { background: #1d2f0d !important; color: #A8C686 !important; box-shadow: 0 10px 28px rgba(29,47,13,.25) !important; }
  </style>`);
  const nombre = String(S.user?.nombre || '').split(' ')[0];
  $('#app').innerHTML = `<div class="esc">
    <header class="esc-top"><img class="marca-m" src="logo-negro.png" alt="Lucciano's"><div style="flex:1"></div>
      <button class="ibtn" id="b-tema" aria-label="Cambiar tema">${temaActual() === 'dark' ? ICO.sun : ICO.moon}</button>
      <a class="ibtn" href="${PORTAL}" title="Volver al portal" aria-label="Volver al portal">${svgI('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>')}</a></header>
    <main class="esc-main">
      <h1>Hola, ${esc(nombre)}</h1>
      <p class="muted">Sacale una foto al ticket o factura y listo: tesorería se encarga del resto. Si sabés de qué local es, elegilo (es opcional).</p>
      <div class="esc-local"><label for="esc-sel-local">${ICO.local}<span>Local</span></label><select id="esc-sel-local" class="sel-local"><option value="">Cargando locales…</option></select></div>
      <div class="esc-botones" id="esc-botones">
        <label class="esc-boton">${ICO.tarjeta}<span>Ticket pagado<br>con tarjeta</span><input type="file" accept="image/*" class="esc-file" data-medio="tc"></label>
        <label class="esc-boton esc-boton-2">${ICO.coin}<span>Ticket pagado<br>en efectivo</span><input type="file" accept="image/*" class="esc-file" data-medio="efectivo"></label>
      </div>
      <div id="esc-subidas"></div>
      ${esStandalone() ? '' : '<div class="esc-instalar" data-instalar></div>'}
      <h2 class="esc-h">Lo que cargaste</h2>
      <div id="esc-lista"><div class="vacio"><span class="cargando"></span></div></div>
      <p class="esc-ver">versión 1.11.2</p>
    </main></div>`;
  $('#b-tema').onclick = alternarTema;
  // 1.10.1: el local es opcional (antes, sin local los botones no abrían la cámara)
  const selLocal = $('#esc-sel-local');
  const habilitar = () => { guardarUltimoLocal(Number(selLocal.value) || 0); };
  // la lista se pide fresca cada vez que se abre el escaneo: un local nuevo aparece en el acto
  if (S.locales) selLocal.innerHTML = opcionesLocal(ultimoLocal(), 'Sin local');
  locales(true).then(() => { const v = selLocal.value; selLocal.innerHTML = opcionesLocal(v || ultimoLocal(), 'Sin local'); habilitar(); })
    .catch(e => { selLocal.innerHTML = '<option value="">No se pudo cargar la lista</option>'; toast(e.message, true); habilitar(); });
  selLocal.onchange = habilitar;
  habilitar();
  // El input va DENTRO del botón y lo toca la persona: es lo único 100% confiable en iPhone
  $$('.esc-file').forEach(inp => inp.addEventListener('change', () => {
    const f = inp.files && inp.files[0];
    const medio = inp.dataset.medio;
    const localId = Number(selLocal.value) || null;
    if (f) procesarFotoEscaneo(f, medio, localId);
    setTimeout(() => { inp.value = ''; }, 0);
  }));
  montarInstalar($('#app'));
  pintarSubidas($('#esc-subidas'));
  await pintarMisComprobantes();
}

async function pintarMisComprobantes() {
  const cont = $('#esc-lista'); if (!cont) return;
  clearTimeout(pintarMisComprobantes._t);
  try {
    const { comprobantes } = await api('/api/mis-comprobantes');
    // Mientras haya alguno leyéndose, la lista se actualiza sola
    if (comprobantes.some(c => c.estado === 'leyendo')) pintarMisComprobantes._t = setTimeout(pintarMisComprobantes, 5000);
    cont.innerHTML = comprobantes.length
      ? `<ul class="esc-lista">${comprobantes.map(c => `<li><div><b>${esc(c.razon_social_emisor || 'Comprobante #' + c.id)}</b>
          <small>${fmtFH(c.creado_at)} · ${c.medio_pago === 'tc' ? 'Tarjeta' : 'Efectivo'}${c.local ? ' · ' + esc(c.local) : ''}${c.estado === 'rechazada' && c.rechazo_motivo ? ' · ' + esc(c.rechazo_motivo) : ''}</small></div>
          <div class="r">${c.total != null ? `<b>${$$m(c.total)}</b>` : ''}${badgeSimple(c.estado)}</div></li>`).join('')}</ul>`
      : '<p class="muted">Todavía no escaneaste nada.</p>';
  } catch (e) { cont.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
}

// ---------------------------------------------------------------------------
//  Cola de subidas: las fotos escaneadas se suben de a una en segundo plano.
//  Quien escanea no espera: saca la foto, toca Procesar y ya puede ir al siguiente ticket.
//  El servidor guarda el archivo y lo lee con Gemini por su cuenta.
// ---------------------------------------------------------------------------
const SUBIDAS = { cola: [], activa: false, n: 0 };
function encolarSubida(blob, medio, localId) {
  if (blob.size > 15e6) { toast('La foto es muy pesada (más de 15 MB).', true); return; }
  SUBIDAS.cola.push({ k: ++SUBIDAS.n, blob, medio, localId, estado: 'subiendo', at: Date.now() });
  avisarSubidas();
  procesarSubidas();
}
async function procesarSubidas() {
  if (SUBIDAS.activa) return;
  SUBIDAS.activa = true;
  try {
    for (;;) {
      const it = SUBIDAS.cola.find(x => x.estado === 'subiendo');
      if (!it) break;
      try {
        const a = await prepararArchivo(it.blob, it.blob.type || 'image/jpeg');
        const r = await api('/api/comprobantes', { method: 'POST', body: { medio_pago: it.medio, local_id: it.localId, archivo_b64: a.b64, mime: a.mime, nombre: 'ticket.jpg', qr_texto: a.qr_texto } });
        it.estado = 'ok'; it.cid = r.comprobante.id; it.blob = null;
        if (S.user?.rol !== 'escaneo') toast(`Ticket #${it.cid} recibido: se está leyendo automáticamente`);
      } catch (e) { it.estado = 'error'; it.error = e.message; }
      avisarSubidas();
    }
  } finally { SUBIDAS.activa = false; }
  // Las que ya subieron se sacan de la lista local (aparecen en la lista del servidor)
  setTimeout(() => { SUBIDAS.cola = SUBIDAS.cola.filter(x => x.estado !== 'ok'); avisarSubidas(); }, 4000);
}
function reintentarSubida(k) { const it = SUBIDAS.cola.find(x => x.k === k); if (it && it.blob) { it.estado = 'subiendo'; avisarSubidas(); procesarSubidas(); } }
function descartarSubida(k) { SUBIDAS.cola = SUBIDAS.cola.filter(x => x.k !== k); avisarSubidas(); }
function avisarSubidas() {
  const c = $('#esc-subidas'); if (c) pintarSubidas(c);
  if (SUBIDAS.cola.some(x => x.estado === 'ok') && $('#esc-lista')) pintarMisComprobantes();
}
window.addEventListener('beforeunload', (e) => { if (SUBIDAS.cola.some(x => x.estado === 'subiendo')) { e.preventDefault(); e.returnValue = ''; } });
function pintarSubidas(c) {
  const sub = SUBIDAS.cola.filter(x => x.estado === 'subiendo').length;
  const err = SUBIDAS.cola.filter(x => x.estado === 'error');
  c.innerHTML = (sub ? `<div class="esc-sub"><span class="cargando"></span><span>Subiendo ${sub} ticket${sub > 1 ? 's' : ''}… podés seguir sacando fotos. No cierres la app hasta que termine.</span></div>` : '')
    + err.map(x => `<div class="esc-sub mal">${ICO.alert}<span>No se pudo subir un ticket (${esc(x.error || 'sin conexión')}).</span><button class="btn btn-chico btn-acento" data-reint="${x.k}">Reintentar</button><button class="btn btn-chico" data-desc="${x.k}">Descartar</button></div>`).join('');
  $$('[data-reint]', c).forEach(b => b.onclick = () => reintentarSubida(Number(b.dataset.reint)));
  $$('[data-desc]', c).forEach(b => b.onclick = () => descartarSubida(Number(b.dataset.desc)));
}

function procesarFotoEscaneo(f, medio, localId) {
  const img = new Image();
  img.onload = () => {
    try { montarEscaner(img, (blob) => { encolarSubida(blob, medio, localId); toast(`Listo (${nombreLocal(localId) || "sin local"}): se sube automáticamente. Podés sacar la siguiente.`); }, () => toast('Tocá de nuevo el botón para sacar otra foto.')); }
    catch (e) { $('#scanner')?.remove(); encolarSubida(f, medio, localId); }
  };
  img.onerror = () => encolarSubida(f, medio, localId);   // si no la puede mostrar, la manda igual
  img.src = URL.createObjectURL(f);
}

// 153 → "2 h 33 min" · 45 → "45 min"
function fmtDuracion(min) {
  min = Math.round(Number(min) || 0);
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} h${m ? ' ' + m + ' min' : ''}` : `${m} min`;
}

const nroCbteC = (c) => c.numero ? `${String(c.pto_vta ?? 0).padStart(5, '0')}-${String(c.numero).padStart(8, '0')}` : '—';

// ---------------------------------------------------------------------------
//  Login
// ---------------------------------------------------------------------------
// Color de la barra del navegador en el celu (pistacho en el login, el normal adentro)
function colorBarra(c) {
  $$('meta[name="theme-color"]').forEach(m => { if (!m.dataset.orig) m.dataset.orig = m.content; m.content = c || m.dataset.orig; });
}

async function vistaLogin() {
  let setup = false;
  try { setup = (await api('/api/estado')).setup_requerido; } catch (e) {
    $('#app').innerHTML = `<div class="login"><div class="login-arte"><img src="logo-negro.png" alt="Lucciano's"><div></div></div>
      <div class="login-form"><div class="caja"><h1>Sin conexión</h1><p>No pude conectar con el servidor (${esc(API)}).<br>${esc(e.message)}</p><button class="btn btn-acento btn-grande" onclick="location.reload()">${ICO.refresh}Reintentar</button></div></div></div>`;
    return;
  }
  $('#app').innerHTML = `<div class="login">
    <div class="login-arte"><img src="logo-negro.png" alt="Lucciano's"><p class="login-sub">Gastos con tarjeta y efectivo</p>
      <div class="login-txt"><h2>Los gastos con tarjeta y efectivo, sin tipear.</h2><p>Sacale una foto al ticket o subí la factura: se lee automáticamente, se controla y queda lista para Shares. El resumen de la tarjeta se concilia automáticamente.</p></div>
      <div class="pasos"><span>${ICO.camara}Foto o PDF</span><span>${ICO.sparkle}Se lee automáticamente</span><span>${ICO.tarjeta}Se concilia</span><span>${ICO.send}Va a Shares</span></div></div>
    <div class="login-form"><form id="f-login">
      <h1>${setup ? 'Primer ingreso' : 'Ingresar'}</h1>
      <p>${setup ? 'Creá el usuario administrador.' : "Entrá desde el portal de Herramientas, con tu usuario de Lucciano's."}</p>
      ${setup ? '' : `<a class="btn btn-acento btn-grande" href="${PORTAL}/#ir=${ACCESO_APP}" style="text-decoration:none;justify-content:center">Ir al portal ${ICO.arrow}</a>`}
      ${setup ? '' : (LOGIN_VIEJO ? '<details class="login-viejo" style="margin-top:22px"><summary style="cursor:pointer;color:var(--muted,#777);font-size:13.5px">Ingresar con la clave anterior de Efectivo</summary><div style="margin-top:14px">' : '<div hidden>')}
      ${setup ? '<div class="campo"><label for="lg-n">Nombre</label><input id="lg-n" name="nombre" required autocomplete="name"></div>' : ''}
      <div class="campo"><label for="lg-u">Mail</label><input id="lg-u" name="email" type="email" required autocomplete="username"></div>
      <div class="campo"><label for="lg-p">Contraseña</label><input id="lg-p" name="password" type="password" required autocomplete="${setup ? 'new-password' : 'current-password'}" minlength="${setup ? 10 : 1}"></div>
      <div class="campo hidden" id="c-totp"><label for="lg-t">Código de verificación</label><input id="lg-t" name="totp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456" class="mono"></div>
      <button class="btn btn-acento btn-grande" type="submit">${setup ? 'Crear y entrar' : 'Entrar'} ${ICO.arrow}</button>
      ${setup ? '' : (LOGIN_VIEJO ? '</div></details>' : '</div>')}
    </form></div></div>`;
  colorBarra('#A8C686');
  $('#f-login').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    await conBoton($('button[type=submit]', e.target), async () => {
      const r = await api(setup ? '/api/setup' : '/api/login', { method: 'POST', body: fd });
      if (r.requiere_totp) { $('#c-totp').classList.remove('hidden'); $('#c-totp input').focus(); toast('Ingresá el código de tu app autenticadora.'); return; }
      guardarToken(r.token); S.user = r.usuario; colorBarra(null);
      if (!location.hash) location.hash = '#/inicio';
      iniciar();
    });
  };
}

// ---------------------------------------------------------------------------
//  Shell y router
// ---------------------------------------------------------------------------
const RUTAS = [
  { re: /^#\/inicio$/, v: vistaInicio, nav: 'inicio', miga: '<b>Inicio</b>' },
  { re: /^#\/revisar$/, v: (el) => vistaLista(el, 'revisar'), nav: 'revisar', miga: 'Trabajo / <b>Para revisar</b>' },
  { re: /^#\/comprobantes$/, v: (el) => vistaLista(el, 'todos'), nav: 'comprobantes', miga: 'Trabajo / <b>Todos los comprobantes</b>' },
  { re: /^#\/comprobante\/(\d+)$/, v: vistaComprobante, nav: 'revisar', miga: 'Trabajo / <b>Comprobante</b>' },
  { re: /^#\/shares$/, v: vistaShares, nav: 'shares', miga: 'Trabajo / <b>Enviar a Shares</b>' },
  { re: /^#\/resumenes$/, v: vistaResumenes, nav: 'resumenes', miga: 'Tarjeta / <b>Resúmenes</b>' },
  { re: /^#\/resumen\/(\d+)$/, v: vistaResumen, nav: 'resumenes', miga: 'Tarjeta / <b>Conciliación</b>' },
  { re: /^#\/admin$/, v: vistaAdmin, nav: 'admin', miga: 'Datos / <b>Configuración</b>' },
  { re: /^#\/guia$/, v: vistaGuia, nav: 'guia', miga: '<b>Guía de uso</b>' },
  { re: /^#\/cuenta$/, v: vistaMiCuenta, nav: '', miga: '<b>Mi cuenta</b>' },
];

function shell(ruta) {
  const a = ruta.nav;
  const it = (k, ic, t, cnt = '') => `<a href="#/${k}" class="${k === a ? 'activo' : ''}" ${k === a ? 'aria-current="page"' : ''}>${ICO[ic]}<span>${t}</span>${cnt}</a>`;
  const rol = { admin: 'Administrador', aprobador: 'Aprobador', carga: 'Carga' }[S.user.rol] || S.user.rol;
  return `<div class="app">
    <aside class="side">
      <a class="brand" href="#/inicio"><img src="logo-negro.png" alt="Lucciano's"><span>Gastos tarjeta y efectivo</span></a>
      <div class="cargar-side"><button class="btn btn-acento" data-cargar="foto">${ICO.camara}Escanear ticket</button><button class="btn" data-cargar="pdf">${ICO.upload}Subir factura</button></div>
      <nav class="nav" aria-label="Secciones">
        ${it('inicio', 'home', 'Inicio')}
        <div class="grp-t">Trabajo</div>
        ${it('revisar', 'inbox', 'Para revisar', '<span class="cnt hot" data-cnt="revisar"></span>')}
        ${puede('aprobador') ? it('shares', 'send', 'Enviar a Shares', '<span class="cnt" data-cnt="lista"></span>') : ''}
        ${it('comprobantes', 'doc', 'Todos los comprobantes')}
        <div class="grp-t">Tarjeta corporativa</div>
        ${it('resumenes', 'tarjeta', 'Resúmenes y conciliación', '<span class="cnt" data-cnt="conciliar"></span>')}
        <div class="grp-t">Datos</div>
        ${puede('admin') ? it('admin', 'gear', 'Configuración') : ''}
        ${it('guia', 'book', 'Guía de uso')}
      </nav>
      <div class="me"><a class="av" href="#/cuenta" title="Mi cuenta">${esc(iniciales(S.user.nombre))}</a>
        <a class="who" href="#/cuenta"><b>${esc(S.user.nombre)}</b><small>${esc(rol)}</small></a>
        <div class="ibtns"><button class="ibtn" id="b-tema" title="Claro / oscuro" aria-label="Cambiar tema">${temaActual() === 'dark' ? ICO.sun : ICO.moon}</button><a class="ibtn" href="${PORTAL}" title="Volver al portal" aria-label="Volver al portal">${svgI('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>')}</a></div></div>
    </aside>
    <div style="min-width:0">
      <header class="top"><img class="marca-m" src="logo-negro.png" alt="Lucciano's"><div class="crumbs">${ruta.miga}</div>
        <label class="buscar">${ICO.search}<input id="buscar-global" placeholder="Buscar…" aria-label="Buscar comercio, CUIT o #número (Ctrl K)" title="Buscar comercio, CUIT o #número (Ctrl K)"></label>
        <button class="ibtn" id="b-actualizar" title="Actualizar" aria-label="Actualizar">${ICO.refresh}</button></header>
      <main id="vista" class="entra"><div class="vacio"><span class="cargando"></span></div></main>
    </div></div>
    <nav class="mnav" aria-label="Secciones">
      <a href="#/inicio" class="${a === 'inicio' ? 'activo' : ''}">${ICO.home}Inicio</a>
      <a href="#/revisar" class="${a === 'revisar' ? 'activo' : ''}">${ICO.inbox}Revisar<span class="cnt hot" data-cnt="revisar"></span></a>
      <button class="mnav-cam" data-cargar="foto" aria-label="Escanear ticket">${ICO.camara}</button>
      <a href="#/comprobantes" class="${a === 'comprobantes' ? 'activo' : ''}">${ICO.doc}Todos</a>
      <a href="#/resumenes" class="${a === 'resumenes' ? 'activo' : ''}">${ICO.tarjeta}Tarjeta</a>
    </nav>`;
}

async function contadores(t = null) {
  try {
    if (!t) {
      if (S.cnt && Date.now() - S.cnt.at < 60000) return pintarContadores(S.cnt);
      t = await api('/api/tablero');
    }
    const pe = (k) => t.por_estado?.[k]?.n || 0;
    S.cnt = { at: Date.now(), revisar: pe('excepcion'), lista: pe('lista') + pe('error_shares'), conciliar: (t.resumenes_abiertos || []).reduce((a, r) => a + (r.pendientes || 0), 0) };
    pintarContadores(S.cnt);
  } catch { /* no es crítico */ }
}
function pintarContadores(c) { $$('[data-cnt]').forEach(x => { const n = c[x.dataset.cnt]; x.textContent = n ? n : ''; }); }

async function router() {
  if (!S.token) return vistaLogin();
  if (S.user?.rol === 'escaneo') return vistaEscaneo();
  if (S.pdfUrl) { URL.revokeObjectURL(S.pdfUrl); S.pdfUrl = null; S.pdfBytes = null; }
  const h = location.hash || '#/inicio';
  const r = RUTAS.find(x => x.re.test(h)) || RUTAS[0];
  const m = h.match(r.re) || [];
  $('#app').innerHTML = shell(r);
  $('#b-tema').onclick = alternarTema;
  $('#b-actualizar').onclick = actualizar;
  $$('[data-cargar]').forEach(b => b.onclick = () => iniciarCarga(b.dataset.cargar));
  const bg = $('#buscar-global');
  bg.onkeydown = (e) => {
    if (e.key !== 'Enter' || !bg.value.trim()) return;
    const q = bg.value.trim();
    if (/^#?\d{1,6}$/.test(q)) { location.hash = '#/comprobante/' + q.replace('#', ''); return; }
    sessionStorage.setItem('cmp_q', q);
    if (location.hash === '#/comprobantes') router(); else location.hash = '#/comprobantes';
  };
  window.scrollTo(0, 0);
  if (r.nav !== 'inicio') contadores();
  try { await r.v($('#vista'), ...m.slice(1)); }
  catch (e) { if (S.token && $('#vista')) { $('#vista').innerHTML = `<div class="panel panel-pad"><h2>No se pudo cargar</h2><p class="muted">${esc(e.message)}</p><button class="btn btn-acento" id="b-reint">${ICO.refresh}Reintentar</button></div>`; $('#b-reint').onclick = router; } }
}

async function iniciar() {
  if (await canjearAcceso() === 'redirigiendo') return;
  if (!S.token) return vistaLogin();
  try { const r = await api('/api/yo'); S.user = r.usuario; S.arca = r.arca_modo; } catch { return vistaLogin(); }
  cuentas().catch(() => null);
  const sinNombres = !Object.keys(PERSONAS).length;
  cargarPersonas(() => { if (sinNombres) router(); });
  await router();
}
window.addEventListener('hashchange', router);
document.addEventListener('DOMContentLoaded', iniciar);
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { const b = $('#buscar-global'); if (b) { e.preventDefault(); b.focus(); b.select(); } }
});

// ---------------------------------------------------------------------------
//  Carga: medio de pago → foto (escáner) o PDF → se lee sola
// ---------------------------------------------------------------------------
// ---- Locales (1.7.0): la lista es la de Viáticos. Se elige al escanear, así nadie tiene que acordarse
// de qué local era el ticket mientras la IA lo lee. El último elegido queda marcado en esta sesión. ----
async function locales(forzar = false) {
  if (!S.locales || forzar) S.locales = (await api('/api/locales' + (forzar ? '?fresco=1' : ''))).locales || [];
  return S.locales;
}
const LOCAL_KEY = 'ef_local';
function ultimoLocal() { try { return Number(sessionStorage.getItem(LOCAL_KEY)) || null; } catch { return null; } }
function guardarUltimoLocal(id) { try { sessionStorage.setItem(LOCAL_KEY, String(id)); } catch { /* sin storage */ } }
const nombreLocal = (id) => (S.locales || []).find(l => l.id === Number(id))?.nombre || '';
function opcionesLocal(sel, vacio = 'Elegí el local…') {
  return `<option value="">${esc(vacio)}</option>` + (S.locales || []).map(l => `<option value="${l.id}" ${Number(sel) === l.id ? 'selected' : ''}>${esc(l.nombre)}</option>`).join('');
}
const tagLocal = (nombre) => nombre ? `<span class="tag tag-local">${ICO.local}${esc(nombre)}</span>` : '';

// Antes de cargar: el local (opcional desde 1.10.1) y, si no vino, cómo se pagó. Devuelve { medio, local_id } o null.
async function elegirMedio(titulo = '¿Cómo se pagó?', { medio: medioFijo = null } = {}) {
  try { await locales(); } catch (e) { toast(e.message, true); return null; }
  return new Promise((resolve) => {
    let listo = false;
    const escaneo = S.user?.rol === 'escaneo';
    modal(`<h2>${esc(medioFijo ? '¿De qué local es?' : titulo)}</h2>
      <div class="campo" style="margin:10px 0 4px"><label for="sel-local">Local</label><select id="sel-local" class="sel-local">${opcionesLocal(ultimoLocal(), 'Sin local')}</select></div>
      <p class="small muted" id="local-aviso" style="min-height:1.2em;margin:4px 0 6px"></p>
      ${medioFijo ? `<div class="acciones" style="justify-content:flex-end"><button class="btn btn-acento" data-m="${esc(medioFijo)}">Continuar</button></div>`
      : `${escaneo ? '' : '<p class="muted">Define a qué proveedor va en Shares: efectivo → "No especificado" · tarjeta → "No especificado TC".</p>'}
      <div class="medios"><button class="medio" data-m="tc">${ICO.tarjeta}<b>Tarjeta corporativa</b>${escaneo ? '' : '<small>No especificado TC (2186)</small>'}</button>
      <button class="medio" data-m="efectivo">${ICO.coin}<b>Efectivo</b>${escaneo ? '' : '<small>No especificado (0)</small>'}</button></div>`}`, {
      alMontar: (el, cerrar) => {
        const sel = $('#sel-local', el);
        $$('[data-m]', el).forEach(b => b.onclick = () => {
          const localId = Number(sel.value) || null;
          guardarUltimoLocal(localId || 0);
          listo = true; cerrar(); resolve({ medio: b.dataset.m, local_id: localId });
        });
        const obs = new MutationObserver(() => { if ($('#modal').hidden) { obs.disconnect(); if (!listo) resolve(null); } });
        obs.observe($('#modal'), { attributes: true });
      },
    });
  });
}

async function iniciarCarga(tipo, opciones = {}) {
  const el = await elegirMedio('¿Cómo se pagó?', { medio: opciones.medio || null });
  if (!el) return;
  const { medio, local_id } = el;
  opciones = { ...opciones, local_id };
  if (tipo === 'foto') {
    if (!opciones.movimiento_id && !opciones.alTerminar) return abrirEscaner((blob) => { encolarSubida(blob, medio, local_id); toast(`Subiendo en segundo plano (${nombreLocal(local_id) || "sin local"}): podés escanear el siguiente.`); });
    return abrirEscaner((blob) => subirComprobantes([{ blob, nombre: 'ticket.jpg', mime: 'image/jpeg' }], medio, opciones));
  }
  pedirArchivos({ accept: 'application/pdf,image/*', multiple: !opciones.movimiento_id },
    (files) => subirComprobantes(files.map(f => ({ blob: f, nombre: f.name, mime: f.type || 'application/pdf' })), medio, opciones));
}

const blobB64 = (blob) => new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = mal; r.readAsDataURL(blob); });

// ---------------------------------------------------------------------------
//  Antes de subir: las fotos se achican a JPEG (menos tokens, lectura más rápida) y se busca el QR de ARCA
//  (CUIT, tipo, punto de venta, número, fecha, total y CAE sin usar IA). Si algo falla, se sube el original.
// ---------------------------------------------------------------------------
// Lector de QR: BarcodeDetector del navegador (Android) y, si no está, zxing (el mismo motor que usa el lector de
// facturas en Python), con dos binarizadores y varias escalas.
const ZXING_URL = 'https://cdn.jsdelivr.net/npm/zxing-wasm@2.2.4/dist/iife/reader/index.js';
let _zxingCarga = null;
function cargarZXing() {
  if (window.ZXingWASM) return Promise.resolve(window.ZXingWASM);
  if (!_zxingCarga) _zxingCarga = new Promise((ok, mal) => {
    const sc = document.createElement('script'); sc.src = ZXING_URL; sc.integrity = 'sha384-QC47FHUZO+87u+i1QFMWvAoMht+5U93AEmyo0I+tluiuxSUcR0G02y4UmyeNbXd4'; sc.crossOrigin = 'anonymous';
    sc.onload = () => ok(window.ZXingWASM); sc.onerror = () => { _zxingCarga = null; mal(new Error('no cargó zxing')); };
    document.head.appendChild(sc);
  });
  return _zxingCarga;
}
const esQRArca = (t) => /[?&]p=/.test(String(t || '')) && /qr/i.test(String(t || ''));
async function buscarQR(fuente) {   // fuente: <canvas> o <img>
  const W = fuente.width || fuente.naturalWidth, H = fuente.height || fuente.naturalHeight;
  try {
    if ('BarcodeDetector' in window) {
      const cods = await new window.BarcodeDetector({ formats: ['qr_code'] }).detect(fuente);
      const c = cods.find(x => esQRArca(x.rawValue));
      if (c) return c.rawValue;
    }
  } catch { /* sin BarcodeDetector: se usa zxing */ }
  try {
    const Z = await cargarZXing();
    const L = Math.max(W, H);
    const escalas = [...new Set([1, 2600 / L, 2000 / L, 1500 / L, 1.35].map(k => Math.round(k * 100) / 100))].filter(k => k <= 1.35);
    for (const k of escalas) for (const binarizer of ['LocalAverage', 'GlobalHistogram']) {
      const w = Math.round(W * k), h = Math.round(H * k);
      if (w * h > 9e6 || Math.min(w, h) < 200) continue;
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(fuente, 0, 0, w, h);
      const r = await Z.readBarcodes(cx.getImageData(0, 0, w, h), { formats: ['QRCode'], tryHarder: true, binarizer, maxNumberOfSymbols: 1 });
      const t = (r || []).find(x => esQRArca(x.text));
      if (t) return t.text;
    }
  } catch { /* sin QR */ }
  return null;
}
async function qrDePdf(blob) {
  try {
    const pdfjs = await cargarPdfjs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
    const paginas = [...new Set([1, doc.numPages])];
    for (const n of paginas) {   // 1) el QR como link dentro del PDF (lo más común)
      const anots = await (await doc.getPage(n)).getAnnotations().catch(() => []);
      const link = anots.map(a => a.url || a.unsafeUrl || '').find(esQRArca);
      if (link) return link;
    }
    for (const n of paginas) {   // 2) el QR dibujado: se renderiza la página y se lo busca
      const pag = await doc.getPage(n);
      const vp = pag.getViewport({ scale: 2.5 });
      const cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      await pag.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      const q = await buscarQR(cv);
      if (q) return q;
    }
  } catch { /* PDF raro: lo lee la IA */ }
  return null;
}
const cargarImagen = (blob) => new Promise((ok, mal) => { const img = new Image(); img.onload = () => ok(img); img.onerror = mal; img.src = URL.createObjectURL(blob); });
async function prepararArchivo(blob, mime) {
  mime = mime || blob.type || 'application/octet-stream';
  if (mime === 'application/pdf') return { b64: await blobB64(blob), mime, qr_texto: await qrDePdf(blob) };
  if (!/^image\//.test(mime)) return { b64: await blobB64(blob), mime, qr_texto: null };
  try {
    const img = await cargarImagen(blob);
    // Lado máximo 3000 px y ~4,5 MP: los tickets largos y angostos conservan el ancho (letra legible)
    const k = Math.min(1, 3000 / Math.max(img.width, img.height), Math.sqrt(4.5e6 / (img.width * img.height)));
    const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(img.width * k)); cv.height = Math.max(1, Math.round(img.height * k));
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    const qr = await buscarQR(img);   // el QR se busca en la foto original (si es chico, se ve mejor)
    const jpeg = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', 0.85));
    const final = jpeg && (jpeg.size < blob.size || mime !== 'image/jpeg') ? jpeg : blob;
    return { b64: await blobB64(final), mime: final === blob ? mime : 'image/jpeg', qr_texto: qr };
  } catch {
    return { b64: await blobB64(blob), mime, qr_texto: null };   // formato que el navegador no abre (p. ej. HEIC en Chrome)
  }
}

async function subirComprobantes(archivos, medio, opciones = {}) {
  let cerrar;
  modal(`<h2>${archivos.length === 1 ? 'Leyendo el comprobante' : `Leyendo ${archivos.length} comprobantes`}</h2><p class="muted">Se guarda en Drive y la IA lo lee. Tarda unos segundos.</p><div id="sub-res"></div>`, { alMontar: (el, c) => { cerrar = c; } });
  const res = $('#sub-res');
  let ultimo = null;
  for (const a of archivos) {
    const linea = document.createElement('div');
    linea.className = 'linea-res'; linea.innerHTML = `<span class="cargando"></span>${esc(a.nombre)}`;
    res.appendChild(linea);
    try {
      const arch = await prepararArchivo(a.blob, a.mime);
      if (arch.b64.length * 0.75 > 15e6) throw new Error('supera 15 MB');
      const r = await api('/api/comprobantes', { method: 'POST', body: { medio_pago: medio, local_id: opciones.local_id, archivo_b64: arch.b64, mime: arch.mime, nombre: a.nombre, qr_texto: arch.qr_texto, movimiento_id: opciones.movimiento_id || null } });
      ultimo = r.comprobante.id;
      linea.className = 'linea-res bien';
      linea.innerHTML = `${ICO.check}<span>${esc(r.datos?.emisor?.razon_social || a.nombre)} · ${$$m(r.datos?.importes?.total)} → <a href="#/comprobante/${r.comprobante.id}">#${r.comprobante.id}</a> ${badgeEstado(r.comprobante.estado)}</span>`;
    } catch (e) { linea.className = 'linea-res mal'; linea.innerHTML = `${ICO.x}<span>${esc(a.nombre)}: ${esc(e.message)}</span>`; }
  }
  S.cnt = null;
  if (archivos.length === 1 && ultimo) { cerrar(); if (opciones.alTerminar) opciones.alTerminar(ultimo); else location.hash = '#/comprobante/' + ultimo; }
  else { res.insertAdjacentHTML('beforeend', '<div class="acciones" style="margin-top:12px"><a class="btn btn-acento" href="#/revisar">Ir a Para revisar</a></div>'); if (opciones.alTerminar) opciones.alTerminar(null); else if (location.hash === '#/revisar' || location.hash === '#/comprobantes') router(); }
}

// Selector de archivos. El input tiene que estar DENTRO de la página: en iPhone, si queda suelto,
// el navegador a veces lo descarta mientras la cámara está abierta y nunca avisa que se sacó la foto.
function pedirArchivos({ accept, multiple = false }, alElegir) {
  $$('input[data-picker]').forEach(x => x.remove());
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = accept; inp.multiple = multiple; inp.dataset.picker = '1';
  inp.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
  document.body.appendChild(inp);
  let hecho = false;
  const listo = () => {
    if (hecho) return;
    const files = [...(inp.files || [])];
    if (!files.length) return;
    hecho = true; inp.remove();
    try { alElegir(files); } catch (e) { toast('Algo falló: ' + e.message, true); }
  };
  inp.addEventListener('change', listo);
  inp.addEventListener('input', listo);
  inp.click();
}

// ---- Escáner de tickets (el mismo de Viáticos: cámara nativa → esquinas → perspectiva → gris) ----
function abrirEscaner(alListo) {
  // sin 'capture': en iPhone ofrece "Tomar foto / Fototeca" y no repite el permiso
  pedirArchivos({ accept: 'image/*' }, ([f]) => {
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      try { montarEscaner(img, alListo, () => abrirEscaner(alListo)); }
      catch (e) {
        // Si el recorte falla, se manda la foto tal cual: mejor eso que perderla
        $('#scanner')?.remove();
        toast('No pude recortar la foto, la mando entera.');
        alListo(f);
      }
    };
    img.onerror = () => { toast('No pude abrir esa foto. Probá sacarla de nuevo.', true); };
    img.src = url;
  });
}

function montarEscaner(rawImg, alListo, otraFoto) {
  const ov = document.createElement('section');
  ov.id = 'scanner';
  ov.innerHTML = `<div class="scan-top"><button class="scan-side" id="scan-cancel">Cancelar</button><div class="st-title">Ajustá el recuadro</div><div class="scan-side"></div></div>
    <div class="scan-stage" id="scan-stage"><canvas id="scan-canvas"></canvas><div class="scan-hint">Arrastrá las esquinas para encuadrar el comprobante</div></div>
    <div class="scan-bar"><button class="scan-side" id="scan-retry">Otra foto</button><div style="flex:1"></div><button class="btn btn-acento" id="scan-ok">Procesar</button></div>`;
  document.body.appendChild(ov);
  const C = $('#scan-canvas', ov), stage = $('#scan-stage', ov);
  const cerrar = () => ov.remove();
  $('#scan-cancel', ov).onclick = cerrar;
  $('#scan-retry', ov).onclick = () => { cerrar(); otraFoto(); };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const scale = Math.min(stage.clientWidth / rawImg.width, stage.clientHeight / rawImg.height, 1);
  C.width = rawImg.width * scale; C.height = rawImg.height * scale;
  const cctx = C.getContext('2d');
  cctx.drawImage(rawImg, 0, 0, C.width, C.height);
  let corners = autoDetectarDocumento(cctx, C.width, C.height);
  if (!corners) { const ix = C.width * .08, iy = C.height * .08; corners = [{ x: ix, y: iy }, { x: C.width - ix, y: iy }, { x: C.width - ix, y: C.height - iy }, { x: ix, y: C.height - iy }]; }
  const PARES = [[0, 1], [1, 2], [2, 3], [3, 0]];
  const cEls = corners.map(() => { const e = document.createElement('div'); e.className = 'corner'; stage.appendChild(e); return e; });
  const eEls = PARES.map(() => { const e = document.createElement('div'); e.className = 'edge-handle'; stage.appendChild(e); return e; });
  const dibujar = () => {
    const rect = C.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    const ox = rect.left - sr.left, oy = rect.top - sr.top;
    corners.forEach((c, i) => { cEls[i].style.left = (ox + c.x) + 'px'; cEls[i].style.top = (oy + c.y) + 'px'; });
    PARES.forEach(([i, j], k) => { eEls[k].style.left = (ox + (corners[i].x + corners[j].x) / 2) + 'px'; eEls[k].style.top = (oy + (corners[i].y + corners[j].y) / 2) + 'px'; });
    cctx.drawImage(rawImg, 0, 0, C.width, C.height);
    cctx.strokeStyle = '#fff'; cctx.lineWidth = 2; cctx.fillStyle = 'rgba(255,255,255,.12)';
    cctx.beginPath(); corners.forEach((c, i) => i ? cctx.lineTo(c.x, c.y) : cctx.moveTo(c.x, c.y)); cctx.closePath(); cctx.fill(); cctx.stroke();
  };
  const arrastre = (el, mover) => el.addEventListener('pointerdown', ev => {
    ev.preventDefault(); el.setPointerCapture(ev.pointerId);
    const ini = { x: ev.clientX, y: ev.clientY, c: corners.map(c => ({ ...c })) }, rect = C.getBoundingClientRect();
    const mv = e => { mover(e, ini, rect); dibujar(); };
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
  });
  cEls.forEach((el, i) => arrastre(el, (e, ini, rect) => { corners[i] = { x: clamp(e.clientX - rect.left, 0, C.width), y: clamp(e.clientY - rect.top, 0, C.height) }; }));
  eEls.forEach((el, k) => arrastre(el, (e, ini) => {
    const [i, j] = PARES[k], dx = e.clientX - ini.x, dy = e.clientY - ini.y;
    corners[i] = { x: clamp(ini.c[i].x + dx, 0, C.width), y: clamp(ini.c[i].y + dy, 0, C.height) };
    corners[j] = { x: clamp(ini.c[j].x + dx, 0, C.width), y: clamp(ini.c[j].y + dy, 0, C.height) };
  }));
  requestAnimationFrame(dibujar);
  $('#scan-ok', ov).onclick = () => {
    $('#scan-ok', ov).disabled = true; $('#scan-ok', ov).innerHTML = '<span class="cargando"></span>';
    setTimeout(() => {
      const blobPromesa = recortarPerspectiva(rawImg, C, corners);
      blobPromesa.then(blob => { cerrar(); alListo(blob); }).catch(e => { toast('No se pudo procesar la foto: ' + e.message, true); cerrar(); });
    }, 30);
  };
}

// El ticket es la zona más clara: franja ancha de píxeles claros por fila y columna
function autoDetectarDocumento(ctx, w, h) {
  try {
    const data = ctx.getImageData(0, 0, w, h).data;
    const br = new Float32Array(w * h); let maxB = 0;
    for (let i = 0, j = 0; i < data.length; i += 4, j++) { const v = data[i] * .299 + data[i + 1] * .587 + data[i + 2] * .114; br[j] = v; if (v > maxB) maxB = v; }
    if (maxB < 40) return null;
    const th = maxB * .7, rc = new Float32Array(h), cc = new Float32Array(w);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (br[y * w + x] > th) { rc[y]++; cc[x]++; }
    const F = .22; let t = 0, b = h - 1, l = 0, r = w - 1;
    while (t < h && rc[t] / w < F) t++; while (b > 0 && rc[b] / w < F) b--;
    while (l < w && cc[l] / h < F) l++; while (r > 0 && cc[r] / h < F) r--;
    if (b - t < h * .15 || r - l < w * .15) return null;
    const mx = (r - l) * .03, my = (b - t) * .03;
    return [{ x: Math.max(0, l - mx), y: Math.max(0, t - my) }, { x: Math.min(w, r + mx), y: Math.max(0, t - my) }, { x: Math.min(w, r + mx), y: Math.min(h, b + my) }, { x: Math.max(0, l - mx), y: Math.min(h, b + my) }];
  } catch { return null; }
}

function resolver8(A, b) {
  const n = 8, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) { if (r === c) continue; const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
function homografia(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) { const { x, y } = src[i], { x: X, y: Y } = dst[i]; A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); b.push(X); A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); b.push(Y); }
  const h = resolver8(A, b);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}
function inversa3(m) {
  const [a, b, c, d, e, f, g, h, i] = m, det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det, (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det, (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det];
}
// Recorte con corrección de perspectiva (muestreo bilineal) + filtro gris de contraste. Lado máximo 3000 px.
function recortarPerspectiva(rawImg, C, corners) {
  const MAX = 3000, esc = Math.min(1, MAX / Math.max(rawImg.width, rawImg.height));
  const wW = Math.round(rawImg.width * esc), wH = Math.round(rawImg.height * esc);
  const wc = document.createElement('canvas'); wc.width = wW; wc.height = wH;
  wc.getContext('2d').drawImage(rawImg, 0, 0, wW, wH);
  const sx = wW / C.width, sy = wH / C.height;
  const src = corners.map(c => ({ x: c.x * sx, y: c.y * sy }));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const W = Math.round((dist(src[0], src[1]) + dist(src[3], src[2])) / 2), H = Math.round((dist(src[0], src[3]) + dist(src[1], src[2])) / 2);
  const Hi = inversa3(homografia(src, [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }]));
  const sd = wc.getContext('2d').getImageData(0, 0, wW, wH).data;
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const octx = out.getContext('2d'), od0 = octx.createImageData(W, H), od = od0.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dz = Hi[6] * x + Hi[7] * y + Hi[8], ux = (Hi[0] * x + Hi[1] * y + Hi[2]) / dz, uy = (Hi[3] * x + Hi[4] * y + Hi[5]) / dz, oi = (y * W + x) * 4;
    if (ux >= 0 && uy >= 0 && ux < wW - 1 && uy < wH - 1) {
      const x0 = ux | 0, y0 = uy | 0, fx = ux - x0, fy = uy - y0, i00 = (y0 * wW + x0) * 4, i10 = i00 + 4, i01 = i00 + wW * 4, i11 = i01 + 4;
      for (let c = 0; c < 3; c++) { const t = sd[i00 + c] * (1 - fx) + sd[i10 + c] * fx, b = sd[i01 + c] * (1 - fx) + sd[i11 + c] * fx; od[oi + c] = (t * (1 - fy) + b * fy) + .5 | 0; }
      od[oi + 3] = 255;
    } else { od[oi] = od[oi + 1] = od[oi + 2] = 255; od[oi + 3] = 255; }
  }
  let mn = 255, mx = 0;
  for (let i = 0; i < od.length; i += 4) { const v = .299 * od[i] + .587 * od[i + 1] + .114 * od[i + 2]; od[i] = od[i + 1] = od[i + 2] = v; if (v < mn) mn = v; if (v > mx) mx = v; }
  const rng = Math.max(1, mx - mn);
  for (let i = 0; i < od.length; i += 4) { const v = Math.min(255, Math.max(0, (od[i] - mn) * 255 / rng * 1.08)); od[i] = od[i + 1] = od[i + 2] = v; }
  octx.putImageData(od0, 0, 0);
  return new Promise((ok, mal) => out.toBlob(b => b ? ok(b) : mal(new Error('sin imagen')), 'image/jpeg', .9));
}

// ---------------------------------------------------------------------------
//  Inicio
// ---------------------------------------------------------------------------
async function vistaInicio(el) {
  const t = await api('/api/tablero');
  contadores(t);
  const pe = (k) => t.por_estado[k] || { n: 0, monto: 0 };
  const hora = new Date().getHours();
  const saludo = hora < 13 ? 'Buen día' : hora < 20 ? 'Buenas tardes' : 'Buenas noches';
  const mm = t.mes_por_medio || {};
  const pend = (t.resumenes_abiertos || []).reduce((a, r) => a + (r.pendientes || 0), 0);
  el.innerHTML = `<div class="encabezado"><div><h1>${saludo}, ${esc(String(S.user.nombre).split(' ')[0])}</h1><p>Cargá los comprobantes de gastos pagados con la tarjeta corporativa o en efectivo.</p></div></div>
    <div class="cargas">
      <button class="carga" data-c="foto">${ICO.camara}<b>Escanear ticket</b><small>Con la cámara del celular</small></button>
      <button class="carga" data-c="pdf">${ICO.upload}<b>Subir factura</b><small>PDF o foto, uno o varios</small></button>
      <a class="carga" href="#/resumenes">${ICO.tarjeta}<b>Resumen de la tarjeta</b><small>Subilo y se concilia automáticamente</small></a>
    </div>
    <div class="kpis">
      <a class="kpi ${pe('excepcion').n ? 'alerta' : ''}" href="#/revisar"><div class="et">Para revisar</div><div class="val">${pe('excepcion').n}</div><div class="sub">${$$corto(pe('excepcion').monto)}</div></a>
      <a class="kpi ${pe('lista').n ? 'ok' : ''}" href="${puede('aprobador') ? '#/shares' : '#/comprobantes'}"><div class="et">Listos para Shares</div><div class="val">${pe('lista').n}</div><div class="sub">${$$corto(pe('lista').monto)}</div></a>
      <div class="kpi"><div class="et">Este mes · tarjeta</div><div class="val">${$$corto(mm.tc?.monto || 0)}</div><div class="sub">${pl(mm.tc?.n || 0, 'comprobante', 'comprobantes')}</div></div>
      <div class="kpi"><div class="et">Este mes · efectivo</div><div class="val">${$$corto(mm.efectivo?.monto || 0)}</div><div class="sub">${pl(mm.efectivo?.n || 0, 'comprobante', 'comprobantes')}</div></div>
      ${t.ahorro ? `<div class="kpi" title="Cada comprobante cargado en Shares con la app suma ${String(t.ahorro.minutos_por_comprobante).replace('.', ',')} min (se cambia en Configuración → Ajustes)"><div class="et">Tiempo ahorrado</div><div class="val">${fmtDuracion(t.ahorro.cargados_mes * t.ahorro.minutos_por_comprobante)}</div>
        <div class="sub">este mes · ${fmtDuracion(t.ahorro.cargados_total * t.ahorro.minutos_por_comprobante)} desde el inicio<br>~${String(t.ahorro.minutos_por_comprobante).replace('.', ',')} min por comprobante cargado</div></div>` : ''}
    </div>
    <div class="dos">
      <div class="panel"><div class="panel-titulo"><h2>Conciliación de la tarjeta</h2><a class="btn btn-ghost btn-chico" href="#/resumenes">Ver resúmenes</a></div>
        ${t.resumenes_abiertos.length ? `<ul class="hist pad">${t.resumenes_abiertos.map(r => `<li><a href="#/resumen/${r.id}"><b>${esc([r.banco, r.tarjeta].filter(Boolean).join(' · ') || 'Resumen')}</b> cierre ${fmtF(r.fecha_cierre)}</a> — ${r.pendientes ? `<span class="txt-neg">${pl(r.pendientes, 'consumo', 'consumos')} sin comprobante</span>` : 'todo conciliado'} de ${r.consumos}</li>`).join('')}</ul>`
        : '<div class="vacio">No hay resúmenes abiertos. Cuando llegue el de la tarjeta, subilo en "Resúmenes".</div>'}
        ${pend ? '' : ''}</div>
      <div class="panel"><div class="panel-titulo"><h2>Últimos cargados</h2><a class="btn btn-ghost btn-chico" href="#/comprobantes">Ver todos</a></div>
        ${t.ultimos.length ? `<ul class="feed">${t.ultimos.map(c => `<li data-id="${c.id}" tabindex="0">${cuad(nombreProv(c))}<div style="min-width:0"><div class="t">${esc(nombreProv(c))}</div><div class="d">${badgeMedio(c.medio_pago, c.origen)} ${fmtF(c.fecha_emision)}</div></div>
          <div class="r"><b>${$$m(c.total)}</b>${badgeEstado(c.estado)}</div></li>`).join('')}</ul>` : '<div class="vacio">Todavía no se cargó nada.</div>'}</div>
    </div>`;
  $$('[data-c]', el).forEach(b => b.onclick = () => iniciarCarga(b.dataset.c));
  $$('.feed li', el).forEach(li => li.onclick = () => { location.hash = '#/comprobante/' + li.dataset.id; });
}

// ---------------------------------------------------------------------------
//  Listas: Para revisar y Todos
// ---------------------------------------------------------------------------
async function vistaLista(el, modo) {
  const revisar = modo === 'revisar';
  let medio = sessionStorage.getItem('cmp_medio') || '';
  let localF = sessionStorage.getItem('cmp_local') || '';
  await locales().catch(() => []);
  let estado = revisar ? 'excepcion,error_lectura,leyendo,pendiente_lectura' : (sessionStorage.getItem('cmp_estado') || '');
  const q0 = sessionStorage.getItem('cmp_q') || ''; sessionStorage.removeItem('cmp_q');
  el.innerHTML = `<div class="encabezado"><div><h1>${revisar ? 'Para revisar' : 'Todos los comprobantes'}</h1><p>${revisar ? 'Lo que necesita una persona: falta un dato, la cuenta o algo no cierra.' : 'Todo lo cargado, con el archivo original a un clic.'}</p></div>
      <div class="acciones">${revisar ? '' : `<button class="btn" id="b-csv">${ICO.doc}Exportar CSV</button>`}<button class="btn btn-negro" data-cargar2="pdf">${ICO.upload}Subir factura</button></div></div>
    <div class="panel"><div class="cola-bar"><label class="campo-buscar">${ICO.search}<input id="q" placeholder="Comercio, CUIT, número o #id" value="${esc(q0)}"></label>
      <div class="seg" id="seg-medio" style="margin:0">${[['', 'Todos'], ['tc', 'Tarjeta'], ['efectivo', 'Efectivo'], ['viatico', 'Viáticos']].map(([k, t]) => `<button data-m="${k}" class="${k === medio ? 'on' : ''}">${t}</button>`).join('')}</div>
      <select id="f-local" style="max-width:200px" aria-label="Local"><option value="">Todos los locales</option>${(S.locales || []).map(l => `<option value="${l.id}" ${String(l.id) === localF ? 'selected' : ''}>${esc(l.nombre)}</option>`).join('')}</select>
      ${revisar ? '' : `<select id="f-estado" style="max-width:200px"><option value="">Todos los estados</option>${Object.entries(ESTADOS).map(([k, v]) => `<option value="${k}" ${estado === k ? 'selected' : ''}>${v}</option>`).join('')}</select>`}</div>
      <div class="tabla-wrap"><table class="tabla-comps"><thead><tr><th>Comercio</th><th>Estado</th><th>Medio</th><th>Comprobante</th><th>Fecha</th><th class="num">Total</th><th>${revisar ? 'Qué falta' : 'Cuenta'}</th></tr></thead><tbody id="tb"><tr><td colspan="7" class="vacio"><span class="cargando"></span></td></tr></tbody></table></div></div>`;
  $$('[data-cargar2]', el).forEach(b => b.onclick = () => iniciarCarga(b.dataset.cargar2));
  let datos = [];
  const cargar = async () => {
    const p = new URLSearchParams({ limite: 300 });
    if (estado) p.set('estado', estado);
    if (medio) p.set('medio', medio);
    if (localF) p.set('local', localF);
    if ($('#q').value.trim()) p.set('q', $('#q').value.trim());
    const r = await api('/api/comprobantes?' + p);
    datos = r.comprobantes;
    $('#tb').innerHTML = datos.length ? datos.map(c => `<tr class="click" data-id="${c.id}">
      <td><div class="prov">${cuad(nombreProv(c))}<div><b>${esc(nombreProv(c))}</b><small class="mono">${c.cuit_emisor ? fmtCuit(c.cuit_emisor) + ' · ' : ''}#${c.id}</small>${c.local ? `<small class="sub-local">${ICO.local}${esc(c.local)}</small>` : ''}</div></div></td>
      <td>${badgeEstado(c.estado)}<small class="sub-celda">${fmtFH(c.creado_at)} · ${esc(quienCargo(c.creado_por))}</small></td>
      <td>${badgeMedio(c.medio_pago, c.origen)}${c.viatico_supervisor ? `<small class="sub-celda">${esc(c.viatico_supervisor)}${c.viatico_destino && c.viatico_destino !== c.local ? ' · ' + esc(c.viatico_destino) : ''}</small>` : ''}${c.resumen_id ? `<small class="sub-celda">en resumen</small>` : ''}</td>
      <td class="mono">${esc(TIPOS[c.tipo_cbte_arca] || '')} ${nroCbteC(c)}</td>
      <td class="mono">${fmtF(c.fecha_emision)}</td>
      <td class="num"><b>${c.moneda && c.moneda !== 'PES' ? esc(c.moneda) + ' ' : ''}${$$m(c.total)}</b></td>
      <td class="celda-motivos">${c.estado === 'rechazada' && c.rechazo_motivo ? `<div class="small muted motivo-rech">${esc(c.rechazo_motivo)}</div>` : revisar || c.excepciones ? chipsExc(c.excepciones) : `<span class="small">${esc(c.cuenta ? c.cuenta + ' ' + (c.cuenta_denominacion || '') : '—')}</span>`}</td></tr>`).join('')
      : `<tr><td colspan="7" class="vacio">${revisar ? '<span class="grande">Nada para revisar</span>Todo lo cargado pasó los controles.' : 'No hay comprobantes.'}</td></tr>`;
    $$('#tb tr[data-id]').forEach(tr => tr.onclick = () => { location.hash = '#/comprobante/' + tr.dataset.id; });
    // 1.8.2: mientras haya algo leyéndose o en cola, la lista se actualiza sola (sin tocar filtros ni lo escrito)
    clearTimeout(vistaLista._t);
    if (datos.some(c => c.estado === 'leyendo' || c.estado === 'pendiente_lectura')) {
      const tb = $('#tb'), hash = location.hash;
      vistaLista._t = setTimeout(() => { if (tb.isConnected && location.hash === hash && !document.hidden) cargar().catch(() => null); }, 8000);
    }
  };
  let t0; $('#q').oninput = () => { clearTimeout(t0); t0 = setTimeout(cargar, 300); };
  $$('#seg-medio button').forEach(b => b.onclick = () => { medio = b.dataset.m; sessionStorage.setItem('cmp_medio', medio); $$('#seg-medio button').forEach(x => x.classList.toggle('on', x === b)); cargar(); });
  const fe = $('#f-estado'); if (fe) fe.onchange = () => { estado = fe.value; sessionStorage.setItem('cmp_estado', estado); cargar(); };
  const fl = $('#f-local'); if (fl) fl.onchange = () => { localF = fl.value; sessionStorage.setItem('cmp_local', localF); cargar(); };
  const bc = $('#b-csv'); if (bc) bc.onclick = () => descargarCsv(`comprobantes_${new Date().toISOString().slice(0, 10)}.csv`, [
    ['ID', 'Estado', 'Medio', 'CUIT', 'Comercio', 'Tipo', 'Número', 'Fecha', 'Moneda', 'Total', 'Cuenta', 'Denominación', 'Ref. Shares', 'Cargado por', 'Cargado'],
    ...datos.map(c => [c.id, ESTADOS[c.estado] || c.estado, MEDIOS[c.medio_pago], c.cuit_emisor || '', c.razon_social_emisor || '', TIPOS[c.tipo_cbte_arca] || '', nroCbteC(c), c.fecha_emision || '', c.moneda || 'PES', String(c.total ?? '').replace('.', ','), c.cuenta || '', c.cuenta_denominacion || '', c.shares_ref || '', quienCargo(c.creado_por), c.creado_at || '']),
  ]);
  await cargar();
}

// ---------------------------------------------------------------------------
//  Detalle de un comprobante
// ---------------------------------------------------------------------------
async function vistaComprobante(el, id) {
  await Promise.all([cuentas().catch(() => null), locales().catch(() => null)]);
  const r = await api('/api/comprobantes/' + id);
  pintarComprobante(el, r);
  if (r.comprobante.estado === 'leyendo') {
    const h = location.hash;
    const mirar = async () => {
      if (!el.isConnected || location.hash !== h) return;
      const n = await api('/api/comprobantes/' + id).catch(() => null);
      if (!el.isConnected || location.hash !== h) return;
      if (n && n.comprobante.estado !== 'leyendo') { pintarComprobante(el, n); toast('Listo: ya se leyó'); return; }
      setTimeout(mirar, 4000);
    };
    setTimeout(mirar, 4000);
  }
}

function pintarComprobante(el, r) {
  const f = r.comprobante, d = r.datos || vacioDatos(), c = d.comprobante || {}, im = d.importes || {};
  const editable = ['excepcion', 'lista', 'error_shares', 'error_lectura', 'pendiente_lectura'].includes(f.estado);
  const dis = editable ? '' : 'disabled';
  const inp = (name, val, extra = '') => `<input name="${name}" value="${esc(val ?? '')}" ${dis} ${extra}>`;
  const abiertas = r.excepciones.filter(e => !e.resuelta && e.severidad !== 'aviso');
  const avisos = r.excepciones.filter(e => !e.resuelta && e.severidad === 'aviso');
  const nombre = d.emisor?.razon_social || 'Comprobante';
  const bots = [];
  if (editable) bots.push(['b-ok', `${ICO.check}Guardar y controlar`, 'btn-acento principal']);
  if (f.estado === 'lista' && puede('aprobador')) bots.push(['b-enviar', `${ICO.send}Enviar a Shares`, 'btn-negro']);
  if (f.estado === 'error_shares' && puede('aprobador')) bots.push(['b-enviar', `${ICO.send}Reintentar envío`, 'btn-negro']);
  if (editable) bots.push(['b-releer', `${ICO.refresh}Volver a leer`, '']);
  if (editable) bots.push(['b-rechazar', 'Rechazar', 'btn-rojo']);
  if (f.estado === 'rechazada') bots.push(['b-reabrir', `${ICO.refresh}Reabrir`, '']);
  el.innerHTML = `
  <div class="encabezado" style="margin-bottom:16px"><div class="navfact"><a class="btn btn-ghost btn-chico" href="#/revisar">${ICO.back}Para revisar</a><span class="tag mono">#${f.id}</span></div></div>
  <div class="detalle">
    <div class="visor" id="visor"><div class="vacio"><span><span class="cargando"></span> Cargando…</span></div></div>
    <div class="lado">
      <section class="panel ficha">
        <div class="fila1">${badgeEstado(f.estado)}${badgeMedio(f.medio_pago, f.origen)}${tagLocal(f.local)}<span class="tag">${f.origen === 'pdf' ? ICO.doc + 'PDF' : ICO.camara + 'Foto'}</span></div>
        <h2>${esc(nombre)}</h2>
        <div class="meta"><span class="mono">${fmtCuit(d.emisor?.cuit)}</span><span>${esc(TIPOS[c.tipo_arca] || 'Comprobante')} ${c.numero ? nroCbteC({ pto_vta: c.pto_vta, numero: c.numero }) : ''}</span>${c.fecha_emision ? `<span>${fmtF(c.fecha_emision)}</span>` : ''}
          <span>${f.creado_por === 'viaticos' ? 'Llegó de la app de Viáticos' : 'Cargado por ' + esc(quienCargo(f.creado_por))} · ${fmtFH(f.creado_at)}</span>${f.shares_ref ? `<span>Ref. Shares <b class="mono">${esc(f.shares_ref)}</b></span>` : ''}</div>
        <div class="total"><b>${im.total ? (c.moneda && c.moneda !== 'PES' ? esc(c.moneda) + ' ' : '') + $$m(im.total) : '—'}</b>
          <span class="tag">${ICO.users}Shares: proveedor ${esc(r.proveedor_shares ? r.proveedor_shares.codigo + ' · ' + r.proveedor_shares.nombre : '—')}</span></div>
        ${r.movimiento ? `<p class="small" style="margin:8px 0 0">${ICO.tarjeta} Conciliado con el consumo "${esc(r.movimiento.descripcion)}" del <a href="#/resumen/${r.movimiento.resumen_id}">resumen ${esc(r.movimiento.banco || '')} cierre ${fmtF(r.movimiento.fecha_cierre)}</a></p>` : ''}
        ${f.estado === 'rechazada' ? `<p class="small txt-neg">Rechazado: ${esc(f.rechazo_motivo || '')}</p>` : ''}
        ${r.viatico ? `<div class="viatico-info"><b>Viático</b> · rendido por <b>${esc(r.viatico.supervisor || '—')}</b>${r.viatico.destino ? ' en ' + esc(r.viatico.destino) : ''}${r.viatico.fecha_rendicion ? ' · rendición ' + fmtF(r.viatico.fecha_rendicion) : ''}${r.viatico.categoria ? ' · ' + esc(r.viatico.categoria) : ''}${r.viatico.total_declarado ? ' · declaró ' + $$m(r.viatico.total_declarado) : ''}${r.viatico.observaciones ? `<br><span class="muted">${esc(r.viatico.observaciones)}</span>` : ''}</div>` : ''}
      </section>
      ${f.estado === 'leyendo' ? `<section class="tarea"><div class="panel-titulo"><h2>Leyéndose con IA</h2><span class="cargando"></span></div><div class="cuerpo"><p class="small">Se está leyendo en segundo plano: en unos segundos aparecen los datos automáticamente. Mientras tanto podés seguir con otra cosa.</p></div></section>` : ''}
      ${f.estado === 'pendiente_lectura' ? `<section class="tarea"><div class="panel-titulo"><h2>Lectura en cola</h2><span class="badge b-leyendo">${ICO.clock}Se lee automáticamente</span></div><div class="cuerpo"><p class="small">${esc(f.error_proceso || 'La lectura automática no está disponible en este momento.')}</p><p class="small muted">El archivo está guardado y no se pierde. ${f.lectura_proximo_at ? `Próximo intento: ${fmtFH(f.lectura_proximo_at)}.` : ''} Si lo necesitás ya, tocá "Volver a leer" o cargá los datos a mano.</p></div></section>` : ''}
      ${abiertas.length ? `<section class="tarea"><div class="panel-titulo"><h2>Qué falta</h2><span class="badge b-acc">${abiertas.length}</span></div><div class="cuerpo">
        ${abiertas.map(e => `<div class="excepcion ${e.severidad}"><div class="txt"><b>${esc(motivoT(e.codigo))}</b><br>${esc(e.mensaje)}</div>
          ${editable && !['CUENTA', 'SIN_CUIT', 'SIN_RAZON', 'SIN_TOTAL', 'SIN_FECHA', 'SIN_TIPO'].includes(e.codigo) && (e.severidad !== 'critica' || puede('admin')) ? `<button class="btn btn-chico${e.codigo === 'VIATICO' ? ' btn-negro' : ''}" data-aceptar="${esc(e.codigo)}">${e.codigo === 'CUENTA_IA' ? 'Confirmar cuenta' : e.codigo === 'VIATICO' ? 'Marcar como revisado' : 'Aceptar igual'}</button>` : ''}</div>`).join('')}</div></section>`
      : f.estado === 'lista' ? `<section class="tarea bien"><div class="panel-titulo"><h2>Todo en orden</h2><span class="badge b-ok">Listo para Shares</span></div></section>` : ''}
      ${avisos.length ? `<section class="panel panel-pad small">${avisos.map(e => `<div class="con-ico muted">${ICO.info}${esc(e.mensaje)}</div>`).join('')}</section>` : ''}
      <section class="panel">
      <div class="tabs" id="tabs"><button class="activo" data-tab="datos">Datos</button><button data-tab="shares">Cómo va a Shares</button><button data-tab="hist">Historial</button></div>
      <form id="f-datos" class="tab" data-tab="datos" autocomplete="off">
        <div class="seccion"><h3>Pago y concepto</h3>
          <div class="fila"><div class="campo"><label>Medio de pago</label><div class="seg" id="seg-medio" style="margin:0">${[['tc', 'Tarjeta corporativa'], ['efectivo', 'Efectivo']].map(([k, t]) => `<button type="button" data-m="${k}" class="${f.medio_pago === k ? 'on' : ''}" ${dis}>${t}</button>`).join('')}</div></div></div>
          <div class="fila"><div class="campo"><label for="det-local">Local</label><select id="det-local" ${dis}>${opcionesLocal(f.local_id).replace('Elegí el local…', f.local && !f.local_id ? esc(f.local) : 'Sin local')}</select></div></div>
          ${datalistCuentas()}
          <div class="fila">
            <div class="campo"><label>Concepto de gasto (cuenta)</label><input name="imputacion.codigo_concepto" list="dl-cuentas" class="mono" value="${esc(d.imputacion?.codigo_concepto || '')}" ${dis} placeholder="Buscá por código o nombre"></div>
            <div class="campo" style="grid-column: span 2"><label>Denominación</label><input id="den-cuenta" disabled value="${esc(r.cuenta?.denominacion || nombreCuenta(d.imputacion?.codigo_concepto))}"></div>
          </div>
          <p class="ayuda">${d.imputacion?.origen ? 'Origen: <b>' + esc({ comercio: 'la misma que la vez anterior para este comercio', ia: 'sugerida por la IA — confirmala', manual: 'elegida por una persona', viatico: 'cuenta predeterminada de viáticos' }[d.imputacion.origen] || d.imputacion.origen) + '</b>' + (d.imputacion.detalle && d.imputacion.origen !== 'comercio' ? ' · ' + esc(d.imputacion.detalle) : '') : 'Elegí la cuenta: la app la recuerda para la próxima vez de este comercio.'}${d.detalle_resumen ? ` · <b>Qué se compró:</b> ${esc(d.detalle_resumen)}` : ''}</p>
          <div class="campo"><label>Nota (opcional)</label><input id="nota" value="${esc(f.nota || '')}" ${dis} placeholder="Ej.: almuerzo con proveedores, viaje a CABA"></div>
        </div>
        <div class="seccion"><h3>Comercio</h3>
          <div class="fila">
            <div class="campo"><label>CUIT</label>${inp('emisor.cuit', d.emisor?.cuit, 'class="mono" inputmode="numeric"')}</div>
            <div class="campo" style="grid-column: span 2"><label>Razón social</label>${inp('emisor.razon_social', d.emisor?.razon_social)}</div>
          </div>
        </div>
        <div class="seccion"><h3>Comprobante</h3>
          <div class="fila">
            <div class="campo"><label>Tipo</label><select name="comprobante.tipo_arca" ${dis}><option value="">—</option>${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}" ${String(c.tipo_arca) === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
            <div class="campo"><label>Punto de venta</label>${inp('comprobante.pto_vta', c.pto_vta, 'inputmode="numeric" class="mono"')}</div>
            <div class="campo"><label>Número</label>${inp('comprobante.numero', c.numero, 'inputmode="numeric" class="mono"')}</div>
          </div>
          <div class="fila">
            <div class="campo"><label>Fecha</label><input type="date" name="comprobante.fecha_emision" value="${esc(c.fecha_emision || '')}" ${dis}></div>
            <div class="campo"><label>Moneda</label><select name="comprobante.moneda" ${dis}>${['PES', 'DOL', 'EUR'].map(x => `<option ${c.moneda === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
            <div class="campo"><label>Cotización</label>${inp('comprobante.cotizacion', c.cotizacion || '', 'class="num" placeholder="solo si no es en pesos"')}</div>
          </div>
          <div class="fila"><div class="campo" style="grid-column: span 3"><label>CAE (si tiene)</label>${inp('comprobante.cae', c.cae, 'class="mono" inputmode="numeric"')}</div></div>
        </div>
        <div class="seccion"><h3>Importes</h3>
          <div class="grid-items small muted"><span>Alícuota</span><span>Neto gravado</span><span>IVA</span><span></span></div>
          <div id="gravado">${(im.gravado || []).map(filaGravado).join('')}</div>
          ${editable ? '<button type="button" class="btn btn-ghost btn-chico" id="add-grav">+ Alícuota</button>' : ''}
          <div class="fila" style="margin-top:12px">
            <div class="campo"><label>Sin IVA discriminado</label>${inp('importes.sin_discriminar', im.sin_discriminar || '', 'class="num"')}</div>
            <div class="campo"><label>No gravado / exento</label>${inp('importes.no_gravado', r2v(num0(im.no_gravado) + num0(im.exento)) || '', 'class="num"')}</div>
            <div class="campo"><label>Otros tributos</label>${inp('importes.otros_tributos', im.otros_tributos || '', 'class="num"')}</div>
          </div>
          <h3 style="margin:8px 0">Percepciones</h3>
          <div class="grid-perc small muted"><span>Tipo</span><span>Jurisdicción</span><span>Importe</span><span></span></div>
          <div id="percepciones">${(d.percepciones || []).map(filaPercepcion).join('')}</div>
          ${editable ? '<button type="button" class="btn btn-ghost btn-chico" id="add-perc">+ Percepción</button>' : ''}
          <div class="fila" style="margin-top:12px"><div class="campo"><label>TOTAL</label>${inp('importes.total', im.total || '', 'class="num" style="font-weight:700"')}</div></div>
          <div id="cuadre"></div>
        </div>
      </form>
      <div class="tab hidden" data-tab="shares"><div class="seccion">
        ${r.shares_enviado ? `<h3>Enviado a Shares</h3><pre class="json">${esc(JSON.stringify(r.shares_enviado, null, 2))}</pre><h3 style="margin-top:12px">Respuesta</h3><pre class="json">${esc(JSON.stringify(r.shares_respuesta, null, 2))}</pre>`
        : r.shares_preview ? `<h3>Así se va a enviar</h3>${r.shares_preview.problemas.length ? `<div class="excepcion normal"><div class="txt">${r.shares_preview.problemas.map(esc).join('<br>')}</div></div>` : ''}<pre class="json">${esc(JSON.stringify(r.shares_preview.payload, null, 2))}</pre>` : '<p class="muted">Sin datos.</p>'}
        ${r.arca ? `<h3 style="margin-top:12px">Constatación ARCA</h3><p class="small">${esc(r.arca.resultado)} · ${esc((r.arca.observaciones || []).join(' | ') || 'sin observaciones')}</p>` : ''}
        ${d.ia?.modelo ? `<p class="small muted" style="margin-top:12px">Leído con ${esc(d.ia.modelo)}${d.ia.observaciones ? ' · ' + esc(d.ia.observaciones) : ''}</p>` : ''}
      </div></div>
      <div class="tab hidden" data-tab="hist"><div class="tabla-wrap"><table><thead><tr><th>Cuándo</th><th>Quién</th><th>Acción</th><th>Campo</th><th>Antes → Después</th></tr></thead><tbody>
        ${r.auditoria.map(a => `<tr><td class="small mono">${fmtFH(a.ts)}</td><td class="small">${esc(persona(a.usuario))}</td><td class="small">${esc(a.accion)}</td><td class="small mono">${esc(a.campo || '')}</td><td class="small mono">${esc(a.valor_anterior ?? '')} → ${esc(a.valor_nuevo ?? '')}</td></tr>`).join('') || '<tr><td colspan="5" class="vacio">Sin movimientos.</td></tr>'}
      </tbody></table></div></div>
      </section>
      ${bots.length ? `<div class="barra-acciones">${bots.map(([bid, html, cls]) => `<button class="btn ${cls}" id="${bid}">${html}</button>`).join('')}</div>` : ''}
    </div>
  </div>`;
  conectarComprobante(el, r, editable);
}
const num0 = (v) => Number(v) || 0;
const r2v = (n) => Math.round(n * 100) / 100;

function conectarComprobante(el, r, editable) {
  const f = r.comprobante, id = f.id;
  // Visor: PDF con pdf.js o imagen
  if ((f.archivo_mime || '').startsWith('image/')) {
    api(`/api/comprobantes/${id}/archivo`, { raw: true }).then(res => res.blob()).then(b => {
      const url = URL.createObjectURL(b);
      $('#visor').innerHTML = `<div class="pdf-barra"><span class="small muted">Foto del ticket</span><span style="flex:1"></span><a class="ibtn" href="${url}" target="_blank" rel="noopener" title="Abrir en pestaña nueva">${svgI('<path d="M14 3h7v7M10 14 21 3M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>')}</a></div><div class="pdf-paginas"><img src="${url}" alt="Ticket" class="visor-img"></div>`;
    }).catch(e => { $('#visor').innerHTML = `<div class="vacio">No se pudo cargar: ${esc(e.message)}</div>`; });
  } else cargarPdf(`/api/comprobantes/${id}/archivo`);
  $$('#tabs button').forEach(b => b.onclick = () => { $$('#tabs button').forEach(x => x.classList.toggle('activo', x === b)); $$('.tab', el).forEach(t => t.classList.toggle('hidden', t.dataset.tab !== b.dataset.tab)); });
  let medio = f.medio_pago;
  $$('#seg-medio button').forEach(b => b.onclick = () => { if (!editable) return; medio = b.dataset.m; $$('#seg-medio button').forEach(x => x.classList.toggle('on', x === b)); });
  const form = $('#f-datos');
  const cta = $('[name="imputacion.codigo_concepto"]', form);
  if (cta) cta.oninput = () => { $('#den-cuenta').value = nombreCuenta(cta.value) || ''; };
  form.oninput = actualizarCuadre;
  form.onclick = (e) => { const q = e.target.closest('[data-quitar]'); if (q && editable) { q.parentElement.remove(); actualizarCuadre(); } };
  const ag = $('#add-grav'); if (ag) ag.onclick = () => { $('#gravado').insertAdjacentHTML('beforeend', filaGravado({ alicuota: 21 })); };
  const ap = $('#add-perc'); if (ap) ap.onclick = () => { $('#percepciones').insertAdjacentHTML('beforeend', filaPercepcion({ tipo: 'IIBB' })); };
  actualizarCuadre();
  const recargar = (nuevo) => { pintarComprobante(el, nuevo); S.cnt = null; contadores(); };
  const guardar = () => {
    const d = leerFormulario(r.datos);
    d.importes.exento = 0;
    d.comprobante.cotizacion = numAR(d.comprobante.cotizacion) || null;
    for (const k of ['tipo_arca', 'pto_vta', 'numero']) d.comprobante[k] = d.comprobante[k] === null || d.comprobante[k] === '' ? null : Number(String(d.comprobante[k]).replace(/\D/g, ''));
    const loc = Number($('#det-local')?.value) || undefined;
    return api('/api/comprobantes/' + id, { method: 'PUT', body: { datos: d, medio_pago: medio, nota: $('#nota').value, ...(loc && loc !== Number(f.local_id) ? { local_id: loc } : {}) } });
  };
  const b = (sel, fn) => { const x = $(sel); if (x) x.onclick = () => conBoton(x, fn); };
  b('#b-ok', async () => { const n = await guardar(); recargar(n); toast(n.comprobante.estado === 'lista' ? 'Guardado: quedó listo para Shares' : 'Guardado: todavía falta algo'); });
  b('#b-releer', async () => { if (!await confirmar('¿Volver a leer el archivo con la IA? Se pisan los datos cargados.')) return; recargar(await api(`/api/comprobantes/${id}/releer`, { method: 'POST' })); toast('Leído de nuevo'); });
  b('#b-reabrir', async () => recargar(await api(`/api/comprobantes/${id}/reabrir`, { method: 'POST' })));
  b('#b-enviar', async () => {
    const res = (await api('/api/shares/enviar', { method: 'POST', body: { ids: [id] } })).resultados[0];
    toast(res.ok ? `Cargado en Shares${res.shares_ref ? ' (ref. ' + res.shares_ref + ')' : ''}` : `Shares: ${res.message}`, !res.ok);
    recargar(await api('/api/comprobantes/' + id));
  });
  const brz = $('#b-rechazar');
  if (brz) brz.onclick = async () => { const motivo = await pedirTexto({ titulo: 'Rechazar comprobante', etiqueta: 'Motivo', ayuda: 'Queda registrado y se puede reabrir.', boton: 'Rechazar', minimo: 3 }); if (motivo) conBoton(brz, async () => { recargar(await api(`/api/comprobantes/${id}/rechazar`, { method: 'POST', body: { motivo } })); toast('Rechazado'); }); };
  $$('[data-aceptar]', el).forEach(bt => bt.onclick = async () => {
    const cod = bt.dataset.aceptar;
    if (cod === 'CUENTA_IA') { conBoton(bt, async () => { await guardar(); recargar(await api(`/api/comprobantes/${id}/aceptar`, { method: 'POST', body: { codigo: cod, comentario: 'Cuenta confirmada' } })); }); return; }
    if (cod === 'VIATICO') { conBoton(bt, async () => { await guardar(); recargar(await api(`/api/comprobantes/${id}/aceptar`, { method: 'POST', body: { codigo: cod, comentario: 'Revisado' } })); }); return; }
    const comentario = await pedirTexto({ titulo: 'Aceptar igual', ayuda: `${motivoT(cod)}: queda registrado quién lo aceptó y por qué.`, boton: 'Aceptar' });
    if (comentario) conBoton(bt, async () => recargar(await api(`/api/comprobantes/${id}/aceptar`, { method: 'POST', body: { codigo: cod, comentario } })));
  });
}

// ---------------------------------------------------------------------------
//  Enviar a Shares
// ---------------------------------------------------------------------------
async function vistaShares(el) {
  if (!puede('aprobador')) throw new Error('Necesitás rol aprobador.');
  const [r] = await Promise.all([api('/api/comprobantes?estado=lista,error_shares&limite=500'), cuentas().catch(() => [])]);
  const sel = new Set(r.comprobantes.filter(c => c.estado === 'lista').map(c => c.id));
  const existe = (v) => !(S.cuentas || []).length || (S.cuentas || []).some(c => String(c.codigo_concepto) === String(v).trim());
  el.innerHTML = `<div class="encabezado"><div><h1>Enviar a Shares</h1><p>Efectivo va al proveedor 0 "No especificado" y tarjeta al 2186 "No especificado TC", con el CUIT y el nombre del comercio. La cuenta de cada comprobante se puede modificar desde esta pantalla.</p></div>
      <div class="acciones"><span class="lote-cuenta" id="lote"><input class="in-cuenta mono" list="dl-cuentas" id="lote-cta" placeholder="Cuenta para los seleccionados"><button class="btn btn-chico" id="b-lote">Cambiar cuenta</button></span></div></div>
    ${datalistCuentas()}
    <div class="panel"><div class="tabla-wrap"><table><thead><tr><th style="width:32px"><input type="checkbox" id="chk-todo" checked></th><th>Comercio</th><th>Medio</th><th>Comprobante</th><th>Fecha</th><th>Cuenta</th><th class="num">Total</th></tr></thead><tbody>
    ${r.comprobantes.map(c => `<tr><td><input type="checkbox" data-id="${c.id}" ${sel.has(c.id) ? 'checked' : ''}></td>
      <td><a href="#/comprobante/${c.id}"><b>${esc(nombreProv(c))}</b></a>${c.estado === 'error_shares' ? ' <span class="badge b-error_shares">Error Shares</span>' : ''}</td><td>${badgeMedio(c.medio_pago, c.origen)}${c.local ? `<small class="sub-celda sub-local">${ICO.local}${esc(c.local)}</small>` : ''}</td>
      <td class="mono">${esc(TIPOS[c.tipo_cbte_arca] || '')} ${nroCbteC(c)}</td><td class="mono">${fmtF(c.fecha_emision)}</td><td class="td-cuenta"><input class="in-cuenta mono" list="dl-cuentas" data-cta="${c.id}" value="${esc(c.cuenta ?? '')}" placeholder="Cuenta" aria-label="Cuenta del comprobante #${c.id}"><small class="sub-celda" data-den="${c.id}">${esc(c.cuenta_denominacion || nombreCuenta(c.cuenta) || 'Sin cuenta')}</small></td><td class="num"><b>${$$m(c.total)}</b></td></tr>`).join('') || '<tr><td colspan="7" class="vacio">No hay nada listo para enviar.</td></tr>'}
    </tbody></table></div></div>
    ${r.comprobantes.length ? `<div class="barra-acciones"><div class="principal" id="tot-sel"></div><button class="btn btn-negro" id="b-env">${ICO.send}Enviar seleccionados</button></div>` : ''}<div id="res-env"></div>`;
  const pintarTot = () => { const s = r.comprobantes.filter(c => sel.has(c.id)); const t = $('#tot-sel'); if (t) t.innerHTML = `<b>${s.length}</b> ${s.length === 1 ? 'seleccionado' : 'seleccionados'} · ${$$m(s.reduce((a, c) => a + (c.total || 0), 0))}`; };
  $$('[data-id]', el).forEach(ch => ch.onchange = () => { ch.checked ? sel.add(Number(ch.dataset.id)) : sel.delete(Number(ch.dataset.id)); pintarTot(); });
  const ct = $('#chk-todo'); if (ct) ct.onchange = () => { $$('[data-id]', el).forEach(ch => { ch.checked = ct.checked; ch.onchange(); }); };
  pintarTot();
  // Cambio de cuenta desde la lista (uno por uno o para los seleccionados)
  const cambiar = async (ids, cod) => {
    const res = await api('/api/comprobantes/cuenta', { method: 'POST', body: { ids, codigo_concepto: Number(cod) } });
    const mal = res.resultados.filter(x => !x.ok || x.estado !== 'lista');
    ids.forEach(id => { const i = $(`[data-cta="${id}"]`); if (i) { i.value = cod; i.dataset.ant = cod; } const sd = $(`[data-den="${id}"]`); if (sd) sd.textContent = `${res.cuenta?.denominacion || nombreCuenta(cod)} · elegida`; });
    toast(mal.length ? `Cuenta ${cod} guardada. ${mal.length} quedaron con observaciones.` : `Cuenta ${cod} guardada`, !!mal.length);
    if (mal.length) { S.cnt = null; await vistaShares(el); }
  };
  $$('[data-cta]', el).forEach(inp => {
    inp.onclick = (e) => e.stopPropagation();
    inp.onfocus = () => { inp.dataset.ant = inp.value; };
    inp.oninput = () => { const sd = $(`[data-den="${inp.dataset.cta}"]`); if (sd && inp.value && existe(inp.value)) sd.textContent = nombreCuenta(inp.value); };
    inp.onchange = async () => {
      const v = inp.value.trim();
      if (!v || v === inp.dataset.ant) return;
      if (!existe(v)) { toast(`La cuenta ${v} no está en el plan`, true); inp.value = inp.dataset.ant || ''; return; }
      inp.disabled = true;
      try { await cambiar([Number(inp.dataset.cta)], v); } catch (e) { toast(e.message, true); inp.value = inp.dataset.ant || ''; }
      inp.disabled = false;
    };
  });
  const bl = $('#b-lote');
  if (bl) bl.onclick = () => conBoton(bl, async () => {
    const v = $('#lote-cta').value.trim();
    if (!sel.size) throw new Error('Seleccioná al menos un comprobante.');
    if (!v || !existe(v)) throw new Error('Elegí una cuenta del plan.');
    await cambiar([...sel], v);
  });
  const be = $('#b-env');
  if (be) be.onclick = () => conBoton(be, async () => {
    if (!sel.size) throw new Error('Elegí al menos uno.');
    if (!await confirmar(`¿Enviar ${pl(sel.size, 'comprobante', 'comprobantes')} a Shares?`)) return;
    const res = (await api('/api/shares/enviar', { method: 'POST', body: { ids: [...sel] } })).resultados;
    const mal = res.filter(x => !x.ok);
    toast(mal.length ? `${res.length - mal.length} cargados, ${mal.length} con error` : `${res.length} cargados en Shares`, !!mal.length);
    S.cnt = null;
    await vistaShares(el);
    if (mal.length) $('#res-env').innerHTML = `<div class="panel panel-pad"><h2>Con error</h2>${mal.map(x => `<div class="linea-res mal">${ICO.x}<span><a href="#/comprobante/${x.id}">#${x.id}</a>: ${esc(x.message)}</span></div>`).join('')}</div>`;
  });
}

// ---------------------------------------------------------------------------
//  Resúmenes de la tarjeta y conciliación
// ---------------------------------------------------------------------------
const EST_MOV = { pendiente: ['Falta el comprobante', 'b-critica'], conciliado: ['Con comprobante', 'b-ok'], sin_comprobante: ['Va por asiento', 'b-warn'], no_aplica: ['No aplica', 'b-aviso'] };
const badgeMov = (e) => `<span class="badge ${(EST_MOV[e] || [])[1] || ''}">${esc((EST_MOV[e] || [e])[0])}</span>`;

// 1.11.0: cuenta del consumo que va por asiento, editable en la fila (como en Facturas → Enviar a Shares)
function celdaCuentaMov(m, sug, editable) {
  const obs = `<button type="button" class="btn-link small obs-btn" data-mobs="${m.id}" title="${esc(m.obs || 'Agregar una observación para contabilidad')}">${m.obs ? 'Obs.: ' + esc(String(m.obs).slice(0, 34)) + (String(m.obs).length > 34 ? '…' : '') : '+ Observación'}</button>`;
  if (!editable) return `<b class="mono">${esc(m.cuenta || '—')}</b><small class="sub-celda">${esc(m.cuenta_denominacion || 'Sin cuenta')}</small>${m.obs ? `<small class="sub-celda"><i>${esc(m.obs)}</i></small>` : ''}`;
  // 2026-12-15: todo en un renglón (cuenta, nombre, sugerencia y observación como íconos con su detalle en el tooltip)
  const obsIc = `<button type="button" class="ib ${m.obs ? 'ib-on' : ''}" data-mobs="${m.id}" title="${esc(m.obs ? 'Observación: ' + m.obs : 'Agregar una observación para contabilidad')}" aria-label="Observación">${ICO.chat}</button>`;
  return `<span class="cta-linea"><input class="in-cuenta mono" list="dl-ctas-todas" data-mcta="${m.id}" value="${esc(m.cuenta ?? '')}" placeholder="Cuenta" inputmode="search" aria-label="Cuenta del consumo">
    <span class="cta-den" data-mden="${m.id}" title="${esc(m.cuenta_denominacion || '')}">${esc(m.cuenta_denominacion || (m.cuenta ? '' : 'Sin cuenta'))}</span>
    ${!m.cuenta && sug ? `<button type="button" class="chip-sug" data-msug="${m.id}" data-cod="${sug.codigo}" title="Usar la cuenta de la última vez: ${esc(sug.codigo)} · ${esc(sug.denominacion)}">Usar ${esc(sug.codigo)}</button>` : ''}${obsIc}</span>`;
}
function asientoHtml(m, sug) {
  if (m.cuenta) return `<small class="sub-celda asiento-cta">→ <b>${esc(m.cuenta)}</b> ${esc(m.cuenta_denominacion || '')}${m.obs ? ` · <i>${esc(m.obs)}</i>` : ''}</small>`;
  return `<small class="sub-celda txt-neg">Falta la cuenta${sug ? ` · la última vez: ${esc(sug.codigo)} ${esc(sug.denominacion)}` : ''}</small>${m.obs ? `<small class="sub-celda"><i>${esc(m.obs)}</i></small>` : ''}`;
}
async function cuentasTodas() {
  if (!S.cuentasTodas) S.cuentasTodas = (await api('/api/cuentas?todas=1&asiento=1')).cuentas || [];   // conceptos + plan contable
  return S.cuentasTodas;
}
async function modalAsiento(m, sug, accion, alTerminar) {
  if (!m) return;
  const ctas = await cuentasTodas();
  const ini = m.cuenta || sug?.codigo || '';
  const nombre = (cod) => ctas.find(c => String(c.codigo_concepto) === String(cod))?.denominacion || '';
  modal(`<h2>Va por asiento</h2>
    <p class="muted" style="margin-top:-4px">${esc(m.descripcion)} · <b>${m.moneda === 'USD' ? 'USD ' + fmtNum.format(m.importe) : $$m(m.importe)}</b> · ${fmtF(m.fecha)}<br>Al cerrar el resumen, el consumo se envía a contabilidad con esta cuenta y esta observación.</p>
    <datalist id="dl-ctas-todas">${ctas.map(c => `<option value="${c.codigo_concepto}">${esc(c.denominacion)}</option>`).join('')}</datalist>
    <div class="campo"><label>Cuenta contable</label><input id="as-cta" class="mono" list="dl-ctas-todas" inputmode="numeric" autocomplete="off" placeholder="Código o nombre de la cuenta" value="${esc(ini)}">
      <div class="ayuda" id="as-cta-nom">${esc(nombre(ini))}${!m.cuenta && sug ? ' · la última vez se imputó acá' : ''}</div></div>
    <div class="campo"><label>Observación para contabilidad <span class="muted">(opcional)</span></label><textarea id="as-obs" rows="2" placeholder="Ej.: compra de moldes para alfajores">${esc(m.obs || '')}</textarea></div>
    <div class="acciones" style="justify-content:flex-end"><button class="btn" id="as-no">Cancelar</button><button class="btn btn-acento" id="as-ok">Guardar</button></div>`, {
    alMontar: (el, cerrar) => {
      const inp = $('#as-cta', el);
      // Se puede escribir el código o buscar por nombre: si escribe un nombre que coincide con una sola cuenta, se completa el código
      inp.oninput = () => {
        let v = inp.value.trim();
        if (v && !/^\d+$/.test(v)) { const q = v.toLowerCase(); const hits = ctas.filter(c => c.denominacion.toLowerCase().includes(q)); if (hits.length === 1) { inp.value = v = String(hits[0].codigo_concepto); } }
        $('#as-cta-nom', el).textContent = nombre(v) || (v ? 'No está en el plan de cuentas' : '');
      };
      $('#as-no', el).onclick = cerrar;
      $('#as-ok', el).onclick = () => conBoton($('#as-ok', el), async () => {
        const cuenta = inp.value.trim();
        if (cuenta && !nombre(cuenta)) throw new Error('Esa cuenta no está en el plan de cuentas.');
        const n = await api('/api/movimientos/' + m.id, { method: 'POST', body: { accion, cuenta: cuenta || null, obs: $('#as-obs', el).value } });
        cerrar(); alTerminar(n); toast(cuenta ? 'Guardado' : 'Guardado sin cuenta: la asigna contabilidad');
      });
    },
  });
}

async function vistaResumenes(el) {
  const r = await api('/api/resumenes');
  const s = r.comprobantes_sin_resumen || {};
  el.innerHTML = `<div class="encabezado"><div><h1>Resúmenes de la tarjeta</h1><p>Subí el PDF del resumen: la app lista cada consumo y lo cruza con los comprobantes cargados. Lo que quede sin comprobante es lo que hay que pedir (o va por asiento).</p></div>
      <div class="acciones"><button class="btn btn-acento" id="b-subir-res">${ICO.upload}Subir resumen</button></div></div>
    ${s.n ? `<a class="panel panel-pad aviso-pagos" href="#/comprobantes">${ICO.info}<span>${pl(s.n, 'comprobante', 'comprobantes')} de tarjeta (${$$m(s.monto)}) todavía no aparecen en ningún resumen: se cruzan automáticamente cuando subas el próximo.</span>${ICO.arrow}</a>` : ''}
    <div class="panel"><div class="tabla-wrap"><table><thead><tr><th>Resumen</th><th>Cierre</th><th>Estado</th><th>Consumos</th><th>Con comprobante</th><th>Faltan</th><th class="num">Saldo</th></tr></thead><tbody>
    ${r.resumenes.map(x => `<tr class="click" data-id="${x.id}"><td><b>${esc([x.banco, x.tarjeta].filter(Boolean).join(' · ') || 'Resumen #' + x.id)}</b><small class="sub-celda">subido por ${esc(persona(x.creado_por))} · ${fmtFH(x.creado_at)}</small></td>
      <td class="mono">${fmtF(x.fecha_cierre)}</td><td>${x.estado === 'abierto' ? '<span class="badge b-acc">Abierto</span>' : x.estado === 'cerrado' ? '<span class="badge b-cargada">Cerrado</span>' : x.estado === 'leyendo' ? '<span class="badge b-recibida">Leyendo</span>' : `<span class="badge b-critica">No se pudo leer</span><small class="sub-celda">${esc(trunc(x.error_proceso || '', 80))}</small>`}</td>
      <td>${x.consumos}</td><td>${x.conciliados}</td><td>${x.pendientes ? `<b class="txt-neg">${x.pendientes}</b>` : '0'}</td><td class="num">${$$m(x.saldo_pesos)}</td></tr>`).join('') || '<tr><td colspan="7" class="vacio">Todavía no se subió ningún resumen.</td></tr>'}
    </tbody></table></div></div>`;
  $$('tr[data-id]', el).forEach(tr => tr.onclick = () => { location.hash = '#/resumen/' + tr.dataset.id; });
  $('#b-subir-res').onclick = () => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'application/pdf';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      let cerrar;
      modal(`<h2>Leyendo el resumen</h2><p class="muted">La IA lista todos los consumos y los cruza con los comprobantes. Puede tardar hasta un par de minutos si es largo.</p><div class="vacio"><span class="cargando"></span></div>`, { alMontar: (m, c) => { cerrar = c; } });
      try {
        const r2 = await api('/api/resumenes', { method: 'POST', body: { archivo_b64: await blobB64(f), mime: 'application/pdf', nombre: f.name } });
        cerrar(); location.hash = '#/resumen/' + r2.resumen.id;
      } catch (e) { cerrar(); toast(e.message, true); router(); }
    };
    inp.click();
  };
}
const trunc = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n) + '…' : s; };

async function vistaResumen(el, id) {
  const r = await api('/api/resumenes/' + id);
  pintarResumen(el, r);
}
function pintarResumen(el, r) {
  const R = r.resumen, T = r.totales;
  let filtro = sessionStorage.getItem('mov_filtro') || 'pendiente';
  const abierto = R.estado === 'abierto';
  el.innerHTML = `<div class="encabezado"><div><div class="acciones" style="margin-bottom:6px"><a class="btn btn-ghost btn-chico" href="#/resumenes">${ICO.back}Resúmenes</a></div>
      <h1>${esc([R.banco, R.tarjeta].filter(Boolean).join(' · ') || 'Resumen #' + R.id)}</h1>
      <p>Cierre ${fmtF(R.fecha_cierre)}${R.fecha_vencimiento ? ` · vence ${fmtF(R.fecha_vencimiento)}` : ''} · ${R.estado === 'cerrado' ? '<span class="badge b-cargada">Cerrado</span>' : '<span class="badge b-acc">Abierto</span>'}${T.sin_comprobante ? ` · ${R.asiento_estado === 'enviado' ? `<span class="badge b-ok">Asiento en Shares${R.asiento_ref ? ' · ' + esc(R.asiento_ref) : ''}</span>` : R.estado === 'cerrado' ? '<span class="badge b-recibida">Asiento enviado a contabilidad</span>' : '<span class="badge b-aviso">Asiento: se envía a contabilidad al cerrar</span>'}` : ''}</p></div>
      <div class="acciones"><button class="btn" id="b-ver-pdf">${ICO.doc}Ver PDF</button>${abierto ? `<button class="btn" id="b-conc">${ICO.refresh}Volver a cruzar</button>` : ''}
        ${puede('aprobador') ? (abierto ? `<button class="btn btn-negro" id="b-cerrar">Cerrar resumen</button>` : `<button class="btn" id="b-reabrir">Reabrir</button>`) : ''}<button class="btn" id="b-csv-res">${ICO.doc}CSV</button></div></div>
    ${R.estado === 'error_lectura' ? `<div class="panel panel-pad"><b class="txt-neg">No se pudo leer el resumen.</b> ${esc(R.error_proceso || '')} <button class="btn btn-chico" id="b-releer-res">Volver a leer</button></div>` : ''}
    <div class="kpis">
      <div class="kpi"><div class="et">Consumos</div><div class="val">${T.consumos}</div><div class="sub">${$$corto(T.importe_consumos)} en pesos</div></div>
      <div class="kpi ok"><div class="et">Con comprobante</div><div class="val">${T.conciliados}</div><div class="sub">${T.consumos ? Math.round(T.conciliados / T.consumos * 100) : 0}%</div></div>
      <div class="kpi ${T.pendientes ? 'alerta' : ''}"><div class="et">Falta el comprobante</div><div class="val">${T.pendientes}</div><div class="sub">${$$corto(T.importe_pendiente)} en pesos</div></div>
      <div class="kpi"><div class="et">Van por asiento</div><div class="val">${T.sin_comprobante}</div><div class="sub">intereses, sellos, sin factura</div></div>
    </div>
    <div class="seg" id="seg-mov">${[['pendiente', 'Faltan comprobantes'], ['todos', 'Todos'], ['conciliado', 'Con comprobante'], ['sin_comprobante', 'Por asiento']].map(([k, t]) => `<button data-f="${k}" class="${k === filtro ? 'on' : ''}">${t}</button>`).join('')}</div>
    ${Object.keys(r.propuestas || {}).length ? `<div class="aviso-prop">${ICO.check}<span><b>${pl(Object.keys(r.propuestas).length, 'consumo', 'consumos')} con propuesta</b>: varios tickets del mismo comercio y día, o un descuento de hasta 10%. Revisala y tocá <b>Vincular</b>.</span></div>` : ''}
    ${abierto ? `<div class="lote-asiento hidden" id="lote-as"><b id="lote-n"></b><input class="in-cuenta mono" list="dl-ctas-todas" id="lote-as-cta" placeholder="Cuenta contable (opcional)" aria-label="Cuenta para los elegidos"><span class="small muted" id="lote-as-den"></span>
      <button class="btn btn-chico btn-acento" id="b-lote-as">Van por asiento</button><button class="btn btn-chico btn-ghost" id="b-lote-no">No llevan</button></div>` : ''}
    <datalist id="dl-ctas-todas"></datalist>
    <div class="panel"><div class="tabla-wrap"><table><thead><tr>${abierto ? '<th class="th-sel"><input type="checkbox" id="mov-todos" aria-label="Elegir todos"></th>' : ''}<th>Fecha</th><th>Consumo</th><th class="num">Importe</th><th>Estado</th><th>Comprobante / cuenta</th><th></th></tr></thead><tbody id="tb-mov"></tbody></table></div></div>
    ${panelDiferencias(r)}`;
  const P = r.propuestas || {};
  const pintarFilas = () => {
    const ms = r.movimientos.filter(m => filtro === 'todos' || m.estado === filtro);
    const SUG = r.sugerencias || {};
    const elegible = (m) => abierto && (m.estado === 'pendiente' || m.estado === 'sin_comprobante');
    $('#tb-mov').innerHTML = ms.map(m => `<tr data-mov="${m.id}">
      ${abierto ? `<td class="th-sel">${elegible(m) ? `<input type="checkbox" data-msel="${m.id}" aria-label="Elegir">` : ''}</td>` : ''}
      <td class="mono">${fmtF(m.fecha)}</td>
      <td class="td-desc"><span class="desc-linea"><b class="desc-1" title="${esc([m.descripcion, m.cuota ? 'cuota ' + m.cuota : '', m.nota && m.estado !== 'sin_comprobante' ? m.nota : ''].filter(Boolean).join(' · '))}">${esc(m.descripcion)}</b>${m.cuota ? `<span class="chip-cuota">cuota ${esc(m.cuota)}</span>` : ''}</span>${abierto && P[m.id] ? propuestaHtml(m, P[m.id]) : ''}</td>
      <td class="num"><b class="${m.importe < 0 ? 'txt-neg' : ''}">${m.moneda === 'USD' ? 'USD ' + fmtNum.format(m.importe) : $$m(m.importe)}</b></td>
      <td class="td-est"${m.conciliado_por === 'auto' ? ' title="Vinculado automáticamente"' : ''}>${badgeMov(m.estado)}</td>
      <td class="${m.estado === 'sin_comprobante' ? 'td-cuenta' : ''}">${m.estado === 'sin_comprobante' ? celdaCuentaMov(m, SUG[m.id], abierto) : m.comprobante_id ? `<span class="cbte-linea"><a href="#/comprobante/${m.comprobante_id}" title="${esc(`${fmtF(m.cbte_fecha)} · ${$$m(m.cbte_total)}`)}">#${m.comprobante_id} ${esc(m.razon_social_emisor || '')}</a>${(m.extras || []).map(x => `<a class="chip-cuota" href="#/comprobante/${x.id}" title="${esc($$m(x.total))}">+#${x.id}</a>`).join('')}</span>` : '—'}
        ${Math.abs(Number(m.diferencia) || 0) >= 1 ? `<span class="badge ${m.diferencia > 0 ? 'b-acc' : 'b-warn'}" title="Ticket − pagado">${m.diferencia > 0 ? 'Descuento' : 'Pagado de más'} ${$$m(Math.abs(m.diferencia))}</span>` : ''}</td>
      <td><div class="acciones acc-mov">${abierto ? (m.estado === 'pendiente' ? `<button class="btn btn-chico btn-acento" data-subir="${m.id}">${ICO.camara}Cargar</button><button type="button" class="ib ib-mas" data-mas="${m.id}" title="Otras opciones" aria-label="Otras opciones" aria-haspopup="menu">${ICO.mas}</button>
          <div class="menu-mov" data-menu="${m.id}" role="menu" hidden><button role="menuitem" data-vincular="${m.id}">${ICO.link}Vincular con un ticket ya cargado</button><button role="menuitem" data-asiento="${m.id}">${ICO.book}Va por asiento</button><button role="menuitem" data-nolleva="${m.id}">${ICO.x}No lleva comprobante ni asiento</button></div>`
        : (m.tipo === 'consumo' || m.estado === 'sin_comprobante' ? `<button class="btn btn-chico btn-ghost" data-pend="${m.id}">Deshacer</button>` : '')) : ''}</div></td></tr>`).join('') || `<tr><td colspan="${abierto ? 7 : 6}" class="vacio">${filtro === 'pendiente' ? '<span class="grande">Todo conciliado</span>Cada consumo tiene su comprobante o va por asiento.' : 'Nada para mostrar.'}</td></tr>`;
    const recargar = (n) => { r = n; pintarResumen(el, n); };
    // 2026-12-15: los cambios de estado se ven AL INSTANTE; el servidor los guarda por detrás ("liviano": no recalcula todo).
    // Si el servidor rechaza el cambio, se vuelve atrás y se avisa.
    const ctaNom = (v) => (S.cuentasTodas || []).find(c => String(c.codigo_concepto) === String(v))?.denominacion || null;
    const recalcT = () => {
      const t = { consumos: 0, conciliados: 0, pendientes: 0, sin_comprobante: 0, importe_pendiente: 0, importe_consumos: 0 };
      for (const m of r.movimientos) {
        if (m.tipo === 'consumo' && m.estado !== 'no_aplica') { t.consumos++; if (m.moneda === 'ARS') t.importe_consumos += Number(m.importe) || 0; }
        if (m.estado === 'conciliado') t.conciliados++;
        if (m.estado === 'pendiente') { t.pendientes++; if (m.moneda === 'ARS') t.importe_pendiente += Number(m.importe) || 0; }
        if (m.estado === 'sin_comprobante') t.sin_comprobante++;
      }
      r.totales = { ...r.totales, ...t };
    };
    const alInstante = (ids, cambio, enviar, ok) => {
      const set = new Set(ids.map(Number));
      const antes = r.movimientos.filter(m => set.has(m.id)).map(m => ({ ...m }));
      const propAntes = { ...(r.propuestas || {}) };
      for (const m of r.movimientos) if (set.has(m.id)) { Object.assign(m, cambio(m)); if (r.propuestas) delete r.propuestas[m.id]; }
      recalcT(); recargar(r);
      Promise.resolve().then(enviar).catch(e => {
        for (const a of antes) Object.assign(r.movimientos.find(m => m.id === a.id), a);
        r.propuestas = propAntes; recalcT(); recargar(r); toast('No se guardó: ' + e.message, true);
      });
      if (ok) toast(ok);
    };
    const aAsiento = (cuentaFija) => (m) => { const c = cuentaFija ?? m.cuenta ?? SUG[m.id]?.codigo ?? null;
      return { estado: 'sin_comprobante', comprobante_id: null, extras: [], diferencia: null, nota: m.nota || 'Sin comprobante: va por asiento', cuenta: c, cuenta_denominacion: c ? (ctaNom(c) || SUG[m.id]?.denominacion || null) : null }; };
    const aNoLleva = (nota) => () => ({ estado: 'no_aplica', comprobante_id: null, extras: [], diferencia: null, nota });
    const aPendiente = () => ({ estado: 'pendiente', comprobante_id: null, extras: [], diferencia: null, nota: null, razon_social_emisor: null });
    $$('[data-subir]', el).forEach(b => b.onclick = async () => {
      const tipo = await elegirTipoCarga(); if (!tipo) return;
      iniciarCarga(tipo, { medio: 'tc', movimiento_id: Number(b.dataset.subir), alTerminar: async (cid) => { recargar(await api('/api/resumenes/' + R.id)); if (cid) toast(`Cargado como #${cid} y vinculado`); } });
    });
    // Menú "Otras opciones" de cada consumo: flota sobre la tabla (fixed) para que no lo corte el recuadro
    const cerrarMenus = () => $$('.menu-mov', el).forEach(x => { x.hidden = true; });
    $$('[data-mas]', el).forEach(b => b.onclick = (e) => {
      e.stopPropagation();
      const mm = $(`[data-menu="${b.dataset.mas}"]`, el); const abrir = mm.hidden;
      cerrarMenus(); if (!abrir) return;
      mm.hidden = false;
      const rb = b.getBoundingClientRect(), w = mm.offsetWidth, h = mm.offsetHeight;
      mm.style.left = Math.max(8, Math.min(rb.right - w, innerWidth - w - 8)) + 'px';
      mm.style.top = (rb.bottom + 6 + h > innerHeight ? rb.top - h - 6 : rb.bottom + 6) + 'px';
    });
    $$('.menu-mov button', el).forEach(x => x.addEventListener('click', cerrarMenus));
    if (!S.menuMovGlobal) { S.menuMovGlobal = true; document.addEventListener('click', (e) => { if (!e.target.closest('.menu-mov')) $$('.menu-mov').forEach(x => { x.hidden = true; }); }); addEventListener('scroll', () => $$('.menu-mov').forEach(x => { x.hidden = true; }), true); }
    $$('[data-vincular]', el).forEach(b => b.onclick = () => modalVincular(Number(b.dataset.vincular), async (n) => recargar(n)));
    // Propuesta (varios tickets del mismo comercio y día, o descuento): se confirma con un clic
    $$('[data-prop]', el).forEach(b => b.onclick = () => conBoton(b, async () => {
      const p = P[b.dataset.prop];
      recargar(await api('/api/movimientos/' + b.dataset.prop, { method: 'POST', body: { accion: 'vincular', comprobante_ids: p.ids } }));
      toast(p.diferencia ? `Vinculado. Diferencia de ${$$m(Math.abs(p.diferencia))} registrada para el asiento de la tarjeta` : 'Vinculado');
    }));
    // 1.10.0: va por asiento → cuenta contable (con la última usada como sugerencia) y observación para Cata
    // 1.11.0: "Asiento" pasa directo (con la cuenta sugerida, si hay); la cuenta se elige o cambia en la misma fila
    const lote = (ids, accion, extra = {}) => api(`/api/resumenes/${R.id}/asiento-lote`, { method: 'POST', body: { ids, accion, ...extra } });
    const cuentasDe = (ids) => Object.fromEntries(ids.map(i => [i, r.movimientos.find(m => m.id === i)?.cuenta]).filter(([, c]) => c));
    $$('[data-asiento]', el).forEach(b => b.onclick = () => { const id = Number(b.dataset.asiento);
      alInstante([id], aAsiento(null), () => lote([id], 'asiento', { liviano: true, cuentas: cuentasDe([id]) }), 'Va por asiento'); });
    cuentasTodas().then(ctas => {
      const dl = $('#dl-ctas-todas'); if (dl && !dl.options.length) dl.innerHTML = ctas.map(c => `<option value="${c.codigo_concepto}">${esc(c.denominacion)}</option>`).join('');
      const nombre = (v) => ctas.find(c => String(c.codigo_concepto) === String(v).trim())?.denominacion || '';
      $$('[data-mcta]', el).forEach(inp => {
        inp.onfocus = () => { inp.dataset.ant = inp.value; };
        inp.oninput = () => { const d = $(`[data-mden="${inp.dataset.mcta}"]`); if (d) { d.textContent = nombre(inp.value) || (inp.value ? 'No está en el plan' : 'Sin cuenta'); d.title = nombre(inp.value); } };
        inp.onchange = async () => {
          const v = inp.value.trim();
          if (v === (inp.dataset.ant || '')) return;
          if (v && !nombre(v)) { toast(`La cuenta ${v} no está en el plan`, true); inp.value = inp.dataset.ant || ''; inp.oninput(); return; }
          // Se guarda por detrás: la fila ya muestra la cuenta y se puede seguir con la siguiente
          const mv = r.movimientos.find(x => String(x.id) === inp.dataset.mcta); const ant = inp.dataset.ant || '';
          Object.assign(mv, { cuenta: v ? Number(v) : null, cuenta_denominacion: v ? nombre(v) : null }); inp.dataset.ant = v;
          api('/api/movimientos/' + inp.dataset.mcta, { method: 'POST', body: { accion: 'asiento_datos', cuenta: v || null, liviano: true } })
            .catch(e => { toast('No se guardó la cuenta: ' + e.message, true); Object.assign(mv, { cuenta: ant ? Number(ant) : null, cuenta_denominacion: ant ? nombre(ant) : null }); if (inp.isConnected) { inp.value = ant; inp.dataset.ant = ant; inp.oninput(); } });
        };
        inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); const todos = $$('[data-mcta]', el); const sig = todos[todos.indexOf(inp) + 1]; inp.blur(); if (sig) sig.focus(); } };   // Enter: al siguiente
      });
      $$('[data-msug]', el).forEach(b => b.onclick = () => { const i = $(`[data-mcta="${b.dataset.msug}"]`); i.value = b.dataset.cod; i.oninput(); i.onchange(); });
      if ($('#lote-as-cta')) $('#lote-as-cta').oninput = () => { $('#lote-as-den').textContent = nombre($('#lote-as-cta').value); };
    }).catch(() => null);
    $$('[data-mobs]', el).forEach(b => b.onclick = async () => {
      const mv = r.movimientos.find(x => String(x.id) === b.dataset.mobs);
      const v = await pedirTexto({ titulo: 'Observación para contabilidad', ayuda: `${mv.descripcion}: qué se compró o para qué. Se ve en el asiento de la tarjeta. Dejalo vacío para quitarla.`, etiqueta: 'Observación', boton: 'Guardar', minimo: 0, valor: mv.obs || '' });
      if (v === null) return;
      alInstante([mv.id], () => ({ obs: v.trim() || null }), () => api('/api/movimientos/' + mv.id, { method: 'POST', body: { accion: 'asiento_datos', obs: v, liviano: true } }), v.trim() ? 'Observación guardada' : 'Observación quitada');
    });
    // Varios a la vez
    const infoLote = () => { const n = $$('[data-msel]:checked', el).length; $('#lote-as')?.classList.toggle('hidden', !n); if ($('#lote-n')) $('#lote-n').textContent = `${n} ${n === 1 ? 'elegido' : 'elegidos'}`; };
    $$('[data-msel]', el).forEach(c => c.onchange = infoLote);
    if ($('#mov-todos')) $('#mov-todos').onchange = (e) => { $$('[data-msel]', el).forEach(c => { c.checked = e.target.checked; }); infoLote(); };
    const elegidos = () => $$('[data-msel]:checked', el).map(c => Number(c.dataset.msel));
    if ($('#b-lote-as')) $('#b-lote-as').onclick = () => {
      const v = $('#lote-as-cta').value.trim(), ids = elegidos();
      if (v && !ctaNom(v) && (S.cuentasTodas || []).length) return toast(`La cuenta ${v} no está en el plan`, true);
      alInstante(ids, aAsiento(v ? Number(v) : null), () => lote(ids, 'asiento', { liviano: true, ...(v ? { cuenta: v } : { cuentas: cuentasDe(ids) }) }),
        `${ids.length === 1 ? '1 consumo' : ids.length + ' consumos'} por asiento${v ? `, cuenta ${v}` : ''}`);
    };
    if ($('#b-lote-no')) $('#b-lote-no').onclick = async () => { const ids = elegidos(); const nota = await pedirTexto({ titulo: 'No llevan comprobante ni asiento', ayuda: 'Por ejemplo, cuotas de algo que ya se imputó entero con la primera.', etiqueta: 'Motivo', valor: 'Cuota: ya se imputó con la primera', boton: 'Guardar', minimo: 3 });
      if (nota) alInstante(ids, aNoLleva(nota), () => lote(ids, 'no_aplica', { nota, liviano: true }), `${ids.length === 1 ? '1 consumo marcado' : ids.length + ' consumos marcados'} como "no lleva"`); };
    $$('[data-nolleva]', el).forEach(b => b.onclick = async () => { const id = Number(b.dataset.nolleva); const nota = await pedirTexto({ titulo: 'No lleva comprobante ni asiento', ayuda: 'Por ejemplo, una cuota de algo que ya se imputó entero con la primera.', etiqueta: 'Motivo', valor: 'Cuota: ya se imputó con la primera', boton: 'Guardar', minimo: 3 });
      if (nota) alInstante([id], aNoLleva(nota), () => api('/api/movimientos/' + id, { method: 'POST', body: { accion: 'no_aplica', nota, liviano: true } }), 'Marcado como "no lleva"'); });
    $$('[data-pend]', el).forEach(b => b.onclick = () => { const id = Number(b.dataset.pend);
      alInstante([id], aPendiente, () => api('/api/movimientos/' + id, { method: 'POST', body: { accion: 'pendiente', liviano: true } }), 'Deshecho'); });
  };
  $$('#seg-mov button').forEach(b => b.onclick = () => { filtro = b.dataset.f; sessionStorage.setItem('mov_filtro', filtro); $$('#seg-mov button').forEach(x => x.classList.toggle('on', x === b)); pintarFilas(); });
  pintarFilas();
  const bb = (sel, fn) => { const x = $(sel); if (x) x.onclick = () => conBoton(x, fn); };
  bb('#b-conc', async () => { pintarResumen(el, await api(`/api/resumenes/${R.id}/conciliar`, { method: 'POST' })); toast('Cruce actualizado'); });
  bb('#b-cerrar', async () => {
    // 1.11.2: al cerrar, lo que sigue sin ticket pasa solo a "va por asiento" (con la cuenta sugerida donde hay)
    const sug = r.sugerencias || {};
    const sinCta = r.movimientos.filter(m => (m.estado === 'sin_comprobante' && !m.cuenta) || (m.estado === 'pendiente' && !sug[m.id])).length;
    const avisos = [T.pendientes ? `${T.pendientes === 1 ? 'El consumo que sigue' : `Los ${T.pendientes} consumos que siguen`} sin ticket ${T.pendientes === 1 ? 'pasa' : 'pasan'} a "va por asiento". Si alguno no lleva (una cuota, por ejemplo), marcalo antes con "No lleva".` : '',
      sinCta ? `${pl(sinCta, 'consumo por asiento queda', 'consumos por asiento quedan')} sin cuenta contable: la asigna contabilidad.` : ''].filter(Boolean);
    if (avisos.length && !await confirmar(avisos.join('\n\n') + '\n\n¿Cerrar el resumen?', { boton: 'Cerrar resumen' })) return; pintarResumen(el, await api(`/api/resumenes/${R.id}/cerrar`, { method: 'POST' })); });
  bb('#b-reabrir', async () => pintarResumen(el, await api(`/api/resumenes/${R.id}/reabrir`, { method: 'POST' })));
  bb('#b-releer-res', async () => pintarResumen(el, await api(`/api/resumenes/${R.id}/releer`, { method: 'POST', body: { forzar: true } })));
  bb('#b-ver-pdf', async () => { const w = window.open('', '_blank'); const res = await api(`/api/resumenes/${R.id}/archivo`, { raw: true }); const u = URL.createObjectURL(await res.blob()); if (w) w.location = u; else location.href = u; });
  const difs = r.movimientos.filter(m => m.estado === 'conciliado' && Math.abs(Number(m.diferencia) || 0) >= 1);
  const filaDif = (m) => [m.fecha || '', m.descripcion, [m.comprobante_id, ...(m.extras || []).map(x => x.id)].filter(Boolean).map(i => '#' + i).join(' + '), m.razon_social_emisor || '', r2c(Number(m.cbte_total || 0) + (m.extras || []).reduce((a, x) => a + Number(x.total || 0), 0)), r2c(Number(m.cbte_total || 0) + (m.extras || []).reduce((a, x) => a + Number(x.total || 0), 0) - m.diferencia), r2c(m.diferencia), m.diferencia > 0 ? 'Descuentos' : 'Pagado de más'];
  if ($('#b-dif-csv')) $('#b-dif-csv').onclick = () => descargarCsv(`diferencias_resumen_${R.id}_${R.fecha_cierre || ''}.csv`, [
    ['Fecha', 'Consumo', 'Comprobantes', 'Comercio', 'Ticket', 'Pagado', 'Diferencia', 'Cuenta'], ...difs.map(filaDif),
    [], ['', '', '', '', '', 'Descuentos', r2c(r.diferencias.descuentos), ''], ['', '', '', '', '', 'Pagado de más', r2c(-r.diferencias.de_mas), ''], ['', '', '', '', '', 'Neto', r2c(r.diferencias.neto), r.diferencias.neto >= 0 ? 'Descuentos' : 'Pagado de más']]);
  if ($('#b-dif-copiar')) $('#b-dif-copiar').onclick = async () => {
    const txt = [`Diferencias del resumen ${[R.banco, R.tarjeta].filter(Boolean).join(' ')} (cierre ${fmtF(R.fecha_cierre)}):`,
      ...difs.map(m => `· ${fmtF(m.fecha)} ${m.descripcion} — ${[m.comprobante_id, ...(m.extras || []).map(x => x.id)].map(i => '#' + i).join(' + ')} — ${m.diferencia > 0 ? 'descuento' : 'pagado de más'} ${$$m(Math.abs(m.diferencia))}`),
      `Neto: ${$$m(Math.abs(r.diferencias.neto))} a ${r.diferencias.neto >= 0 ? 'descuentos' : 'pagado de más'}.`].join('\n');
    try { await navigator.clipboard.writeText(txt); toast('Copiado'); } catch (e) { toast('No se pudo copiar', true); }
  };
  $('#b-csv-res').onclick = () => descargarCsv(`resumen_${R.id}_${R.fecha_cierre || ''}.csv`, [
    ['Fecha', 'Descripción', 'Cuota', 'Moneda', 'Importe', 'Tipo', 'Estado', 'Comprobante', 'Comercio', 'Nota'],
    ...r.movimientos.map(m => [m.fecha || '', m.descripcion, m.cuota || '', m.moneda, String(m.importe).replace('.', ','), m.tipo, (EST_MOV[m.estado] || [m.estado])[0], m.comprobante_id || '', m.razon_social_emisor || '', m.nota || '']),
  ]);
}

const r2c = (n) => String(Math.round(Number(n) * 100) / 100).replace('.', ',');
function propuestaHtml(m, p) {
  const tickets = p.tickets.map(t => $$m(t.total)).join(' + ');
  const que = p.tipo === 'descuento' ? `Ticket #${p.ids[0]} de ${esc(p.tickets[0].comercio || '')} por ${$$m(p.ticket)}`
    : `${p.ids.length} tickets de ${esc(p.tickets[0].comercio || 'el mismo comercio')} del ${fmtF(p.tickets[0].fecha)} (${tickets})`;
  const dif = p.diferencia ? ` · <b>descuento ${$$m(p.diferencia)}</b>` : '';
  return `<div class="prop-mov"><span><b>Propuesta:</b> ${que}${dif}</span><button class="btn btn-chico btn-acento" data-prop="${m.id}">Vincular</button></div>`;
}
function panelDiferencias(r) {
  const D = r.diferencias;
  if (!D || !D.cantidad) return '';
  const filas = r.movimientos.filter(m => m.estado === 'conciliado' && Math.abs(Number(m.diferencia) || 0) >= 1);
  return `<h3 class="dif-t">Diferencias ticket − pagado</h3>
    <div class="panel"><div class="panel-pad" style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between">
      <p style="margin:0 0 6px">Consumos con ticket donde la tarjeta cobró otra cosa: el gasto se cargó por el ticket y la diferencia se ajusta en el asiento de la tarjeta. Al cerrar el resumen se incluyen automáticamente en el asiento de la tarjeta: lo pagado de menos va a Descuentos obtenidos y lo pagado de más, a la cuenta de Pagado de más.</p>
      <p style="margin:0">Diferencia neta del resumen: <b>${$$m(Math.abs(D.neto))}</b> a <b>${D.neto >= 0 ? 'descuentos' : 'pagado de más'}</b>
        <span class="muted">(descuentos ${$$m(D.descuentos)}${D.de_mas ? ` − pagado de más ${$$m(D.de_mas)}` : ''})</span></p>
      <span class="acciones"><button class="btn btn-chico" id="b-dif-copiar">Copiar</button><button class="btn btn-chico" id="b-dif-csv">Excel</button></span></div>
      <div class="tabla-wrap"><table><thead><tr><th>Fecha</th><th>Consumo</th><th>Comprobantes</th><th class="num">Ticket</th><th class="num">Pagado</th><th class="num">Diferencia</th><th>Va a</th></tr></thead><tbody>
      ${filas.map(m => { const t = Number(m.cbte_total || 0) + (m.extras || []).reduce((a, x) => a + Number(x.total || 0), 0); return `<tr><td class="mono">${fmtF(m.fecha)}</td><td>${esc(m.descripcion)}</td>
        <td>${[m.comprobante_id, ...(m.extras || []).map(x => x.id)].map(i => `<a href="#/comprobante/${i}">#${i}</a>`).join(' + ')}</td>
        <td class="num">${$$m(t)}</td><td class="num">${$$m(t - m.diferencia)}</td><td class="num"><b class="${m.diferencia > 0 ? 'txt-pos' : 'txt-neg'}">${$$m(m.diferencia)}</b></td><td>${m.diferencia > 0 ? 'Descuentos' : 'Pagado de más'}</td></tr>`; }).join('')}
      </tbody></table></div></div>`;
}

function elegirTipoCarga() {
  return new Promise((resolve) => {
    let listo = false;
    modal(`<h2>Cargar el comprobante de este consumo</h2><div class="medios"><button class="medio" data-t="foto">${ICO.camara}<b>Escanear ticket</b><small>Con la cámara</small></button><button class="medio" data-t="pdf">${ICO.upload}<b>Subir archivo</b><small>PDF o foto</small></button></div>`, {
      alMontar: (el, cerrar) => {
        $$('[data-t]', el).forEach(b => b.onclick = () => { listo = true; cerrar(); resolve(b.dataset.t); });
        const obs = new MutationObserver(() => { if ($('#modal').hidden) { obs.disconnect(); if (!listo) resolve(null); } });
        obs.observe($('#modal'), { attributes: true });
      },
    });
  });
}

async function modalVincular(movId, alTerminar) {
  const r = await api(`/api/movimientos/${movId}/candidatos`);
  const m = r.movimiento;
  const cuota = String(m.cuota || '').match(/(\d+)\s*\/\s*(\d+)/);
  const pagado = Math.abs(m.importe) * (cuota ? Number(cuota[2]) : 1);
  const usd = m.moneda === 'USD';
  const plata = (n) => usd ? 'USD ' + fmtNum.format(n) : $$m(n);
  modal(`<h2>Vincular comprobante</h2><p class="muted">Consumo: <b>${esc(m.descripcion)}</b> · ${fmtF(m.fecha)} · ${plata(m.importe)}${cuota ? ` (cuota ${esc(m.cuota)}: compra de ${plata(pagado)})` : ''}</p>
    <p class="ayuda" style="margin-top:-6px">Si el comercio hizo la factura en varios tickets, tildá todos. Si se pagó menos que el ticket (cupón), vinculalo igual: la diferencia se registra para el asiento de la tarjeta.</p>
    <input id="q-vinc" placeholder="Filtrar por comercio o importe" style="margin-bottom:10px">
    <div class="tabla-wrap tabla-scroll" style="max-height:46vh"><table><tbody id="tb-vinc">${r.candidatos.map(c => `<tr class="click" data-c="${c.id}" data-total="${Number(c.total) || 0}" data-txt="${esc((nombreProv(c) + ' ' + c.total).toLowerCase())}"><td><input type="checkbox" aria-label="Elegir"></td><td>${badgeMedio(c.medio_pago)}</td><td><b>${esc(nombreProv(c))}</b><small class="sub-celda">#${c.id} · ${badgeEstado(c.estado)}</small></td><td class="mono">${fmtF(c.fecha_emision)}</td><td class="num"><b>${$$m(c.total)}</b></td></tr>`).join('') || '<tr><td class="vacio">No hay comprobantes sin vincular.</td></tr>'}</tbody></table></div>
    <div class="vinc-pie"><span id="vinc-suma" class="muted">Elegí uno o más tickets.</span><button class="btn btn-acento" id="b-vinc" disabled>Vincular</button></div>`, {
    ancho: true,
    alMontar: (el, cerrar) => {
      $('#q-vinc', el).oninput = (e) => { const q = e.target.value.toLowerCase(); $$('#tb-vinc tr[data-c]', el).forEach(tr => tr.classList.toggle('hidden', !tr.dataset.txt.includes(q))); };
      const sel = [];
      const pintar = () => {
        const ticket = sel.reduce((a, id) => a + Number($(`tr[data-c="${id}"]`, el).dataset.total), 0);
        const dif = Math.round((ticket - pagado) * 100) / 100;
        $('#b-vinc', el).disabled = !sel.length;
        $('#b-vinc', el).textContent = sel.length > 1 ? `Vincular ${sel.length} tickets` : 'Vincular';
        $('#vinc-suma', el).innerHTML = !sel.length ? 'Elegí uno o más tickets.' : `Ticket${sel.length > 1 ? 's' : ''} ${$$m(ticket)} · pagado ${plata(pagado)} · ${Math.abs(dif) < 1 ? '<b class="txt-pos">coincide</b>'
          : dif > 0 ? `<b class="${dif <= ticket * 0.10 ? 'txt-pos' : 'txt-alerta'}">descuento ${$$m(dif)}</b>${dif > ticket * 0.10 ? ' (más del 10%: revisalo)' : ''}` : `<b class="txt-alerta">se pagó ${$$m(-dif)} de más</b>`}`;
      };
      $$('tr[data-c]', el).forEach(tr => tr.onclick = (e) => {
        const cb = $('input', tr); if (e.target !== cb) cb.checked = !cb.checked;
        const id = Number(tr.dataset.c), k = sel.indexOf(id);
        if (cb.checked && k < 0) sel.push(id); if (!cb.checked && k >= 0) sel.splice(k, 1);
        tr.classList.toggle('sel', cb.checked); pintar();
      });
      $('#b-vinc', el).onclick = () => conBoton($('#b-vinc', el), async () => {
        const n = await api('/api/movimientos/' + movId, { method: 'POST', body: { accion: 'vincular', comprobante_ids: sel } });
        cerrar(); toast('Vinculado'); alTerminar(n);
      });
    },
  });
}

// ---------------------------------------------------------------------------
//  Configuración (admin)
// ---------------------------------------------------------------------------
async function vistaAdmin(el) {
  if (!puede('admin')) throw new Error('Necesitás rol admin.');
  el.innerHTML = `<div class="encabezado"><div><h1>Configuración</h1><p>Conexiones, plan de cuentas, ajustes, inteligencia artificial y auditoría.</p></div></div>
    <div class="panel"><div class="tabs" id="atabs">${['Salud', 'Cuentas', 'Ajustes', 'IA', 'Auditoría'].map((t, i) => `<button data-t="${i}">${t}</button>`).join('')}</div><div id="acont" class="panel-pad"></div></div>`;
  const tabs = [adminSalud, adminCuentas, adminConfig, adminIA, adminAuditoria];
  const ir = async (i) => {
    try { sessionStorage.setItem('cfg_tab', String(i)); } catch { /* sin storage */ }
    $$('#atabs button').forEach(b => b.classList.toggle('activo', b.dataset.t === String(i)));
    $('#acont').innerHTML = '<span class="cargando"></span>';
    try { await tabs[i]($('#acont')); } catch (e) { $('#acont').innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
  };
  $$('#atabs button').forEach(b => b.onclick = () => ir(Number(b.dataset.t)));
  let t0 = 0; try { t0 = Number(sessionStorage.getItem('cfg_tab')) || 0; } catch { /* sin storage */ }
  ir(tabs[t0] ? t0 : 0);
}
// ---------------------------------------------------------------------------
//  Estado de la lectura automática (worker gemini-luccianos) — mismo bloque en las tres apps
//  g = respuesta de /salud de gemini-luccianos para esta app; extras = [[título, valor], ...]
// ---------------------------------------------------------------------------
const SG_ICO = {
  ok: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  pausa: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  mal: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/></svg>',
};
const SG_ESTADOS = {
  disponible: ['ok', 'Disponible'], cuota_diaria_agotada: ['mal', 'Cuota diaria agotada'], sin_cuota_gratuita: ['pausa', 'Sin cuota gratuita'],
  en_pausa_por_minuto: ['pausa', 'En pausa (cuota por minuto)'], enfermo: ['pausa', 'En pausa por fallas'], no_disponible: ['mal', 'Ya no existe'],
  sin_credito: ['mal', 'Sin crédito o facturación'],
};
const SG_CATEGORIAS = {
  cuota_minuto: 'Cuota por minuto', cuota_dia: 'Cuota diaria agotada', sin_acceso_gratis: 'Sin cuota gratuita', sobrecarga: 'Saturado',
  error_servidor: 'Error del servicio (500)', sin_credito: 'Sin crédito o facturación', tope_mensual: 'Tope mensual alcanzado', config_temperatura: 'Configuración no aceptada', timeout: 'No respondió a tiempo', red: 'Sin conexión', sin_tiempo: 'Se acabó el tiempo',
  modelo_inexistente: 'Modelo inexistente', sin_modelos: 'Sin modelos disponibles', archivo_invalido: 'Archivo ilegible', archivo_grande: 'Archivo muy grande',
  bloqueo_seguridad: 'Bloqueo de seguridad', respuesta_cortada: 'Respuesta cortada', json_invalido: 'JSON inválido', respuesta_invalida: 'Respuesta inválida',
  respuesta_vacia: 'Respuesta vacía', clave_invalida: 'Clave inválida', region_no_soportada: 'Región no habilitada', solicitud_invalida: 'Solicitud inválida',
  config_thinking: 'Configuración no aceptada', config_esquema: 'Configuración no aceptada',
};
function htmlSaludGemini(g, extras = []) {
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fecha = (s) => { const d = new Date(String(s || '').replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(String(s)) ? '' : 'Z')); return isNaN(d) ? e(s) : d.toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }); };
  const tono = { ok: 'color:#2e7d32;background:rgba(46,125,50,.10)', pausa: 'color:#9a6a12;background:rgba(179,121,31,.12)', mal: 'color:#b3261e;background:rgba(179,38,30,.10)' };
  const chip = (t, txt) => `<span style="display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:600;white-space:nowrap;${tono[t]}">${SG_ICO[t]}${e(txt)}</span>`;
  const caja = 'border:1px solid rgba(127,127,127,.22);border-radius:12px;padding:14px 16px;margin:0 0 12px';
  const th = 'text-align:left;font-size:12px;font-weight:600;opacity:.65;padding:6px 8px;border-bottom:1px solid rgba(127,127,127,.22)';
  const td = 'padding:7px 8px;border-bottom:1px solid rgba(127,127,127,.12);vertical-align:top';
  if (!g || g.error) return `<div style="${caja}"><b>Lectura automática</b><p style="margin:6px 0 0">${chip('mal', 'Sin conexión')} ${e(g?.error || 'El servicio de lectura no respondió.')}</p></div>`;
  const filas = (lista) => (lista || []).map(m => {
    const [t, txt] = SG_ESTADOS[m.estado] || ['pausa', m.estado];
    return `<tr><td style="${td};font-family:ui-monospace,monospace;font-size:12.5px">${e(m.modelo)}</td><td style="${td}">${e(m.familia)}</td>
      <td style="${td}">${chip(t, txt)}${m.hasta_ar ? `<div style="font-size:12px;opacity:.7;margin-top:3px">hasta ${e(m.hasta_ar)}</div>` : ''}${m.ultimo_error && m.estado === 'enfermo' ? `<div style="font-size:12px;opacity:.7">${e(SG_CATEGORIAS[m.ultimo_error] || m.ultimo_error)}</div>` : ''}</td>
      <td style="${td};text-align:right;font-variant-numeric:tabular-nums">${m.llamadas_hoy}${m.limite_dia ? ` <span style="opacity:.6">/ ${m.limite_dia}</span>` : ''}</td>
      <td style="${td};text-align:right;font-variant-numeric:tabular-nums">${m.errores_hoy}</td></tr>`;
  }).join('');
  const disponibles = (g.cadena_rapido || []).filter(m => m.estado === 'disponible').length;
  const estadoGeneral = !g.clave_cargada ? chip('mal', 'Falta la clave') : disponibles ? chip('ok', `${disponibles} de ${(g.cadena_rapido || []).length} modelos disponibles`) : chip('mal', 'Ningún modelo disponible ahora');
  const dato = (t, v) => `<div style="min-width:120px"><div style="font-size:12px;opacity:.65">${e(t)}</div><div style="font-size:18px;font-weight:700;font-variant-numeric:tabular-nums">${v}</div></div>`;
  const usd = (n) => n == null ? '—' : 'USD ' + Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const p = g.pago || {};
  const nombresApp = { efectivo: 'Facturas efectivo', viaticos: 'Viáticos', facturas: 'Facturas de proveedores' };
  const bloqueGasto = !p.activo ? '' : (() => {
    const pct = Math.min(100, Number(p.porcentaje) || 0);
    const t = pct >= 100 ? 'mal' : pct >= 80 ? 'pausa' : 'ok';
    const txt = pct >= 100 ? 'Tope alcanzado: hasta el día 1 se lee con el respaldo gratuito y todo va a revisión' : pct >= 80 ? 'Cerca del tope' : 'Dentro del tope';
    const color = { ok: '#2e7d32', pausa: '#b3791f', mal: '#b3261e' }[t];
    return `<div style="${caja}">
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;justify-content:space-between"><b style="font-size:15px">Gasto del mes en lectura paga</b>${chip(t, txt)}</div>
      <div style="height:8px;border-radius:99px;background:rgba(127,127,127,.18);margin:12px 0 4px;overflow:hidden"><div style="height:100%;width:${pct}%;background:${color}"></div></div>
      <div style="display:flex;flex-wrap:wrap;gap:22px;margin-top:10px">
        ${dato('Gastado este mes (todas las apps)', usd(p.gastado_usd))}${dato('Tope mensual', usd(p.tope_usd))}${dato('Usado', (Number(p.porcentaje) || 0).toLocaleString('es-AR') + ' %')}
        ${dato('Proyección a fin de mes', usd(p.proyeccion_usd))}${dato('Costo promedio por lectura', p.costo_promedio_usd == null ? '—' : 'USD ' + Number(p.costo_promedio_usd).toLocaleString('es-AR', { maximumFractionDigits: 4 }))}${dato('Esta app', usd(p.gasto_app_usd))}
      </div>
      ${(p.por_app || []).length ? `<p style="font-size:12.5px;opacity:.75;margin:10px 0 0">Por app: ${p.por_app.map(x => `${e(nombresApp[x.app] || x.app)} ${usd(x.usd)}`).join(' · ')}${(p.por_modelo || []).length ? ` — Por modelo: ${p.por_modelo.map(x => `${e(x.modelo)} ${usd(x.usd)}`).join(' · ')}` : ''}</p>` : ''}
      <p style="font-size:12px;opacity:.65;margin:8px 0 0">Mes calendario (se reinicia el día 1). Precios cargados al ${p.precios_al ? e(String(p.precios_al).split('-').reverse().join('/')) : '—'}: si Google o Anthropic los cambian, se actualizan en la tabla de precios. ${p.claude ? '' : 'Falta la clave de Claude. '}${p.gemini ? '' : 'Falta la clave paga de Gemini.'}</p>
    </div>`;
  })();
  return `${bloqueGasto}<div style="${caja}">
      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;justify-content:space-between"><b style="font-size:15px">Lectura automática${p.activo ? ' (pago)' : ' (Gemini)'}</b>${estadoGeneral}</div>
      <div style="display:flex;flex-wrap:wrap;gap:22px;margin-top:12px">
        ${dato('Llamadas a la IA hoy', g.hoy?.llamadas ?? 0)}${dato('Errores hoy', g.hoy?.errores ?? 0)}${dato('Tasa de error 24 h', (g.tasa_error_24h ?? 0).toLocaleString('es-AR') + ' %')}
        ${dato('Tokens hoy', Number(g.hoy?.tokens ?? 0).toLocaleString('es-AR'))}${extras.map(([t, v]) => dato(t, e(v))).join('')}
      </div>
      <p style="font-size:12.5px;opacity:.7;margin:10px 0 0">${p.activo ? 'Orden: Claude, después Gemini pago y, si los dos fallan, el respaldo gratuito de Cloudflare.' : `La cuota gratuita se renueva todos los días a las ${e(g.reinicio_cuota_ar || '—')} (hora argentina). Lista de modelos actualizada ${g.modelos_at ? fecha(g.modelos_at).replace(/\.$/, '') : '—'}.`}${g.version ? ` Servicio v${e(g.version)}.` : ''}</p>
      ${g.modelos_error ? `<p style="font-size:13px;margin:8px 0 0">${chip('mal', 'Aviso')} ${e(g.modelos_error)}</p>` : ''}
    </div>
    <div style="${caja}"><b>Modelos en uso, en el orden en que se prueban</b>
      <div style="overflow-x:auto;margin-top:8px"><table style="width:100%;border-collapse:collapse;font-size:13.5px"><thead><tr><th style="${th}">Modelo</th><th style="${th}">Familia</th><th style="${th}">Estado</th><th style="${th};text-align:right">Llamadas hoy</th><th style="${th};text-align:right">Errores hoy</th></tr></thead>
      <tbody>${filas(g.cadena_rapido) || `<tr><td colspan="5" style="${td}">Sin modelos.</td></tr>`}</tbody></table></div>
      <p style="font-size:12px;opacity:.65;margin:8px 0 0">Cada reintento cuenta como una llamada.${(g.cadena_rapido || []).some(m => m.limite_dia) ? ' El número después de la barra es el límite diario de Google: lo informa recién cuando se alcanza por primera vez.' : ''}</p></div>
    <div style="${caja}"><b>Últimos errores</b>
      ${(g.ultimos_errores || []).length ? `<div style="overflow-x:auto;margin-top:8px"><table style="width:100%;border-collapse:collapse;font-size:13px"><thead><tr><th style="${th}">Fecha</th><th style="${th}">Archivo</th><th style="${th}">Modelo</th><th style="${th}">Qué pasó</th></tr></thead><tbody>
        ${g.ultimos_errores.map(x => `<tr><td style="${td};white-space:nowrap">${fecha(x.fecha)}</td><td style="${td}">${e(x.archivo || '—')}</td><td style="${td};font-family:ui-monospace,monospace;font-size:12px;white-space:nowrap">${e(x.modelo || '—')}${x.http ? `<div style="opacity:.6">HTTP ${x.http}</div>` : ''}</td>
          <td style="${td}"><b>${e(SG_CATEGORIAS[x.categoria] || x.categoria)}</b><div style="opacity:.8">${e(x.mensaje || '')}</div></td></tr>`).join('')}
      </tbody></table></div>` : '<p style="margin:6px 0 0;opacity:.7">Sin errores registrados.</p>'}</div>`;
}

async function adminSalud(el) {
  const s = await api('/api/salud');
  const arcaOn = s.arca_cert && s.arca_modo !== 'off';
  const probar = (k) => `<button class="btn btn-chico" data-probar="${k}">Probar</button>`;
  el.innerHTML = saludHtml([
    { titulo: 'Conexiones', filas: [
      { ok: s.shares, t: 'Shares', det: 'Carga de los gastos', accion: probar('shares') },
      { ok: s.drive, t: 'Google Drive', det: 'Guardado de las fotos de los tickets', accion: probar('drive') },
      { ok: s.gemini, t: 'Lectura con IA', det: `${s.cola_lectura?.pendientes ?? 0} en cola · gasto y modelos en la pestaña IA`, accion: `${probar('gemini')}<button class="btn btn-chico" data-ir-ia>Ver IA</button>` },
      { ok: arcaOn, txtNo: 'Apagado', t: 'ARCA', det: arcaOn ? `Constatación de CAE ${s.arca_modo === 'produccion' ? 'en producción' : esc(s.arca_modo)}` : 'Opcional: no se constata el CAE', accion: arcaOn ? probar('arca') : '' },
    ] },
    { titulo: 'Datos', filas: [
      { ok: s.cuentas > 0, t: 'Plan de cuentas', det: `${s.cuentas} cuentas` },
      { ok: true, t: 'Comercios conocidos', det: `${s.comercios} (la app recuerda su cuenta)` },
    ] },
  ], `Versión ${esc(s.version)}`);
  $$('[data-probar]', el).forEach(b => b.onclick = () => conBoton(b, async () => { const r = await api('/api/probar/' + b.dataset.probar, { method: 'POST' }); toast(r.mensaje); }));
  $$('[data-ir-ia]', el).forEach(b => b.onclick = () => $('#atabs button[data-t="3"]')?.click());
}
// Pestaña IA: lo que gasta esta app y todas, mes a mes, y los modelos (bloque común iaHtml)
async function adminIA(el) {
  const s = await api('/api/salud');
  el.innerHTML = iaHtml(s.gemini_salud, { extras: [['En cola de lectura', String(s.cola_lectura?.pendientes ?? 0)], ['Leyéndose ahora', String(s.cola_lectura?.leyendo ?? 0)]] }); iaConectar(el);
}
async function adminCuentas(el) {
  const r = await api('/api/cuentas?todas=1');
  el.innerHTML = `<div class="acciones" style="margin-bottom:12px"><button class="btn btn-negro" id="b-sync">Sincronizar desde Shares</button><input id="qc" placeholder="Filtrar…" style="max-width:240px"></div>
    <p class="small muted">${r.cuentas.length} cuentas. Las tildadas aparecen como concepto de gasto y la IA las usa para sugerir.</p>
    <div class="tabla-wrap tabla-scroll" style="max-height:60vh"><table><thead><tr><th>Usar</th><th>Código</th><th>Denominación</th></tr></thead><tbody id="tbc">
    ${r.cuentas.map(c => `<tr data-txt="${esc((c.codigo_concepto + ' ' + c.denominacion).toLowerCase())}"><td><input type="checkbox" data-cta="${c.codigo_concepto}" ${c.usable_gasto ? 'checked' : ''}></td><td class="mono">${c.codigo_concepto}</td><td>${esc(c.denominacion)}</td></tr>`).join('')}</tbody></table></div>`;
  $('#qc', el).oninput = (e) => { const q = e.target.value.toLowerCase(); $$('#tbc tr', el).forEach(tr => tr.classList.toggle('hidden', !tr.dataset.txt.includes(q))); };
  $$('[data-cta]', el).forEach(c => c.onchange = () => api('/api/cuentas/' + c.dataset.cta, { method: 'PUT', body: { usable_gasto: c.checked } }).then(() => { S.cuentas = null; }).catch(e => toast(e.message, true)));
  $('#b-sync', el).onclick = () => conBoton($('#b-sync', el), async () => { const x = await api('/api/cuentas/sincronizar', { method: 'POST' }); toast(`${x.cantidad} cuentas sincronizadas`); S.cuentas = null; S.cuentasTodas = null; adminCuentas(el); });
}
const DIAS_SEMANA = [];
const CFG_UI = [
  { t: 'Envío a Shares', ico: 'send', items: [
    { k: 'shares_envio_habilitado', tipo: 'switch', t: 'Enviar comprobantes a Shares', d: 'Apagado es el modo prueba: la app lee y controla todo, pero no carga nada en Shares.',
      si: 'Activado: "Enviar a Shares" carga los comprobantes de verdad', no: 'Apagado: modo prueba',
      confirmarSi: '¿Habilitar el envío real a Shares?', confirmarNo: '¿Apagar el envío a Shares?' },
    { k: 'fecha_contable', tipo: 'opciones', t: 'Fecha contable en Shares', d: 'Con qué fecha se registra el comprobante.', ops: [['emision', 'Del comprobante'], ['carga', 'De carga']] },
  ] },
  { t: 'Controles', ico: 'shield', items: [
    { k: 'tolerancia_total', tipo: 'numero', t: 'Diferencia aceptada en el total', d: 'Si neto + IVA + percepciones no da el total por más que esto, va a revisión.', pre: '$', step: 0.01 },
    { k: 'dias_antiguedad_aviso', tipo: 'numero', t: 'Aviso por comprobante viejo', d: 'Los comprobantes de hace más días que esto muestran un aviso.', suf: 'días', step: 1 },
    { k: 'arca_bloqueante', tipo: 'switch', t: 'Exigir la constatación de ARCA', d: 'Solo para facturas con CAE y si ARCA está conectado.' },
  ] },
  { t: 'Tiempo ahorrado', ico: 'clock', items: [
    { k: 'minutos_ahorrados_comprobante', tipo: 'numero', t: 'Minutos que ahorra cada comprobante', d: 'Lo que se tardaba en cargarlo a mano en Shares menos lo que lleva con la app. Se usa para el contador del Inicio.', suf: 'min', step: 0.5 },
  ] },
  { t: 'Conciliación de la tarjeta', ico: 'tarjeta', items: [
    { k: 'dias_conciliacion', tipo: 'numero', t: 'Margen de días para cruzar', d: 'Días de diferencia aceptados entre la fecha del consumo y la del comprobante.', suf: 'días', step: 1 },
  ] },
];

// ---------------------------------------------------------------------------
//  Guía
// ---------------------------------------------------------------------------
async function vistaGuia(el) {
  el.innerHTML = `<div class="encabezado"><div><h1>Guía de uso</h1><p>Cómo cargar, revisar, enviar y conciliar.</p></div></div>
    <div class="dos"><div class="panel panel-pad guia-txt">
      <h2 style="margin-bottom:10px">Cargar un comprobante</h2>
      <p><b>1. Elegí cómo se pagó.</b> Tarjeta corporativa o efectivo: define a qué proveedor va en Shares (2186 o 0).</p>
      <p><b>2. Ticket:</b> tocá "Escanear ticket", sacale la foto, ajustá las 4 esquinas y "Procesar". <b>Factura:</b> "Subir factura" y elegí el PDF (podés subir varios juntos).</p>
      <p><b>3. Se lee automáticamente.</b> La IA saca comercio, CUIT, fecha, número, IVA y total. Si todo cierra y la cuenta es conocida, queda <b>Listo para Shares</b>; si falta algo, va a <b>Para revisar</b> con lo que hay que completar.</p>
      <p><b>4. Elegí el concepto de gasto.</b> La primera vez de cada comercio la elegís (o confirmás la que sugiere la IA); después la app la recuerda.</p>
    </div><div class="panel panel-pad guia-txt">
      <h2 style="margin-bottom:10px">Resumen de la tarjeta</h2>
      <p><b>1.</b> En "Resúmenes y conciliación" subí el PDF del resumen.</p>
      <p><b>2.</b> La app lista cada consumo y lo cruza solo con los comprobantes de tarjeta por importe y fecha.</p>
      <p><b>3.</b> En "Faltan comprobantes" quedan los que no tienen factura: cargala desde ahí mismo ("Cargar"), vinculá una ya cargada o marcala "Asiento" si no tiene factura.</p>
      <p><b>Varios tickets o descuento.</b> Si el comercio hizo la factura en varios tickets (mismo comercio y día), o se pagó menos que el ticket por un cupón, la app lo propone en el consumo: revisalo y tocá <b>Vincular</b>. A mano, en "Vincular" podés tildar varios tickets. El gasto va por lo que dice cada ticket; la diferencia queda en "Diferencias ticket − pagado", neteada (si se pagó menos, a descuentos; si se pagó más, a pagado de más), y se incluye en el asiento de la tarjeta al cerrar el resumen.</p>
      <p><b>4.</b> Intereses, sellos y percepciones del banco se marcan automáticamente como "Va por asiento". Las cuotas 2 en adelante no se cruzan (la factura va con la primera).</p>
      <p class="muted">Cuando no quede nada pendiente, cerrá el resumen.</p>
    </div></div>`;
}

// Si algo explota en el celu, que se vea en pantalla en vez de quedar en silencio
window.addEventListener('error', (e) => { if (e?.message && !/ResizeObserver/.test(e.message)) toast('Error: ' + e.message, true); });
window.addEventListener('unhandledrejection', (e) => { const m = e?.reason?.message || String(e?.reason || ''); if (m) toast('Error: ' + m, true); });

// ---------------------------------------------------------------------------
//  Ordenar cualquier tabla tocando el título de la columna (en toda la app).
//  Un toque: de mayor a menor (fechas e importes) o A→Z (texto). Otro toque: al revés.
//  Detecta solo si la columna es fecha, importe/número o texto. Se recuerda por pantalla.
// ---------------------------------------------------------------------------
const ORDEN = {
  // Una sola columna ordenada por tabla (la última que se tocó), recordada por pantalla
  clave: (th) => `orden:${location.hash.split('?')[0]}:${[...th.closest('table').querySelectorAll('thead th')].map(h => h.textContent.trim()).join('|')}`,
  valor(td) {
    if (!td) return { t: 'x', v: '' };
    if (td.dataset.orden != null) { const n = Number(td.dataset.orden); return isNaN(n) ? { t: 's', v: td.dataset.orden } : { t: 'n', v: n }; }
    // En celdas con avatar + nombre (proveedor) se usa el nombre, no las iniciales
    const base = td.querySelector('.prov b, b') || td;
    const txt = (base.innerText || base.textContent || '').trim().split('\n')[0].trim();
    let m = txt.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
    if (m) { const a = m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : '0000'; return { t: 'n', v: Number(a + m[2].padStart(2, '0') + m[1].padStart(2, '0')) }; }
    m = txt.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return { t: 'n', v: Number(m[1] + m[2] + m[3]) };
    m = txt.replace(/\s/g, '').match(/^(-)?(?:US\$|U\$S|USD|DOL|EUR|\$)?(-)?([\d.]+(?:,\d+)?)(\s*[MK])?/i);
    if (m && /\d/.test(m[3]) && !/^\d{11}$/.test(m[3]) && !/^\d{2}-\d{8}-\d$/.test(txt)) {
      let v = Number(m[3].replace(/\./g, '').replace(',', '.'));
      if (/M/i.test(m[4] || '')) v *= 1e6; else if (/K/i.test(m[4] || '')) v *= 1e3;
      if (m[1] || m[2]) v = -v;
      if (isFinite(v)) return { t: 'n', v };
    }
    return { t: 's', v: txt.toLowerCase() };
  },
  aplicar(th, dir) {
    const tabla = th.closest('table'); const tb = tabla && tabla.tBodies[0]; if (!tb) return;
    const i = [...th.parentElement.children].indexOf(th);
    const filas = [...tb.rows].filter(r => r.cells.length > 1);
    if (filas.length < 2) return;
    const vals = filas.map(r => ({ r, k: ORDEN.valor(r.cells[i]) }));
    const num = vals.filter(x => x.k.t === 'n').length >= vals.filter(x => x.k.t === 's' && x.k.v).length;
    vals.sort((a, b) => {
      let c;
      if (num) c = (a.k.t === 'n' ? a.k.v : -Infinity) - (b.k.t === 'n' ? b.k.v : -Infinity);
      else c = String(a.k.v).localeCompare(String(b.k.v), 'es', { numeric: true });
      return dir === 'asc' ? c : -c;
    });
    vals.forEach(x => tb.appendChild(x.r));
    tabla.querySelectorAll('thead th').forEach(h => h.removeAttribute('data-dir'));
    th.dataset.dir = dir;
  },
  // Primer toque: fechas/importes de mayor a menor; texto de la A a la Z
  primero(th) {
    const tb = th.closest('table')?.tBodies[0]; if (!tb) return 'desc';
    const i = [...th.parentElement.children].indexOf(th);
    const ks = [...tb.rows].slice(0, 15).map(r => ORDEN.valor(r.cells[i]));
    return ks.filter(k => k.t === 'n').length >= ks.filter(k => k.t === 's' && k.v).length ? 'desc' : 'asc';
  },
  // No se ordenan las tablas agrupadas (filas de grupo con colspan): se desarmarían los grupos
  ordenable: (th) => th && th.closest('thead') && !th.querySelector('input,button,select') && th.textContent.trim() && th.closest('table')?.tBodies[0] && !th.closest('table').querySelector('tbody tr.grupo-prov, tbody td[colspan]:not(.vacio)') && !th.closest('table').classList.contains('sin-orden'),
};
document.addEventListener('click', (e) => {
  const th = e.target.closest('th');
  if (!ORDEN.ordenable(th) || e.target.closest('input,button,select,a')) return;
  const dir = th.dataset.dir ? (th.dataset.dir === 'asc' ? 'desc' : 'asc') : ORDEN.primero(th);
  ORDEN.aplicar(th, dir);
  try { sessionStorage.setItem(ORDEN.clave(th), JSON.stringify({ i: [...th.parentElement.children].indexOf(th), dir })); } catch { }
});
// Las tablas que se dibujan de nuevo vuelven a quedar con el orden elegido
new MutationObserver(() => {
  clearTimeout(ORDEN._t);
  ORDEN._t = setTimeout(() => {
    document.querySelectorAll('table thead th').forEach(th => { if (ORDEN.ordenable(th)) th.classList.add('ordenable'); });
    document.querySelectorAll('table thead tr').forEach(tr => {
      const th0 = tr.querySelector('th.ordenable'); if (!th0) return;
      let g = null; try { g = JSON.parse(sessionStorage.getItem(ORDEN.clave(th0)) || 'null'); } catch { }
      const th = g && tr.children[g.i];
      if (th && ORDEN.ordenable(th) && th.dataset.dir !== g.dir) ORDEN.aplicar(th, g.dir);
    });
  }, 60);
}).observe(document.documentElement, { childList: true, subtree: true });

/* Marco común de Herramientas: botón negro "‹ Herramientas" arriba de la barra lateral y la ruta
   "Herramientas / Gastos / …" en la barra de arriba. No aparece para quien usa una sola app (operativos). */
(function marcoHerramientas() {
  try { if (localStorage.getItem('herr_portal') === '0') return; } catch (e) { /* sin storage */ }
  document.head.insertAdjacentHTML('beforeend', `<style id="herr-marco">
    .herr-volver { display: flex !important; align-items: center; gap: 9px; margin: 0 0 14px; padding: 10px 12px !important; border-radius: 12px !important; background: #15140f !important; color: #fff !important; text-decoration: none !important; font: 600 14px/1.1 'Instrument Sans', system-ui, sans-serif !important; box-shadow: none !important; }
    .herr-volver:hover { background: #2c2a22 !important; }
    .herr-volver svg { width: 16px !important; height: 16px !important; flex: none; color: #fff !important; }
    .herr-volver b { flex: 1; font-weight: 600; }
    .herr-ruta { display: inline-flex; align-items: center; gap: 8px; font-weight: 500; }
    .herr-ruta a { color: inherit; opacity: .6; text-decoration: none; }
    .herr-ruta a:hover { opacity: 1; text-decoration: underline; }
    .herr-ruta i { font-style: normal; opacity: .45; }
    
  </style>`);
  const FLECHA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>';
  const GRILLA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
  const poner = () => {
    document.querySelectorAll('aside.side').forEach(s => {
      if (s.querySelector('.herr-volver')) return;
      const br = s.querySelector(':scope > .brand, :scope > .v-brand');
      (br || s).insertAdjacentHTML(br ? 'afterend' : 'afterbegin', `<a class="herr-volver" href="https://herramientas.luccianos.com.ar" title="Volver a Herramientas">${FLECHA}<b>Herramientas</b>${GRILLA}</a>`);
    });
    document.querySelectorAll('header.top .crumbs').forEach(c => {
      if (!c.querySelector('.herr-ruta')) c.insertAdjacentHTML('afterbegin', `<span class="herr-ruta"><a href="https://herramientas.luccianos.com.ar">Herramientas</a><i>/</i><span>Gastos</span><i>/</i></span> `);
    });
  };
  new MutationObserver(poner).observe(document.documentElement, { childList: true, subtree: true });
  poner();
})();

/* ---- Aviso de versión nueva (igual en todas las herramientas): si mientras la app está abierta se publica una
   versión nueva, aparece abajo "Hay una versión nueva" con el botón Actualizar. Se revisa cada 3 minutos y al volver a la pestaña (pidiendo index.html con una marca, para saltear la copia guardada de GitHub Pages). ---- */
(function avisoVersionNueva() {
  const APP = 'Gastos', MODO = 'v', BUILD = '';   // BUILD = nombre de la versión de esta copia (el mismo que CACHE en sw.js)
  let mostrado = false, base = null;
  // 2026-12-17: se saca la marca "act" de la dirección después de actualizar (queda prolija)
  try { const u = new URL(location.href); if (u.searchParams.has('act')) { u.searchParams.delete('act'); history.replaceState(history.state, '', u.pathname + u.search + u.hash); } } catch (e) { /* nada */ }
  async function hayNueva() {
    if (MODO === 'v') {
      const s = document.querySelector('script[src*="app.js"]');
      const actual = s && (s.getAttribute('src').match(/[?&]v=([^&]+)/) || [])[1];
      if (!actual) return false;
      const html = await (await fetch('index.html?_v=' + Date.now(), { cache: 'no-store' })).text();
      const nueva = (html.match(/app\.js\?v=([^"'&]+)/) || [])[1];
      return !!nueva && nueva !== actual;
    }
    if (MODO === 'sw') {
      const txt = await (await fetch('sw.js?_v=' + Date.now(), { cache: 'no-store' })).text();
      const nombre = (txt.match(/CACHE\s*=\s*["']([^"']+)["']/) || [])[1];
      // si ya se intentó actualizar a esa versión en esta pestaña, no se insiste (evita avisos repetidos)
      let ya = null; try { ya = sessionStorage.getItem('herr_v_intento'); } catch (e) { /* sin storage */ }
      return !!nombre && nombre !== BUILD && nombre !== ya;
    }
    const html = await (await fetch(location.pathname + '?_v=' + Date.now(), { cache: 'no-store' })).text();
    if (base === null) { base = html; return false; }
    return html !== base;
  }
  async function actualizar(b) {
    b.disabled = true; b.textContent = 'Actualizando…';
    if (MODO === 'sw') { try { const t = await (await fetch('sw.js?_v=' + Date.now(), { cache: 'no-store' })).text(); sessionStorage.setItem('herr_v_intento', (t.match(/CACHE\s*=\s*["']([^"']+)["']/) || [])[1] || ''); } catch (e) { /* nada */ } }
    try {
      if (navigator.serviceWorker) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
      if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k);
    } catch (e) { /* igual se recarga */ }
    // 2026-12-17: se recarga con una marca en la dirección para que GitHub Pages no devuelva la copia vieja que guarda hasta 10 min
    try { const u = new URL(location.href); u.searchParams.set('act', Date.now()); location.replace(u.toString()); } catch (e) { location.reload(); }
  }
  function mostrar() {
    if (mostrado) return; mostrado = true;
    document.head.insertAdjacentHTML('beforeend', `<style id="herr-version">
      .herr-version { position: fixed; left: 50%; bottom: calc(18px + env(safe-area-inset-bottom, 0px)); transform: translateX(-50%); z-index: 9999;
        display: flex; align-items: center; gap: 14px; padding: 10px 10px 10px 18px; border-radius: 999px; background: #15140f; color: #fff;
        font: 500 14px/1.2 'Instrument Sans', system-ui, sans-serif; box-shadow: 0 14px 34px rgba(21,20,15,.25); animation: herr-v-in .35s cubic-bezier(.16,1,.3,1); max-width: calc(100vw - 24px); }
      .herr-version b { font-weight: 600; }
      .herr-version button { border: 0; border-radius: 999px; padding: 9px 16px; background: #A8C686; color: #1d2f0d; font: 700 13.5px 'Instrument Sans', system-ui, sans-serif; cursor: pointer; white-space: nowrap; }
      .herr-version button:hover { background: #b9d59a; }
      @keyframes herr-v-in { from { opacity: 0; transform: translate(-50%, 12px); } }
      @media (max-width: 860px) { .herr-version { bottom: calc(86px + env(safe-area-inset-bottom, 0px)); } }
    </style>`);
    const d = document.createElement('div');
    d.className = 'herr-version'; d.setAttribute('role', 'status');
    d.innerHTML = `<span><b>Hay una versión nueva</b> de ${APP}</span><button type="button">Actualizar</button>`;
    d.querySelector('button').onclick = (e) => actualizar(e.currentTarget);
    document.body.appendChild(d);
  }
  // El botón de actualizar de arriba también trae la versión nueva si la hay (nadie tiene que saber Ctrl+F5)
  document.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('#b-actualizar, #v-refrescar');
    if (b) hayNueva().then(n => { if (n) actualizar(document.createElement('button')); }).catch(() => null);
  }, true);
  const revisar = () => { if (!mostrado && navigator.onLine !== false) hayNueva().then(n => { if (n) mostrar(); }).catch(() => null); };
  setTimeout(revisar, 4000);
  setInterval(revisar, 3 * 60e3);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') revisar(); });
})();

// ===========================================================================
//  Configuración → Salud e IA — BLOQUE COMÚN (igual en todas las apps; copiar tal cual)
//  saludHtml(bloques, pie): bloques = [{ titulo, filas: [{ ok, t, det, accion, err }] }]
//  iaHtml(g, { extras, porSociedad }): g = respuesta de /salud de gemini-luccianos para esta app
// ===========================================================================
function cfgEstilos() {
  if (document.getElementById('cfg-comun')) return;
  document.head.insertAdjacentHTML('beforeend', `<style id="cfg-comun">
  .cfg { --c-line: var(--line, #e5e3de); --c-mut: var(--muted, var(--mute, var(--ink-soft, #6c6a62))); --c-txt: var(--text, var(--ink, #1c1b16));
    --c-ok: var(--pos, #1f7a45); --c-okbg: var(--pos-bg, #e6f2ea); --c-neg: var(--neg, #b42318);
    --c-warn: var(--warn, #a15c07); --c-warnbg: var(--warn-bg, #fdf1dc); --c-s2: var(--surface-2, var(--paper-2, #f0efeb)); --c-s: var(--surface, var(--white, #fff));
    color: var(--c-txt); }
  .cfg-t { font-size: 11.5px; font-weight: 700; letter-spacing: .6px; text-transform: uppercase; color: var(--c-mut); margin: 22px 0 6px; }
  .cfg-t:first-child { margin-top: 2px; }
  .cfg-f { display: grid; grid-template-columns: 88px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 11px 4px; border-top: 1px solid var(--c-line); }
  .cfg-f:first-of-type { border-top: 0; }
  .cfg-f b { font-weight: 600; }
  .cfg-d { font-size: 12.5px; color: var(--c-mut); margin-top: 1px; }
  .cfg-e { font-size: 12.5px; color: var(--c-neg); margin-top: 3px; }
  .cfg-a { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; }
  .cfg-b { display: inline-flex; align-items: center; gap: 5px; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; justify-self: start; white-space: nowrap; }
  .cfg-b::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
  .cfg-b.ok { color: var(--c-ok); background: var(--c-okbg); }
  .cfg-b.no { color: var(--c-warn); background: var(--c-warnbg); }
  .cfg-pie { font-size: 12px; color: var(--c-mut); margin-top: 14px; }
  .cfg-k { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }
  .cfg-k > div { border: 1px solid var(--c-line); border-radius: 12px; padding: 12px 14px; background: var(--c-s); }
  .cfg-k small { display: block; font-size: 11px; font-weight: 700; letter-spacing: .5px; text-transform: uppercase; color: var(--c-mut); }
  .cfg-k strong { display: block; font-size: 22px; font-weight: 700; margin: 4px 0 2px; font-variant-numeric: tabular-nums; }
  .cfg-k span { font-size: 12px; color: var(--c-mut); }
  .cfg-tw { overflow-x: auto; border: 1px solid var(--c-line); border-radius: 12px; }
  .cfg-tb { width: 100%; border-collapse: collapse; font-size: 13px; }
  .cfg-tb th { text-align: left; font-size: 11px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase; color: var(--c-mut); background: var(--c-s2); padding: 8px 10px; white-space: nowrap; }
  .cfg-tb td { padding: 9px 10px; border-top: 1px solid var(--c-line); vertical-align: top; }
  .cfg-tb .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cfg-tb tr.esta td { background: color-mix(in srgb, var(--c-okbg) 55%, transparent); }
  .cfg-tb tr.tot td { font-weight: 700; }
  .cfg-tb small { display: block; color: var(--c-mut); font-size: 11.5px; }
  .cfg-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; }
  .cfg-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--line, #e5e3de); margin: 0 0 16px; }
  .cfg-tabs button { border: 0; background: none; padding: 9px 12px; font: inherit; font-weight: 600; font-size: 14px; color: var(--muted, var(--ink-soft, #6c6a62)); cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -1px; }
  .cfg-tabs button.on { color: var(--text, var(--ink, #1c1b16)); border-bottom-color: var(--accent, #4f7a28); }
  .ia-c { border: 1px solid var(--c-line); border-radius: 12px; background: var(--c-s); overflow: hidden; }
  .ia-f { display: grid; grid-template-columns: 46px minmax(0, 1fr) auto 92px 52px; gap: 16px; align-items: center; padding: 16px 18px; border-top: 1px solid var(--c-line); }
  .ia-f:first-child { border-top: 0; }
  .ia-l { width: 46px; height: 46px; border-radius: 12px; border: 1px solid var(--c-line); background: #fff; color: #1c1b16; display: grid; place-items: center; overflow: hidden; transition: opacity .18s; }
  .ia-l > * { grid-area: 1 / 1; } .ia-l b { font-size: 19px; font-weight: 700; } .ia-l b[hidden] { display: none; } .ia-l img { width: 30px; height: 30px; object-fit: contain; }
  .ia-n { min-width: 0; } .ia-n b { display: block; font-size: 17px; font-weight: 700; line-height: 1.3; } .ia-n small { display: block; font-size: 13px; color: var(--c-mut); }
  .ia-u { text-align: right; } .ia-u b { display: block; font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums; } .ia-u small { font-size: 12px; color: var(--c-mut); white-space: nowrap; }
  .ia-f.off .ia-l { opacity: .4; } .ia-f.off .ia-n b { color: var(--c-mut); }
  .cfg-b.off { color: var(--c-mut); background: var(--c-s2); }
  .ia-s { position: relative; width: 52px; height: 30px; min-height: 0; padding: 0; border: 0; border-radius: 999px; background: var(--line-strong, #cfccc4); cursor: pointer; transition: background .18s; }
  .ia-s::before { content: ''; position: absolute; width: 24px; height: 24px; left: 3px; top: 3px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, .28); transition: transform .18s; }
  .ia-s[aria-checked="true"] { background: var(--accent, #4f7a28); } .ia-s[aria-checked="true"]::before { transform: translateX(22px); }
  .ia-s:focus-visible { outline: 2px solid var(--accent, #4f7a28); outline-offset: 2px; }
  .ia-m { margin: 10px 2px 0; font-size: 13px; color: var(--c-mut); } .ia-m.mal { color: var(--c-neg); }
  @media (max-width: 640px) { .ia-f { grid-template-columns: 40px minmax(0, 1fr) auto; gap: 10px 12px; padding: 14px; } .ia-l { width: 40px; height: 40px; } .ia-s { grid-column: 3; grid-row: 1; justify-self: end; } .ia-f .cfg-b { grid-column: 2; } .ia-u { grid-column: 3; display: flex; gap: 5px; align-items: baseline; } .ia-u b { font-size: 14px; } }
  @media (max-width: 640px) { .cfg-f { grid-template-columns: 80px minmax(0, 1fr); } .cfg-a { grid-column: 2; justify-content: flex-start; } }
  </style>`);
}
const cfgEsc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Salud: bloques cortos, una línea por conexión o dato. det/err pueden traer HTML armado por la app (ya escapado).
function saludHtml(bloques, pie = '') {
  cfgEstilos();
  return `<div class="cfg">${bloques.filter(b => b && b.filas.some(Boolean)).map(b => `<div class="cfg-t">${cfgEsc(b.titulo)}</div>
    ${b.filas.filter(Boolean).map(f => `<div class="cfg-f"><span class="cfg-b ${f.ok ? 'ok' : 'no'}">${f.ok ? 'OK' : (f.txtNo || 'Falta')}</span>
      <div><b>${cfgEsc(f.t)}</b>${f.det ? `<div class="cfg-d">${f.det}</div>` : ''}${f.err ? `<div class="cfg-e">${f.err}</div>` : ''}</div><div class="cfg-a">${f.accion || ''}</div></div>`).join('')}`).join('')}
    ${pie ? `<div class="cfg-pie">${pie}</div>` : ''}</div>`;
}
const cfgUSD = (v) => 'USD ' + (Number(v) || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CFG_MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const cfgMes = (m) => { const [y, mm] = String(m).split('-'); return `${CFG_MES[Number(mm) - 1] || mm} ${String(y).slice(2)}`; };
// ---- Interruptor de Claude y Gemini (bloque común; gemini-luccianos 1.7.0). Uno solo para todas las apps. ----
// iaProvHtml(ps) lo dibuja; iaConectar(el) lo activa y trae el estado al día (otra app pudo haberlo cambiado).
const IA_LOGOS = 'https://herramientas.luccianos.com.ar/img/ia-';   // ia-claude.png e ia-gemini.png; si no están, se ve la inicial
function iaProvHtml(ps, aviso = '') {
  if (!ps || !ps.length) return '<p class="cfg-d">Consultando…</p>';
  const c = ps.find(x => x.id === 'claude'), g = ps.find(x => x.id === 'gemini'), on = (x) => !!x && x.activo;
  const PROB = { sin_credito: 'Sin crédito', clave_invalida: 'Clave inválida', pausa: 'En pausa por fallas' };
  const chip = (x) => {
    if (!x.activo) return ['Apagado', 'off'];
    if (x.problema) return [PROB[x.problema] || 'Con problemas', 'no'];
    if (x.id === 'claude') return [on(g) ? 'Principal' : 'Lee todo', 'ok'];
    return !on(c) ? ['Lee todo', 'ok'] : c.problema ? ['Leyendo ahora', 'ok'] : ['Si falla Claude', 'off'];
  };
  const fila = (x) => { const [t, k] = chip(x); return `<div class="ia-f${x.activo ? '' : ' off'}">
      <span class="ia-l"><b>${cfgEsc(x.nombre[0])}</b><img src="${IA_LOGOS}${cfgEsc(x.id)}.png" alt="" onload="this.previousElementSibling.hidden=true" onerror="this.remove()"></span>
      <span class="ia-n"><b>${cfgEsc(x.nombre)}</b><small>${cfgEsc(x.modelo_nombre || 'El más nuevo disponible')}</small></span>
      <span class="cfg-b ${k}">${t}</span>
      <span class="ia-u"><b>${Number(x.lecturas_hoy || 0).toLocaleString('es-AR')}</b><small>lecturas hoy</small></span>
      <button type="button" class="ia-s" role="switch" data-ia="${cfgEsc(x.id)}" aria-checked="${x.activo ? 'true' : 'false'}" aria-label="Usar ${cfgEsc(x.nombre)}"></button></div>`; };
  const quien = (x) => { if (!x || !x.cambiado_at) return ''; const d = new Date(x.cambiado_at.replace(' ', 'T') + 'Z'); const f = d.toLocaleDateString('es-AR', { day: 'numeric', month: 'long' }); return x.por ? ` A ${x.nombre} lo apagó ${x.por} el ${f}.` : ` ${x.nombre} está apagado desde el ${f}.`; };
  const txt = aviso || (on(c) && on(g) ? 'Lee Claude. Si falla o se queda sin crédito, sigue Gemini.' : on(c) ? 'Lee solo Claude.' + quien(g) : 'Lee solo Gemini. A Claude no se lo llama hasta que se vuelva a prender.' + quien(c));
  return `<div class="ia-c">${ps.map(fila).join('')}</div><p class="ia-m${aviso ? ' mal' : ''}" aria-live="polite" aria-atomic="true">${cfgEsc(txt)}${aviso ? '' : ' El cambio vale para todas las apps.'}</p>`;
}
let iaCola = Promise.resolve(), iaTurno = 0;
function iaConectar(el) {
  const caja = el.querySelector('[data-ia-prov]'); if (!caja) return;
  let ps = null; try { ps = JSON.parse(caja.dataset.iaProv || 'null'); } catch (e) { ps = null; }
  const pintar = (aviso) => { const f = caja.contains(document.activeElement) ? document.activeElement.dataset?.ia : null; caja.innerHTML = iaProvHtml(ps, aviso); if (f) caja.querySelector(`[data-ia="${f}"]`)?.focus(); };
  const t0 = iaTurno;
  api('/api/ia/proveedor').then(r => { if (r.proveedores && t0 === iaTurno && JSON.stringify(r.proveedores) !== JSON.stringify(ps)) { ps = r.proveedores; pintar(); } else if (!ps) { caja.innerHTML = '<p class="cfg-e">No se pudo consultar el estado.</p>'; } })
    .catch(e => { if (!ps) caja.innerHTML = `<p class="cfg-e">${cfgEsc(e.message)}</p>`; });
  caja.onclick = (e) => {
    const b = e.target.closest('[data-ia]'); if (!b || !ps) return;
    const x = ps.find(p => p.id === b.dataset.ia), otro = ps.find(p => p.id !== b.dataset.ia), activo = !x.activo;
    if (!activo && !(otro && otro.activo)) { pintar(otro ? `Tiene que quedar uno prendido. Para apagar ${x.nombre}, primero hay que prender ${otro.nombre}.` : 'Tiene que quedar uno prendido.'); return; }
    // Se ve en el acto y se guarda por detrás; si no se pudo guardar, vuelve a como estaba
    const antes = ps, turno = ++iaTurno;
    ps = ps.map(p => p.id === x.id ? { ...p, activo, problema: null, por: null, cambiado_at: null } : p); pintar();
    iaCola = iaCola.then(() => api('/api/ia/proveedor', { method: 'POST', body: { proveedor: x.id, activo } }))
      .then(r => { if (turno === iaTurno && r.proveedores) { ps = r.proveedores; pintar(); } })
      .catch(err => { if (turno === iaTurno) { ps = antes; pintar('No se guardó el cambio. ' + err.message); } });
  };
}
// Pestaña IA: qué IA se usa y lo que gasta esta app y todas, mes a mes (todo sale de gemini-luccianos)
function iaHtml(g, { extras = [], porSociedad = null } = {}) {
  cfgEstilos();
  if (!g) return '<div class="cfg"><p class="cfg-d">Esta app no está conectada al servicio de lectura con IA.</p></div>';
  if (g.error) return `<div class="cfg"><p class="cfg-e">${cfgEsc(g.error)}</p></div>`;
  const p = g.pago || {};
  const hoy = new Date();
  // Desde noviembre 2026 (cuando arrancó el gasto en IA) hasta este mes; como mucho los últimos 6
  const IA_DESDE = '2026-11';
  const meses = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - 5 + i, 1)).toISOString().slice(0, 7)).filter(m => m >= IA_DESDE);
  const apps = new Map();
  for (const h of p.historial || []) {
    const a = apps.get(h.app) || (apps.set(h.app, { nombre: h.app, esta: !!h.es_esta, meses: {} }), apps.get(h.app));
    a.esta = a.esta || !!h.es_esta; a.meses[h.mes] = h;
  }
  const filasApps = [...apps.values()].sort((a, b) => (b.esta - a.esta) || ((b.meses[p.mes]?.usd || 0) - (a.meses[p.mes]?.usd || 0)));
  // Por sociedad: siempre (igual en todas las apps). Si la app no la manda, es toda de Argentina.
  const estaApp = [...apps.values()].find(a => a.esta);
  if (!porSociedad) porSociedad = [{ nombre: 'Argentina', meses: estaApp ? estaApp.meses : {} }];
  const tabla = (titulo, nombreCol, filas) => {
    if (!filas.length) return '';
    const tm = (m) => filas.reduce((s, f) => s + (Number(f.meses[m]?.usd) || 0), 0);
    return `<div class="cfg-t">${cfgEsc(titulo)}</div><div class="cfg-tw"><table class="cfg-tb"><thead><tr><th>${cfgEsc(nombreCol)}</th>${meses.map(m => `<th class="n">${cfgMes(m)}</th>`).join('')}</tr></thead><tbody>
      ${filas.map(f => `<tr class="${f.esta ? 'esta' : ''}"><td><b>${cfgEsc(f.nombre)}</b>${f.esta ? '<small>esta app</small>' : ''}</td>${meses.map(m => `<td class="n">${f.meses[m] ? cfgUSD(f.meses[m].usd) : '<span style="color:var(--c-mut)">—</span>'}</td>`).join('')}</tr>`).join('')}
      ${filas.length > 1 ? `<tr class="tot"><td>Total</td>${meses.map(m => `<td class="n">${filas.some(f => f.meses[m]) ? cfgUSD(tm(m)) : '<span style="color:var(--c-mut)">—</span>'}</td>`).join('')}</tr>` : ''}</tbody></table></div>`;
  };
  return `<div class="cfg">
    <div class="cfg-k">
      <div><small>Esta app este mes</small><strong>${cfgUSD(p.gasto_app_usd)}</strong><span>${cfgEsc(p.app_nombre || '')}</span></div>
      <div><small>Todas las apps</small><strong>${cfgUSD(p.gastado_usd)}</strong><span>${p.proyeccion_usd != null ? 'proyección del mes ' + cfgUSD(p.proyeccion_usd) : 'en el mes'}</span></div>
      <div><small>Tope mensual</small><strong>${p.tope_usd != null ? cfgUSD(p.tope_usd) : '—'}</strong><span>${p.porcentaje != null ? `usado ${p.porcentaje}%` : 'entre todas las apps'}</span></div>
      <div><small>Costo por lectura</small><strong>${p.costo_promedio_usd != null ? cfgUSD(p.costo_promedio_usd) : '—'}</strong><span>promedio del mes</span></div>
    </div>
    <div class="cfg-t">Lectura automática de comprobantes</div>
    <div data-ia-prov="${cfgEsc(JSON.stringify(g.proveedores || null))}">${iaProvHtml(g.proveedores)}</div>
    ${tabla('Esta app, por sociedad', 'Sociedad', porSociedad) || '<div class="cfg-t">Esta app, por sociedad</div><p class="cfg-d">Todavía sin gasto registrado.</p>'}
    ${tabla('Todas las apps, mes a mes', 'App', filasApps)}
    <div class="cfg-pie">${extras.filter(Boolean).map(([k, v]) => `${cfgEsc(k)}: <b>${cfgEsc(v)}</b>`).join(' · ')}${extras.length ? '<br>' : ''}En dólares, como cobra el servicio. El tope es compartido entre todas las apps.</div>
  </div>`;
}

/* ==== Celular (2026-12-09, igual en todas las apps): en el celu cada tabla pasa a tarjetas. Esto le pone a cada
   celda el nombre de su columna (data-l) para que se lea "Columna ... valor". En la compu no cambia nada. ==== */
(function () {
  const celu = window.matchMedia('(max-width: 700px)');
  function etiquetar() {
    if (!celu.matches) return;
    document.querySelectorAll('table:not(.no-tarjeta):not(.tcelu)').forEach(t => {
      if (t.closest('.no-tarjeta, svg')) return;
      if (!t.tBodies.length || !t.offsetWidth) return;
      // Solo las que no entran: una tabla angosta que ya cabe en el celu queda como tabla
      const caja = t.parentElement;
      if (t.offsetWidth <= Math.min(caja ? caja.clientWidth : innerWidth, document.documentElement.clientWidth) + 2) return;
      t.classList.add('tcelu');
    });
    document.querySelectorAll('table.tcelu').forEach(t => {
      const cab = t.tHead && t.tHead.rows.length ? t.tHead.rows[t.tHead.rows.length - 1] : null;
      if (!cab) { t.querySelectorAll('td:not([data-l])').forEach(td => td.setAttribute('data-l', '')); return; }   // sin encabezado: cada celda en su renglón, sin nombre
      const nombres = [];
      for (const th of cab.cells) { const n = (th.textContent || '').replace(/[↑↓↕▲▼]/g, '').trim(); for (let i = 0; i < (th.colSpan || 1); i++) nombres.push(n); }
      for (const tb of [...t.tBodies, ...(t.tFoot ? [t.tFoot] : [])]) for (const tr of tb.rows) {
        let i = 0;
        for (const td of tr.cells) { if (!td.hasAttribute('data-l')) td.setAttribute('data-l', td.colSpan > 1 ? '' : (nombres[i] || '')); i += td.colSpan || 1; }
      }
    });
  }
  let pend = 0;
  const mo = new MutationObserver(() => { if (!pend) pend = requestAnimationFrame(() => { pend = 0; etiquetar(); }); });
  const arrancar = () => { etiquetar(); mo.observe(document.body, { childList: true, subtree: true }); };
  if (document.body) arrancar(); else document.addEventListener('DOMContentLoaded', arrancar);
  celu.addEventListener?.('change', etiquetar);
})();
