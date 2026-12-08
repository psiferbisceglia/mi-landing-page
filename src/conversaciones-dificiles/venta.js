/* Lo común de la venta de los productos de Fer (página de venta y gracias). Fede, 8/12/2026.
   Copia de cómo lo hace Fede Cocina (ventas/ESTUDIO-FC-BCM.md, secciones 1.6, 1.7, 2.1, 2.5 y 7), portado al panel de Fer:
   el precio lo decide siempre el servidor (admin.psiferbisceglia.com); acá solo se muestra.
   - API: https://admin.psiferbisceglia.com; si la página corre en localhost, http://localhost:8787; ?api= la pisa (queda en la pestaña).
   - Visitante: un id al azar en localStorage (pf_visitante), para contar personas y no recargas en el embudo.
   - Atribución: utm_*, gclid, fbclid y el dominio de referencia, guardados 30 días (pf_atribucion; gana lo último que trajo algo).
   - País: ?cc=XX en la URL (queda 30 días en pf_cc); si no, lo decide el servidor por la IP. */
(function () {
  'use strict';
  var PRODUCTO = 'conversaciones-dificiles';
  var DIA = 86400000;
  var q = new URLSearchParams(location.search);

  function leer(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function guardar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* modo privado */ } }

  // ---- base de la API
  var api = q.get('api');
  try {
    if (api) sessionStorage.setItem('pf_api', api);
    else api = sessionStorage.getItem('pf_api');
  } catch (e) { /* sin sessionStorage */ }
  if (!api) api = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) ? 'http://localhost:8787' : 'https://admin.psiferbisceglia.com';
  api = api.replace(/\/+$/, '');

  // ---- visitante al azar
  function nuevoId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var a = new Uint8Array(16);
    (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach(function (_, i) { a[i] = Math.random() * 256; });
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  var visitante = leer('pf_visitante');
  if (typeof visitante !== 'string' || !/^[\w-]{8,64}$/.test(visitante)) { visitante = nuevoId(); guardar('pf_visitante', visitante); }

  // ---- país (?cc=XX, 30 días)
  var cc = (q.get('cc') || '').toUpperCase();
  if (/^[A-Z]{2}$/.test(cc)) guardar('pf_cc', { cc: cc, t: Date.now() });
  else {
    var g = leer('pf_cc');
    cc = g && g.cc && Date.now() - g.t < 30 * DIA ? g.cc : '';
  }

  // ---- atribución (30 días; gana lo último que trajo algo)
  var CLAVES = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'gclid', 'fbclid'];
  var nueva = {};
  var trajo = false;
  CLAVES.forEach(function (k) { var v = q.get(k); if (v) { nueva[k] = v.slice(0, 200); trajo = true; } });
  var ref = '';
  try { if (document.referrer) { var h = new URL(document.referrer).hostname; if (h && h !== location.hostname) ref = h; } } catch (e) { /* referrer raro */ }
  if (ref) { nueva.referrer = ref; trajo = true; }
  var atrib = leer('pf_atribucion');
  if (trajo) { atrib = { datos: nueva, t: Date.now() }; guardar('pf_atribucion', atrib); }
  var atribucion = atrib && atrib.datos && Date.now() - atrib.t < 30 * DIA ? atrib.datos : {};

  // ---- email: igual que lo acepta la API (FC, lib/email.ts: el 24-nov un mail con punto final pasaba en la web y la API daba 422)
  var INVISIBLES = /[​-‍⁠﻿  ]/g;
  function limpiarEmail(crudo) {
    return String(crudo || '').normalize('NFC').replace(INVISIBLES, '').trim().replace(/^mailto:/i, '')
      .replace(/^<+|>+$/g, '').replace(/[.,;:]+$/, '').trim();
  }
  var LOCAL = /^[^\s@",;:<>()[\]\\]+$/;
  var ETIQUETA = /^[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?$/u;
  var FINAL = /^(?:\p{L}{2,}|xn--[a-z0-9-]+)$/iu;
  function emailValido(mail) {
    if (!mail || mail.length > 190) return false;
    var arroba = mail.indexOf('@');
    if (arroba < 1 || mail.lastIndexOf('@') !== arroba) return false;
    var local = mail.slice(0, arroba), dominio = mail.slice(arroba + 1);
    if (!LOCAL.test(local) || local.charAt(0) === '.' || local.slice(-1) === '.' || local.indexOf('..') >= 0) return false;
    var partes = dominio.split('.');
    return partes.length >= 2 && partes.every(function (p) { return ETIQUETA.test(p); }) && FINAL.test(partes[partes.length - 1]);
  }

  // ---- precio: «US$ 29», «$ 29.900». Sin decimales si es entero o la moneda no los usa.
  var SIN_DECIMALES = ['ARS', 'CLP', 'COP', 'PYG', 'JPY', 'KRW', 'VND', 'CRC'];
  function formatoPrecio(monto, moneda, locale, decimales) {
    var d = SIN_DECIMALES.indexOf(moneda) >= 0 || monto % 1 === 0 ? 0 : (Number.isInteger(decimales) && decimales >= 0 ? decimales : 2);
    try {
      return new Intl.NumberFormat(locale || 'es-AR', { style: 'currency', currency: moneda, minimumFractionDigits: d, maximumFractionDigits: d }).format(monto);
    } catch (e) {
      try { return new Intl.NumberFormat('es-AR', { style: 'currency', currency: moneda, minimumFractionDigits: d, maximumFractionDigits: d }).format(monto); }
      catch (e2) { return moneda + ' ' + monto; }
    }
  }

  // ---- pedidos a la API
  function pedir(ruta, cuerpo, opciones) {
    opciones = opciones || {};
    var init = cuerpo === undefined ? { method: 'GET' } : {
      method: 'POST', headers: { 'Content-Type': opciones.texto ? 'text/plain' : 'application/json' },
      body: JSON.stringify(cuerpo), keepalive: !!opciones.keepalive
    };
    return fetch(api + ruta, init).then(function (r) {
      return r.text().then(function (t) {
        var d = null;
        try { d = t ? JSON.parse(t) : null; } catch (e) { d = null; }
        return { status: r.status, ok: r.ok, datos: d || {} };
      });
    });
  }
  // sin esperar respuesta y sin romper nada si falla. Va como text/plain: sin consulta previa de CORS, así keepalive
  // llega aunque la página se cierre o se vaya al pago (el servidor lee el JSON del cuerpo igual).
  function avisar(ruta, cuerpo) {
    try { pedir(ruta, cuerpo, { keepalive: true, texto: true }).catch(function () { }); } catch (e) { /* nada */ }
  }

  // ---- embudo propio: una vez por paso y por carga de página (el servidor cuenta una por persona, paso y día)
  var mandados = {};
  function evento(nombre, paisActual) {
    if (mandados[nombre]) return;
    mandados[nombre] = true;
    avisar('/api/publico/evento', {
      producto: PRODUCTO, visitante: visitante, evento: nombre, cc: paisActual || cc, ruta: location.pathname,
      fuente: atribucion.utm_source || atribucion.referrer || '', medio: atribucion.utm_medium || '',
      campania: atribucion.utm_campaign || '', anuncio: atribucion.utm_content || ''
    });
  }

  window.PFVenta = {
    PRODUCTO: PRODUCTO, api: api, visitante: visitante, cc: cc, atribucion: function () {
      return {
        utm_source: atribucion.utm_source || '', utm_medium: atribucion.utm_medium || '', utm_campaign: atribucion.utm_campaign || '',
        utm_content: atribucion.utm_content || '', utm_term: atribucion.utm_term || '', gclid: atribucion.gclid || '',
        fbclid: atribucion.fbclid || '', referrer: atribucion.referrer || ''
      };
    },
    limpiarEmail: limpiarEmail, emailValido: emailValido, formatoPrecio: formatoPrecio,
    pedir: pedir, avisar: avisar, evento: evento, leer: leer, guardar: guardar
  };
})();
