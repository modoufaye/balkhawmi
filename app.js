'use strict';
/* =========================================================
   Omar Chantiers — PWA de gestion pour maçon
   Données stockées localement sur l'appareil (IndexedDB).
   ========================================================= */

const APP_VERSION = '1.0.0';

/* ---------- Utilitaires ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const num = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : 0; };
const fmtNum = (n) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(num(n));
const money = (n) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(Math.round(num(n))) + ' ' + state.settings.devise;
const moneyCompact = (n) => {
  const v = Math.round(num(n));
  if (Math.abs(v) < 1e6) return money(v);
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(v / 1e6) + ' M ' + state.settings.devise;
};
const fmtDate = (d) => { if (!d) return '—'; const [y, m, j] = d.split('-'); return `${j}/${m}/${y}`; };
const sumMontant = (arr) => arr.reduce((a, p) => a + num(p.montant), 0);
const byDateDesc = (arr) => [...arr].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function nombreEnLettres(n) {
  n = Math.round(Math.abs(n));
  if (n === 0) return 'zéro';
  const u = ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
  const t = ['', 'dix', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'];
  const sous100 = (x) => {
    if (x < 20) return u[x];
    const d = Math.floor(x / 10), r = x % 10;
    if (d === 7 || d === 9) return t[d] + (d === 7 && r === 1 ? ' et ' : '-') + u[10 + r];
    if (d === 8) return r ? 'quatre-vingt-' + u[r] : 'quatre-vingts';
    return t[d] + (r === 1 ? ' et un' : r ? '-' + u[r] : '');
  };
  const sous1000 = (x) => {
    const c = Math.floor(x / 100), r = x % 100;
    let s = c ? (c === 1 ? 'cent' : u[c] + ' cent' + (r === 0 ? 's' : '')) : '';
    if (r) s += (s ? ' ' : '') + sous100(r);
    return s;
  };
  let s = '';
  for (const [v, name] of [[1e9, 'milliard'], [1e6, 'million'], [1e3, 'mille']]) {
    const q = Math.floor(n / v);
    if (!q) continue;
    if (v === 1e3) s += (q === 1 ? 'mille' : sous1000(q).replace(/(cent|vingt)s$/, '$1') + ' mille') + ' ';
    else s += sous1000(q) + ' ' + name + (q > 1 ? 's' : '') + ' ';
    n %= v;
  }
  if (n) s += sous1000(n);
  return s.trim();
}

function montantEnLettres(n) {
  const dev = state.settings.devise;
  const unite = /^(F?CFA|XOF|F)$/i.test(dev.trim()) ? 'francs CFA' : dev;
  return capitalize(nombreEnLettres(n)) + ' ' + unite;
}

function telDigits(tel) {
  let d = String(tel || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) return d.slice(1);
  if (d.startsWith('00')) return d.slice(2);
  const ind = String(state.settings.indicatif || '').replace(/\D/g, '');
  return d.length <= 9 && ind ? ind + d : d;
}
const waLink = (tel, text) => `https://wa.me/${telDigits(tel)}?text=${encodeURIComponent(text)}`;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}

function go(hash, replace = false) {
  if (replace) { location.replace(hash); } else { location.hash = hash; }
}

/* ---------- Stockage (IndexedDB, repli localStorage) ---------- */
const DB = {
  _db: null,
  disabled: false,
  open() {
    if (this.disabled) return Promise.reject(new Error('IndexedDB désactivé'));
    if (this._db) return Promise.resolve(this._db);
    // Certains navigateurs bloquent indexedDB.open sans jamais répondre : délai max 2 s.
    return new Promise((res, rej) => {
      const timer = setTimeout(() => { this.disabled = true; rej(new Error('IndexedDB ne répond pas')); }, 2000);
      try {
        const r = indexedDB.open('omar-chantiers'); // version existante : jamais de mise à niveau bloquante
        r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains('kv')) r.result.createObjectStore('kv'); };
        r.onsuccess = () => {
          clearTimeout(timer);
          const db = r.result;
          // Une version plus récente de l'app (autre onglet) demande la base : on la libère et on recharge.
          db.onversionchange = () => { db.close(); this._db = null; location.reload(); };
          this._db = db; res(db);
        };
        r.onerror = () => { clearTimeout(timer); this.disabled = true; rej(r.error); };
        r.onblocked = () => { /* un ancien onglet garde la base ouverte : on attend qu'il la libère (délai max ci-dessus) */ };
      } catch (e) { clearTimeout(timer); this.disabled = true; rej(e); }
    });
  },
  async get(k) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const q = db.transaction('kv').objectStore('kv').get(k);
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
  },
  async set(k, v) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(v, k);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  },
};

/* Photos et vidéos : base séparée, pour ne jamais bloquer les données principales. */
const MDB = {
  _db: null,
  open() {
    if (this._db) return Promise.resolve(this._db);
    if (!window.indexedDB) return Promise.reject(new Error('Stockage indisponible'));
    return new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error('Le stockage ne répond pas')), 6000);
      try {
        const r = indexedDB.open('omar-medias', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('media');
        r.onsuccess = () => {
          clearTimeout(timer);
          const db = r.result;
          db.onversionchange = () => { db.close(); this._db = null; };
          db.onclose = () => { this._db = null; };
          this._db = db; res(db);
        };
        r.onerror = () => { clearTimeout(timer); rej(r.error || new Error('Stockage refusé')); };
      } catch (e) { clearTimeout(timer); rej(e); }
    });
  },
  async run(mode, id, blob) {
    const db = await this.open(); // pas de désactivation définitive : on réessaie à chaque fois
    return new Promise((res, rej) => {
      const tx = db.transaction('media', mode === 'get' ? 'readonly' : 'readwrite');
      const st = tx.objectStore('media');
      const q = mode === 'get' ? st.get(id) : mode === 'put' ? st.put(blob, id) : st.delete(id);
      tx.oncomplete = () => res(q.result);
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error || new Error('Transaction annulée'));
    });
  },
};

const DEFAULT_SETTINGS = {
  entreprise: 'Balkhawmi',
  proprietaire: 'Omar',
  telephone: '',
  adresse: '',
  ninea: '',
  devise: 'FCFA',
  indicatif: '221',
  mentions: 'Devis valable selon la durée indiquée.\nAcompte de 40 % à la commande, solde à la fin des travaux.',
  prochainDevis: 1,
  derniereSauvegarde: null,
  pinHash: '',
  styleAccueil: 'p1', // style « Lumineux » choisi pour l’application
  styleChantiers: 'a', // « Cartes photo », choisi par Omar ('' = liste d’origine, 'a', 'b', 'c')
  styleListeChantiers: '', // page Chantiers : '' = liste d’origine, 'a' cartes photo, 'b' tableau, 'c' colonnes par statut
  styleActivite: 'b', // « Tickets » + graphique, choisi par Omar. Présentation de « Activité récente » ('' = origine, 'a', 'b', 'c') // présentation des « Chantiers en cours » de l’accueil ('' = liste d’origine, 'a', 'b', 'c')
};

let state = { chantiers: [], devis: [], paiements: [], materiels: [], ouvriers: [], pointages: [], realisations: [], settings: { ...DEFAULT_SETTINGS } };

function normalize(data) {
  const d = data && typeof data === 'object' ? data : {};
  return {
    chantiers: Array.isArray(d.chantiers) ? d.chantiers : [],
    devis: Array.isArray(d.devis) ? d.devis : [],
    paiements: Array.isArray(d.paiements) ? d.paiements : [],
    materiels: Array.isArray(d.materiels) ? d.materiels : [],
    ouvriers: Array.isArray(d.ouvriers) ? d.ouvriers : [],
    pointages: Array.isArray(d.pointages) ? d.pointages : [],
    realisations: Array.isArray(d.realisations) ? d.realisations : [],
    settings: migrerSettings({ ...DEFAULT_SETTINGS, ...(d.settings || {}) }),
  };
}

function migrerSettings(s) {
  if (s.entreprise === 'Omar Maçonnerie') s.entreprise = 'Balkhawmi'; // ancien nom par défaut
  if (!s._choixChantiersPhoto) { s.styleChantiers = 'a'; s._choixChantiersPhoto = true; } // choix « Cartes photo »
  if (!s._choixActiviteTickets) { s.styleActivite = 'b'; s._choixActiviteTickets = true; } // choix « Tickets + graphique »
  return s;
}

async function load() {
  let idb = null, ls = null;
  try { idb = await DB.get('state'); } catch (e) { /* IndexedDB indisponible */ }
  try { ls = JSON.parse(localStorage.getItem('omar-state') || 'null'); } catch (e) { ls = null; }
  // On garde la copie la plus récente des deux.
  const data = (ls && (!idb || (ls._savedAt || 0) > (idb._savedAt || 0))) ? ls : idb;
  state = normalize(data);
}

async function save() {
  state._savedAt = Date.now();
  let ok = false;
  try { await DB.set('state', state); ok = true; } catch (e) { /* repli ci-dessous */ }
  // Copie de secours dans localStorage (et stockage principal si IndexedDB est indisponible).
  try { localStorage.setItem('omar-state', JSON.stringify(state)); ok = true; } catch (e) { /* quota plein */ }
  if (!ok) alert("Impossible d'enregistrer les données sur cet appareil.");
}

/* ---------- Référentiels ---------- */
const STATUTS_CHANTIER = { prevu: 'Prévu', en_cours: 'En cours', termine: 'Terminé', suspendu: 'Suspendu' };
const STATUTS_DEVIS = { brouillon: 'Brouillon', envoye: 'Envoyé', accepte: 'Accepté', refuse: 'Refusé' };
const MODES = ['Espèces', 'Wave', 'Orange Money', 'Free Money', 'Virement', 'Chèque'];
const CATEGORIES = ['Matériaux', "Main-d'œuvre", 'Transport', 'Location matériel', 'Carburant', 'Nourriture', 'Autre'];
const ETATS = ['Bon état', 'À réparer', 'Hors service', 'Prêté'];
const UNITES = ['m²', 'm³', 'ml', 'u', 'forfait', 'jour', 'sac', 'tonne', 'voyage', 'kg'];
const DESIGNATIONS = [
  'Implantation et terrassement', 'Fouilles en rigole', 'Béton de propreté', 'Semelles en béton armé',
  'Fondation en agglos pleins', 'Élévation murs en agglos creux 15', 'Élévation murs en agglos creux 20',
  'Chaînage', 'Poteaux en béton armé', 'Poutres en béton armé', 'Dalle en béton armé', 'Hourdis',
  'Escalier en béton armé', 'Enduit intérieur', 'Enduit extérieur', 'Chape', 'Pose carrelage sol',
  'Pose faïence murale', 'Clôture', 'Fosse septique', 'Main-d’œuvre', 'Fourniture ciment', 'Fourniture fer',
  'Fourniture sable', 'Fourniture gravier',
];

const chantierById = (id) => state.chantiers.find((c) => c.id === id);
const devisById = (id) => state.devis.find((d) => d.id === id);
const paiementById = (id) => state.paiements.find((p) => p.id === id);
const materielById = (id) => state.materiels.find((m) => m.id === id);

const devisSousTotal = (d) => (d.lignes || []).reduce((s, l) => s + num(l.quantite) * num(l.prixUnitaire), 0);
const devisTotal = (d) => Math.max(0, devisSousTotal(d) - num(d.remise));

function chantierStats(c) {
  const pays = state.paiements.filter((p) => p.chantierId === c.id);
  const encaisse = sumMontant(pays.filter((p) => p.type === 'entree'));
  const depenses = sumMontant(pays.filter((p) => p.type === 'sortie'));
  const devisAcc = state.devis.filter((d) => d.chantierId === c.id && d.statut === 'accepte');
  const contrat = num(c.montant) || devisAcc.reduce((s, d) => s + devisTotal(d), 0);
  return {
    contrat, encaisse, depenses,
    reste: Math.max(0, contrat - encaisse),
    solde: encaisse - depenses,
    marge: contrat - depenses,
    pct: contrat ? Math.min(100, Math.round((encaisse / contrat) * 100)) : 0,
  };
}

const isStockBas = (m) => m.type === 'materiau' && m.seuil !== '' && m.seuil != null && num(m.quantite) <= num(m.seuil);

/* ---------- Petits composants ---------- */
const badge = (code, label) => `<span class="badge b-${code}">${esc(label)}</span>`;
const field = (label, input, cls = '') => `<label class="field ${cls}"><span>${label}</span>${input}</label>`;
function select(name, options, value, extra = '') {
  const entries = Array.isArray(options) ? options.map((o) => [o, o]) : Object.entries(options);
  return `<select name="${name}" ${extra}>${entries.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
}
function chantierOptions(selected, emptyLabel = '— Aucun chantier —') {
  return `<option value="">${emptyLabel}</option>` + state.chantiers
    .map((c) => `<option value="${c.id}" ${c.id === selected ? 'selected' : ''}>${esc(c.nom)}</option>`).join('');
}
const stat = (label, value, cls = '', wide = false) => `<div class="stat ${wide ? 'wide' : ''}"><small>${label}</small><b class="${cls}">${value}</b></div>`;
const formData = (form) => Object.fromEntries(new FormData(form));

function chantierCard(c) {
  const st = chantierStats(c);
  return `<a class="card link" href="#/chantiers/${c.id}">
    <div class="card-head"><strong>${esc(c.nom)}</strong>${badge(c.statut, STATUTS_CHANTIER[c.statut] || c.statut)}</div>
    <small>${esc(c.client || 'Client non renseigné')}${c.adresse ? ' · ' + esc(c.adresse) : ''}</small>
    ${st.contrat ? `<div class="progress"><span style="width:${st.pct}%"></span></div>
    <small>${money(st.encaisse)} reçus sur ${money(st.contrat)} · reste <b class="warn">${money(st.reste)}</b></small>` : ''}
  </a>`;
}

function devisRow(d) {
  return `<a class="row" href="#/devis/${d.id}">
    <div class="row-main"><strong>${esc(d.numero)} · ${esc(d.client || 'Sans client')}</strong>
    <small>${fmtDate(d.date)}${d.objet ? ' · ' + esc(d.objet) : ''}</small></div>
    <div style="text-align:right"><div class="amount">${money(devisTotal(d))}</div>${badge(d.statut, STATUTS_DEVIS[d.statut])}</div>
  </a>`;
}

function paiementRow(p) {
  const c = chantierById(p.chantierId);
  const entree = p.type === 'entree';
  const ouv = p.ouvrierId ? state.ouvriers.find((o) => o.id === p.ouvrierId) : null;
  const titre = p.libelle || (entree ? 'Paiement reçu' : ouv ? 'Paie ' + ouv.nom : p.categorie || 'Dépense');
  return `<a class="row" href="#/paiements/${p.id}">
    <div class="row-main"><strong>${esc(titre)}</strong>
    <small>${fmtDate(p.date)} · ${esc(c ? c.nom : 'Sans chantier')}${p.mode ? ' · ' + esc(p.mode) : ''}</small></div>
    <div class="amount ${p.type}">${entree ? '+' : '−'} ${money(p.montant)}</div>
  </a>`;
}

function materielCard(m) {
  const c = m.emplacement ? chantierById(m.emplacement) : null;
  const lieu = c ? c.nom : 'Dépôt';
  const bas = isStockBas(m);
  const isMat = m.type === 'materiau';
  return `<div class="card mat">
    <a class="mat-main" href="#/materiel/${m.id}"><strong>${esc(m.nom)}</strong>
      <small>📍 ${esc(lieu)}${!isMat && m.etat ? ' · ' + esc(m.etat) : ''}${bas ? ' · ' + badge('low', 'Stock bas') : ''}</small></a>
    <div class="qty">
      ${isMat ? `<button class="icon-btn" data-dq="-1" data-id="${m.id}" aria-label="Retirer">−</button>` : ''}
      <span class="${bas ? 'low' : ''}">${fmtNum(m.quantite)} ${esc(m.unite || '')}</span>
      ${isMat ? `<button class="icon-btn" data-dq="1" data-id="${m.id}" aria-label="Ajouter">+</button>` : ''}
    </div>
  </div>`;
}

/* Liste filtrable générique (recherche + puces) */
const ui = {};
function filterableList(o) {
  const f = (ui[o.key] ??= { filter: o.chips[0][0], q: '' });
  const html = `${o.header || ''}<div class="toolbar no-print ${o.toolbarClass || ''}">
      <div class="search-wrap">${icon('search')}<input type="search" class="search" placeholder="${o.placeholder || 'Rechercher…'}" value="${esc(f.q)}"></div>
      <div class="chips">${o.chips.map(([v, l]) => `<button class="chip ${f.filter === v ? 'active' : ''}" data-v="${v}">${l}</button>`).join('')}</div>
    </div>
    <div class="summary" id="summary"></div>
    ${o.listHead || ''}<div id="list" class="${o.listClass || (o.rows ? 'rows' : 'list')}"></div>`;
  const bind = (root) => {
    const draw = () => {
      const q = f.q.trim().toLowerCase();
      const items = o.items().filter((it) => o.match(it, f.filter) && (!q || o.text(it).toLowerCase().includes(q)));
      const list = $('#list', root);
      list.className = items.length ? (o.listClass || (o.rows ? 'rows' : 'list')) : 'list';
      list.innerHTML = items.length ? items.map(o.render).join('') : `<p class="empty">${o.empty}</p>`;
      $('#summary', root).innerHTML = o.summary && items.length ? o.summary(items) : '';
      o.afterDraw?.(root, items);
    };
    $('.search', root).addEventListener('input', (e) => { f.q = e.target.value; draw(); });
    $$('.chip', root).forEach((b) => b.addEventListener('click', () => {
      f.filter = b.dataset.v;
      $$('.chip', root).forEach((x) => x.classList.toggle('active', x === b));
      draw();
    }));
    if (o.onListClick) $('#list', root).addEventListener('click', (e) => o.onListClick(e, draw));
    draw();
  };
  return { html, bind };
}

/* =========================================================
   VUES
   ========================================================= */

/* ---------- Accueil ---------- */
let installPrompt = null;

const ICONS = {
  devis: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  encaisser: '<path d="M12 4v12M6 10l6 6 6-6"/><path d="M4 20h16"/>',
  depense: '<path d="M12 20V8M6 14l6-6 6 6"/><path d="M4 4h16"/>',
  pointage: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 11l2 2 4-4M9 17h6"/>',
  chantier: '<path d="M3 21h18M5 21V10l7-5 7 5v11"/><path d="M9 21v-5h6v5"/>',
  ouvriers: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.2c2.8.3 5 2.6 5 5.8"/>',
  stock: '<path d="M3 9h18v4H3zM3 13h8v4H3zM11 13h10v4H11zM7 5h10v4H7z"/>',
  sauvegarde: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  in: '<path d="M17 7L7 17M7 9v8h8"/>',
  out: '<path d="M7 17L17 7M9 7h8v8"/>',
  ok: '<path d="M5 12l5 5 9-10"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  alert: '<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17.5v.5"/>',
  wallet: '<path d="M4 7a2 2 0 0 1 2-2h11v4"/><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M16 13.5h2"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.2 10.8l7.6-3.6M8.2 13.2l7.6 3.6"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M4 20h16"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  left: '<path d="M15 6l-6 6 6 6"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
};
const icon = (n, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;

function moisCle(offset) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + offset);
  return { key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: capitalize(d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')) };
}

function evolution(actuel, precedent, plusEstBien = true) {
  if (!precedent && !actuel) return '<span class="trend">Aucun mouvement</span>';
  if (!precedent) return '<span class="trend">Mois dernier : 0</span>';
  const pct = Math.round(((actuel - precedent) / precedent) * 100);
  const bon = plusEstBien ? pct >= 0 : pct <= 0;
  return `<span class="trend ${bon ? 'up' : 'down'}">${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct)} %</span><span class="trend-ref">par rapport au mois dernier</span>`;
}

function viewDashboard() {
  const choix = PROPOSITIONS.find((p) => p.id === state.settings.styleAccueil);
  if (choix) {
    return { title: state.settings.entreprise || 'Balkhawmi', noPagebar: true, wide: true, shellClass: choix.shell, html: choix.fn(dashData()), bind: bindCouvertures };
  }
  const s = state.settings;
  const enCours = state.chantiers.filter((c) => c.statut === 'en_cours');
  const actifs = state.chantiers.filter((c) => c.statut !== 'suspendu');
  const stats = actifs.map(chantierStats);
  const reste = stats.reduce((t, x) => t + x.reste, 0);
  const marche = stats.reduce((t, x) => t + x.contrat, 0);
  const encaisseTotal = stats.reduce((t, x) => t + x.encaisse, 0);
  const pctEnc = marche ? Math.min(100, Math.round((encaisseTotal / marche) * 100)) : 0;

  // 6 derniers mois
  const mois6 = [-5, -4, -3, -2, -1, 0].map(moisCle).map((m) => {
    const pm = state.paiements.filter((p) => (p.date || '').startsWith(m.key));
    return { ...m, in: sumMontant(pm.filter((p) => p.type === 'entree')), out: sumMontant(pm.filter((p) => p.type === 'sortie')) };
  });
  const cur = mois6[5], prev = mois6[4];
  const maxM = Math.max(1, ...mois6.flatMap((m) => [m.in, m.out]));

  const attente = state.devis.filter((d) => d.statut === 'envoye');
  const stockBas = state.materiels.filter(isStockBas);
  const derniers = byDateDesc(state.paiements).slice(0, 6);
  const ouvAPayer = state.ouvriers.map((o) => ({ o, r: ouvrierStats(o).reste })).filter((x) => Math.round(x.r) > 0);
  const aPayerOuvriers = ouvAPayer.reduce((t, x) => t + x.r, 0);
  const hasData = state.chantiers.length + state.devis.length + state.paiements.length > 0;
  const lastBk = s.derniereSauvegarde ? (Date.now() - s.derniereSauvegarde) / 864e5 : Infinity;
  const needBackup = hasData && lastBk > 14;

  const h = new Date().getHours();
  const salut = h < 18 ? 'Bonjour' : 'Bonsoir';
  const dateLongue = capitalize(new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));

  const alerte = (href, ic, tone, titre, sous, valeur = '') => `<a class="watch-row" href="${href}">
    <span class="watch-ico tone-${tone}">${icon(ic)}</span>
    <span class="watch-txt"><strong>${titre}</strong><small>${sous}</small></span>
    ${valeur ? `<span class="watch-val">${valeur}</span>` : ''}${icon('chevron', 'chev')}</a>`;
  const alertes = [
    attente.length && alerte('#/devis', 'devis', 'blue', 'Devis en attente', `${attente.length} · ` + attente.slice(0, 2).map((d) => esc(d.client)).join(', ') + (attente.length > 2 ? '…' : ''), money(attente.reduce((t, d) => t + devisTotal(d), 0))),
    stockBas.length && alerte('#/materiel', 'stock', 'red', 'Stock bas', stockBas.slice(0, 3).map((m) => esc(m.nom)).join(', ')),
    needBackup && alerte('#/reglages', 'sauvegarde', 'slate', 'Faire une sauvegarde', s.derniereSauvegarde ? 'Dernière il y a ' + Math.floor(lastBk) + ' jours' : 'Aucune sauvegarde pour l’instant'),
  ].filter(Boolean);

  const mouvement = (p) => {
    const c = chantierById(p.chantierId);
    const ouv = p.ouvrierId ? state.ouvriers.find((o) => o.id === p.ouvrierId) : null;
    const entree = p.type === 'entree';
    const titre = p.libelle || (entree ? 'Paiement reçu' : ouv ? 'Paie ' + ouv.nom : p.categorie || 'Dépense');
    return `<a class="mv-row" href="#/paiements/${p.id}">
      <span class="mv-ico ${entree ? 'in' : 'out'}">${icon(entree ? 'in' : 'out')}</span>
      <span class="mv-txt"><strong>${esc(titre)}</strong><small>${fmtDate(p.date)} · ${esc(c ? c.nom : 'Sans chantier')}</small></span>
      <span class="mv-amt ${entree ? 'pos' : ''}">${entree ? '+' : '−'}${money(p.montant)}</span></a>`;
  };

  const sec = (titre, n, lien) => `<div class="sec-head"><h3>${titre}${n != null ? `<span class="sec-n">${n}</span>` : ''}</h3>${lien ? `<a href="${lien}">Tout voir ${icon('chevron')}</a>` : ''}</div>`;

  return {
    title: s.entreprise || 'Balkhawmi', noPagebar: true, wide: true,
    html: `
    <header class="dash-head">
      <div><h1>${salut} ${esc(s.proprietaire)}</h1><small>${dateLongue}</small></div>
      <nav class="quick-pills" aria-label="Actions rapides">
        <a href="#/devis/new" class="qp">${icon('devis')}<span>Devis</span></a>
        <a href="#/paiements/new?type=entree" class="qp">${icon('encaisser')}<span>Encaisser</span></a>
        <a href="#/paiements/new?type=sortie" class="qp">${icon('depense')}<span>Dépense</span></a>
        <a href="#/pointage" class="qp">${icon('pointage')}<span>Pointage</span></a>
      </nav>
    </header>

    <div class="group-head"><span class="gh-ico">${icon('chart')}</span><h2>Vue d’ensemble</h2><span class="gh-tag">${capitalize(new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }))}</span><span class="gh-line"></span></div>
    <section class="kpis">
      <a class="kpi kpi-main" href="#/chantiers">
        <div class="kpi-top"><span class="kpi-ico tone-orange">${icon('wallet')}</span><span class="kpi-lbl">Reste à encaisser</span></div>
        <div class="kpi-val">${money(reste)}</div>
        <div class="bar"><span style="width:${pctEnc}%"></span></div>
        <div class="kpi-foot"><span><b>${pctEnc} %</b> encaissé sur ${money(marche)}</span><span>${enCours.length} chantier${enCours.length > 1 ? 's' : ''} en cours</span></div>
      </a>
      <a class="kpi" href="#/paiements">
        <div class="kpi-top"><span class="kpi-ico tone-green">${icon('in')}</span><span class="kpi-lbl">Reçu ce mois</span></div>
        <div class="kpi-val pos">${money(cur.in)}</div>
        <div class="kpi-foot">${evolution(cur.in, prev.in, true)}</div>
      </a>
      <a class="kpi" href="#/paiements">
        <div class="kpi-top"><span class="kpi-ico tone-red">${icon('out')}</span><span class="kpi-lbl">Dépensé ce mois</span></div>
        <div class="kpi-val neg">${money(cur.out)}</div>
        <div class="kpi-foot">${evolution(cur.out, prev.out, false)}</div>
      </a>
      <a class="kpi kpi-wide" href="#/ouvriers">
        <div class="kpi-top"><span class="kpi-ico tone-amber">${icon('ouvriers')}</span><span class="kpi-lbl">À payer aux ouvriers</span></div>
        <div class="kpi-val warn">${money(aPayerOuvriers)}</div>
        <div class="kpi-foot"><span class="trend-ref">${ouvAPayer.length ? `${ouvAPayer.length} ouvrier${ouvAPayer.length > 1 ? 's' : ''} en attente` : 'Tout le monde est payé'}</span></div>
      </a>
    </section>

    <div class="group-head"><span class="gh-ico">${icon('pointage')}</span><h2>Suivi de l’activité</h2><span class="gh-line"></span></div>
    <div class="dash">
      <div class="dash-main">
        ${sectionCard({ cls: 's-sites', ic: 'chantier', tone: 'orange', titre: 'Chantiers en cours', n: enCours.length, sous: 'Avancement des encaissements par chantier', lien: '#/chantiers',
          corps: enCours.length ? `<div class="site-list">${enCours.slice(0, 4).map((c) => siteCard(c)).join('')}</div>`
            : `<a class="empty-cta" href="#/chantiers/new">${icon('plus')}<span><strong>Aucun chantier en cours</strong><small>Créer un chantier</small></span></a>` })}
        ${sectionCard({ cls: 's-mv', ic: 'wallet', tone: 'green', titre: 'Derniers mouvements', sous: 'Paiements reçus et dépenses', lien: '#/paiements', flush: true,
          corps: derniers.length ? derniers.map(mouvement).join('')
            : `<div class="empty-cta"><span><strong>Aucun mouvement</strong><small>Les paiements et dépenses apparaîtront ici.</small></span></div>` })}
      </div>

      <aside class="dash-side">
        ${sectionCard({ cls: 's-watch', ic: 'alert', tone: alertes.length ? 'red' : 'green', titre: 'À surveiller', n: alertes.length || null, sous: alertes.length ? 'Ce qui demande votre attention' : 'Rien à signaler', flush: true,
          corps: alertes.length ? alertes.join('') : `<div class="all-good"><span class="watch-ico tone-green">${icon('ok')}</span><span>Tout est à jour.</span></div>` })}
        ${sectionCard({ cls: 's-chart', ic: 'chart', tone: 'blue', titre: 'Recettes et dépenses', sous: '6 derniers mois',
          corps: `<div class="chart">
              ${mois6.map((m, i) => `<div class="chart-col${i === 5 ? ' now' : ''}" title="${m.label} — reçu ${money(m.in)} · dépensé ${money(m.out)}">
                <div class="chart-bars"><span class="cb in" style="height:${Math.round((m.in / maxM) * 100)}%"></span><span class="cb out" style="height:${Math.round((m.out / maxM) * 100)}%"></span></div>
                <small>${m.label}</small></div>`).join('')}
            </div>
            <div class="chart-legend"><span><i class="lg in"></i>Reçu</span><span><i class="lg out"></i>Dépensé</span></div>` })}
      </aside>
    </div>
    `,
  };
}

/* Section encadrée avec en-tête stylé (réutilisable sur toutes les pages) */
function sectionCard({ cls = '', ic, tone = 'slate', titre, sous = '', n = null, lien = '', lienLabel = 'Tout voir', corps, flush = false }) {
  return `<section class="sc ${cls}">
    <header class="sc-head">
      <span class="sc-ico tone-${tone}">${icon(ic)}</span>
      <div class="sc-titles"><h3>${titre}${n != null ? `<span class="sc-n">${n}</span>` : ''}</h3>${sous ? `<small>${sous}</small>` : ''}</div>
      ${lien ? `<a class="sc-link" href="${lien}" aria-label="${lienLabel}"><span class="sc-link-lbl">${lienLabel}</span>${icon('chevron')}</a>` : ''}
    </header>
    <div class="sc-body${flush ? ' flush' : ''}">${corps}</div>
  </section>`;
}

/* =========================================================
   PROPOSITIONS DE PAGE D'ACCUEIL
   ========================================================= */
function dashData() {
  const s = state.settings;
  const enCours = state.chantiers.filter((c) => c.statut === 'en_cours');
  const stats = state.chantiers.filter((c) => c.statut !== 'suspendu').map(chantierStats);
  const reste = stats.reduce((t, x) => t + x.reste, 0);
  const marche = stats.reduce((t, x) => t + x.contrat, 0);
  const encaisse = stats.reduce((t, x) => t + x.encaisse, 0);
  const pctEnc = marche ? Math.min(100, Math.round((encaisse / marche) * 100)) : 0;
  const mois6 = [-5, -4, -3, -2, -1, 0].map(moisCle).map((m) => {
    const pm = state.paiements.filter((p) => (p.date || '').startsWith(m.key));
    return { ...m, in: sumMontant(pm.filter((p) => p.type === 'entree')), out: sumMontant(pm.filter((p) => p.type === 'sortie')) };
  });
  const ouvAPayer = state.ouvriers.map((o) => ({ o, r: ouvrierStats(o).reste })).filter((x) => Math.round(x.r) > 0);
  const attente = state.devis.filter((d) => d.statut === 'envoye');
  const stockBas = state.materiels.filter(isStockBas);
  const alertes = [
    attente.length && { href: '#/devis', ic: 'devis', tone: 'blue', titre: `${attente.length} devis en attente`, sous: attente.map((d) => d.client).slice(0, 2).join(', '), val: money(attente.reduce((t, d) => t + devisTotal(d), 0)) },
    stockBas.length && { href: '#/materiel', ic: 'stock', tone: 'red', titre: 'Stock bas', sous: stockBas.map((m) => m.nom).slice(0, 3).join(', '), val: '' },
  ].filter(Boolean);
  const h = new Date().getHours();
  return {
    s, enCours, reste, marche, encaisse, pctEnc, mois6, cur: mois6[5], prev: mois6[4], ouvAPayer,
    aPayer: ouvAPayer.reduce((t, x) => t + x.r, 0), alertes, derniers: byDateDesc(state.paiements).slice(0, 5),
    salut: h < 18 ? 'Bonjour' : 'Bonsoir', nom: esc(s.proprietaire || ''),
    date: capitalize(new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })),
  };
}

function ring(pct, size = 44, sw = 5, color = '#16a34a', track = '#eef0f3', label = true, cls = '') {
  const r = (size - sw) / 2, c = 2 * Math.PI * r, p = Math.min(100, Math.max(0, pct));
  return `<span class="ring ${cls}" style="width:${size}px;height:${size}px"><svg viewBox="0 0 ${size} ${size}">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${track}" stroke-width="${sw}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round"
      stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - p / 100)).toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg>${label ? `<b>${p}%</b>` : ''}</span>`;
}

function sparkPaths(vals, w, h, pad = 8) {
  const max = Math.max(1, ...vals), step = w / (vals.length - 1);
  const pts = vals.map((v, i) => [i * step, h - pad - (v / max) * (h - 2 * pad)]);
  let d = `M${pts[0][0]},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], cx = (x0 + x1) / 2;
    d += ` C${cx},${y0.toFixed(1)} ${cx},${y1.toFixed(1)} ${x1},${y1.toFixed(1)}`;
  }
  return { line: d, area: `${d} L${w},${h} L0,${h} Z`, pts };
}

function mvInfo(p) {
  const c = chantierById(p.chantierId);
  const ouv = p.ouvrierId ? state.ouvriers.find((o) => o.id === p.ouvrierId) : null;
  const entree = p.type === 'entree';
  return { entree, titre: esc(p.libelle || (entree ? 'Paiement reçu' : ouv ? 'Paie ' + ouv.nom : p.categorie || 'Dépense')), lieu: esc(c ? c.nom : 'Sans chantier'), montant: (entree ? '+' : '−') + money(p.montant) };
}

const initiales = (nom) => esc(String(nom || '?').split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase());
const ACTIONS = [['#/devis/new', 'devis', 'Devis'], ['#/paiements/new?type=entree', 'encaisser', 'Encaisser'], ['#/paiements/new?type=sortie', 'depense', 'Dépense'], ['#/pointage', 'pointage', 'Pointage']];

/* ---------- Proposition 1 : Lumineux ---------- */
function proposition1(D, styleCh = state.settings.styleChantiers, styleAc = state.settings.styleActivite) {
  const sp = sparkPaths(D.mois6.map((m) => m.in), 600, 110);
  return `<div class="pv pv1">
    <section class="p1-hero">
      <div class="p1-mesh"></div>
      <div class="p1-in">
        <div class="p1-top">
          <div><span class="p1-eyebrow">${D.date}</span><h1>${D.salut} ${D.nom}</h1></div>
          <div class="p1-actions">${ACTIONS.map(([h, ic, l], i) => `<a href="${h}" class="${i === 0 ? 'p1-btn dark' : 'p1-btn'}">${icon(ic)}${l}</a>`).join('')}</div>
        </div>
        <div class="p1-body">
          <div class="p1-balance">
            <span>Reste à encaisser</span>
            <strong>${money(D.reste)}</strong>
            <em>sur ${money(D.marche)} de marchés · ${D.enCours.length} chantiers en cours</em>
          </div>
          <a class="p1-gauge" href="#/chantiers" title="Part des marchés déjà encaissée">
            <span class="p1-gauge-ring">
              <svg viewBox="0 0 120 120" aria-hidden="true">
                <defs><linearGradient id="p1gg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4ade80"/><stop offset="1" stop-color="#15803d"/></linearGradient></defs>
                <circle cx="60" cy="60" r="50" fill="none" stroke="#eef2ee" stroke-width="12"/>
                <circle cx="60" cy="60" r="50" fill="none" stroke="url(#p1gg)" stroke-width="12" stroke-linecap="round"
                  stroke-dasharray="314.16" stroke-dashoffset="${(314.16 * (1 - D.pctEnc / 100)).toFixed(1)}" transform="rotate(-90 60 60)"/>
              </svg>
              <span class="p1-gauge-val"><b>${D.pctEnc}<small>%</small></b><i>encaissé</i></span>
            </span>
            <span class="p1-gauge-txt">
              <span class="p1-gauge-row"><i class="p1-dot g"></i>Encaissé<b>${money(D.encaisse)}</b></span>
              <span class="p1-gauge-row"><i class="p1-dot o"></i>Reste<b>${money(D.reste)}</b></span>
            </span>
          </a>
        </div>
      </div>
      <svg class="p1-spark" viewBox="0 0 600 110" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="p1g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ea580c" stop-opacity=".28"/><stop offset="1" stop-color="#ea580c" stop-opacity="0"/></linearGradient></defs>
        <path d="${sp.area}" fill="url(#p1g)"/><path d="${sp.line}" fill="none" stroke="#ea580c" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
      </svg>
    </section>

    <div class="p1-stats">
      <a href="#/paiements" class="p1-stat"><span class="p1-lbl g"><span class="p1-lbl-ico">${icon('in')}</span><span class="p1-lbl-t">Reçu<small>ce mois</small></span><span class="p1-lbl-go">${icon('chevron')}</span></span><strong>${money(D.cur.in)}</strong>${evolution(D.cur.in, D.prev.in, true)}</a>
      <a href="#/paiements" class="p1-stat"><span class="p1-lbl r"><span class="p1-lbl-ico">${icon('out')}</span><span class="p1-lbl-t">Dépensé<small>ce mois</small></span><span class="p1-lbl-go">${icon('chevron')}</span></span><strong>${money(D.cur.out)}</strong>${evolution(D.cur.out, D.prev.out, false)}</a>
      <a href="#/ouvriers" class="p1-stat"><span class="p1-lbl a"><span class="p1-lbl-ico">${icon('ouvriers')}</span><span class="p1-lbl-t">À payer<small>aux ouvriers</small></span><span class="p1-lbl-go">${icon('chevron')}</span></span><strong>${money(D.aPayer)}</strong><span class="trend-ref">${D.ouvAPayer.length} ouvrier(s) en attente</span></a>
    </div>

    <div class="p1-grid">
      ${blocChantiers(D, styleCh)}
      ${blocActivite(D, styleAc)}
    </div>
    ${D.alertes.length ? `<div class="p1-alerts">${D.alertes.map((a) => `<a href="${a.href}" class="p1-alert">${icon(a.ic)}<span><strong>${esc(a.titre)}</strong> · ${esc(a.sous)}</span>${a.val ? `<b>${a.val}</b>` : ''}</a>`).join('')}</div>` : ''}
  </div>`;
}

/* ---------- Proposition 2 : Sombre premium ---------- */
function proposition2(D) {
  const maxM = Math.max(1, ...D.mois6.flatMap((m) => [m.in, m.out]));
  const mini = (k) => { const mx = Math.max(1, ...D.mois6.map((m) => m[k])); return `<div class="p2-mini">${D.mois6.map((m) => `<span style="height:${Math.max(4, Math.round((m[k] / mx) * 100))}%"></span>`).join('')}</div>`; };
  return `<div class="pv pv2">
    <div class="p2-head">
      <div><span class="p2-kicker"><i></i>Tableau de bord</span><h1>${D.salut}, ${D.nom}</h1><p>${D.date}</p></div>
      <div class="p2-actions">${ACTIONS.map(([h, ic, l], i) => `<a href="${h}" class="${i === 0 ? 'p2-btn glow' : 'p2-btn'}">${icon(ic)}${l}</a>`).join('')}</div>
    </div>
    <div class="p2-bento">
      <a class="p2-tile p2-main" href="#/chantiers">
        <div class="p2-main-txt">
          <span class="p2-lbl">Reste à encaisser</span>
          <strong class="p2-grad">${money(D.reste)}</strong>
          <span class="p2-sub">sur ${money(D.marche)} de marchés · ${D.enCours.length} chantiers en cours</span>
        </div>
        ${ring(D.pctEnc, 132, 11, 'url(#p2rg)', 'rgba(255,255,255,.08)', true, 'p2-ring')}
        <svg width="0" height="0" style="position:absolute"><defs><linearGradient id="p2rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fdba74"/><stop offset="1" stop-color="#ea580c"/></linearGradient></defs></svg>
      </a>
      <a class="p2-tile" href="#/paiements"><span class="p2-lbl">Reçu ce mois</span><strong class="p2-num">${money(D.cur.in)}</strong>${evolution(D.cur.in, D.prev.in, true)}${mini('in')}</a>
      <a class="p2-tile" href="#/paiements"><span class="p2-lbl">Dépensé ce mois</span><strong class="p2-num">${money(D.cur.out)}</strong>${evolution(D.cur.out, D.prev.out, false)}<div class="p2-mini out">${D.mois6.map((m) => `<span style="height:${Math.max(4, Math.round((m.out / Math.max(1, ...D.mois6.map((x) => x.out))) * 100))}%"></span>`).join('')}</div></a>
      <section class="p2-tile p2-chart">
        <header><span class="p2-lbl">Recettes et dépenses</span><span class="p2-legend"><i class="in"></i>Reçu <i class="out"></i>Dépensé</span></header>
        <div class="p2-bars">${D.mois6.map((m, i) => `<div class="${i === 5 ? 'now' : ''}" title="${m.label} — reçu ${money(m.in)} · dépensé ${money(m.out)}"><div><span class="in" style="height:${Math.round((m.in / maxM) * 100)}%"></span><span class="out" style="height:${Math.round((m.out / maxM) * 100)}%"></span></div><small>${m.label}</small></div>`).join('')}</div>
      </section>
      <section class="p2-tile p2-list">
        <header><span class="p2-lbl">Chantiers en cours</span><a href="#/chantiers">Tout voir →</a></header>
        ${D.enCours.map((c) => { const st = chantierStats(c); return `<a class="p2-row" href="#/chantiers/${c.id}"><span class="p2-row-top"><strong>${esc(c.nom)}</strong><b>${st.pct}%</b></span><span class="p2-track"><span style="width:${st.pct}%"></span></span><small>Reste ${money(st.reste)}</small></a>`; }).join('')}
      </section>
      <section class="p2-tile p2-list">
        <header><span class="p2-lbl">Activité</span><a href="#/paiements">Tout voir →</a></header>
        ${D.derniers.map((p) => { const m = mvInfo(p); return `<a class="p2-mv" href="#/paiements/${p.id}"><i class="${m.entree ? 'in' : 'out'}"></i><span><strong>${m.titre}</strong><small>${fmtDate(p.date)}</small></span><b class="${m.entree ? 'in' : ''}">${m.montant}</b></a>`; }).join('')}
      </section>
      <a class="p2-tile p2-team" href="#/ouvriers"><span class="p2-lbl">À payer aux ouvriers</span><strong class="p2-num">${money(D.aPayer)}</strong>
        <span class="p2-avatars">${D.ouvAPayer.slice(0, 5).map((x) => `<i>${initiales(x.o.nom)}</i>`).join('')}</span></a>
      ${D.alertes.map((a) => `<a class="p2-tile p2-alert" href="${a.href}">${icon(a.ic)}<span><strong>${esc(a.titre)}</strong><small>${esc(a.sous)}</small></span>${a.val ? `<b>${a.val}</b>` : ''}</a>`).join('')}
    </div>
  </div>`;
}

/* ---------- Proposition 3 : Bento chaleureux ---------- */
function proposition3(D) {
  return `<div class="pv pv3">
    <div class="p3-head"><h1>${D.salut} ${D.nom} <span class="p3-wave">👋</span></h1><p>Voici où en sont vos chantiers aujourd’hui · ${D.date}</p></div>
    <div class="p3-bento">
      <a class="p3-tile t-orange t-big" href="#/chantiers">
        <span class="p3-lbl">Reste à encaisser</span>
        <strong class="p3-giant">${money(D.reste)}</strong>
        <span class="p3-foot"><span class="p3-pill">${D.pctEnc} % encaissé</span><span>sur ${money(D.marche)} de marchés</span></span>
        <span class="p3-deco">${icon('wallet')}</span>
      </a>
      <a class="p3-tile t-green" href="#/paiements"><span class="p3-lbl">Reçu ce mois</span><strong class="p3-num">${money(D.cur.in)}</strong>${evolution(D.cur.in, D.prev.in, true)}</a>
      <a class="p3-tile t-cream" href="#/paiements"><span class="p3-lbl">Dépensé ce mois</span><strong class="p3-num">${money(D.cur.out)}</strong>${evolution(D.cur.out, D.prev.out, false)}</a>
      <div class="p3-tile t-white t-actions">${ACTIONS.map(([h, ic, l]) => `<a href="${h}"><span>${icon(ic)}</span>${l}</a>`).join('')}</div>
      <a class="p3-tile t-dark" href="#/ouvriers"><span class="p3-lbl">À payer aux ouvriers</span><strong class="p3-num">${money(D.aPayer)}</strong>
        <span class="p3-avatars">${D.ouvAPayer.slice(0, 5).map((x) => `<i>${initiales(x.o.nom)}</i>`).join('')}</span></a>
      ${D.enCours.slice(0, 2).map((c) => { const st = chantierStats(c); return `<a class="p3-tile t-white t-site" href="#/chantiers/${c.id}">
        ${ring(st.pct, 78, 9, '#ea580c', '#f3ece4')}
        <span><span class="p3-lbl">Chantier en cours</span><strong>${esc(c.nom)}</strong><small>Reste ${money(st.reste)}</small></span></a>`; }).join('')}
      <section class="p3-tile t-white t-wide">
        <header><span class="p3-lbl">Derniers mouvements</span><a href="#/paiements">Tout voir →</a></header>
        ${D.derniers.slice(0, 4).map((p) => { const m = mvInfo(p); return `<a class="p3-mv" href="#/paiements/${p.id}"><i class="${m.entree ? 'in' : 'out'}">${icon(m.entree ? 'in' : 'out')}</i><span><strong>${m.titre}</strong><small>${fmtDate(p.date)} · ${m.lieu}</small></span><b>${m.montant}</b></a>`; }).join('')}
      </section>
      <section class="p3-tile t-lilac">
        <span class="p3-lbl">À surveiller</span>
        ${D.alertes.length ? D.alertes.map((a) => `<a class="p3-alert" href="${a.href}">${icon(a.ic)}<span><strong>${esc(a.titre)}</strong><small>${esc(a.sous)}</small></span></a>`).join('') : '<p>Tout est à jour ✓</p>'}
      </section>
    </div>
  </div>`;
}

const PROPOSITIONS = [
  { id: 'p1', nom: 'Lumineux', desc: 'Clair et aéré, dégradé pastel, courbe et anneaux', fn: proposition1, shell: 'shell-p1' },
  { id: 'p2', nom: 'Sombre premium', desc: 'Mode sombre, cartes vitrées, lueur orange', fn: proposition2, shell: 'shell-p2' },
  { id: 'p3', nom: 'Bento chaleureux', desc: 'Tuiles colorées, fond beige, gros chiffres', fn: proposition3, shell: 'shell-p3' },
];

function viewPropositions(params) {
  const n = Math.min(3, Math.max(1, parseInt(params.get('v') || '1', 10) || 1));
  const P = PROPOSITIONS[n - 1];
  const actuel = state.settings.styleAccueil || '';
  return {
    title: 'Propositions d’accueil', noPagebar: true, wide: true, shellClass: P.shell,
    html: `<div class="pv-switch">
        <div class="pv-tabs">${PROPOSITIONS.map((p, i) => `<a href="#/propositions?v=${i + 1}" class="${i + 1 === n ? 'on' : ''}"><b>${i + 1}</b>${p.nom}</a>`).join('')}</div>
        <div class="pv-choose"><small>${P.desc}</small>
          ${actuel === P.id ? `<span class="pv-chosen">✓ Accueil actuel</span>` : `<button class="btn primary small" id="choisir">Choisir cette proposition</button>`}
          ${actuel ? `<button class="btn small" id="reset">Revenir à l’accueil d’origine</button>` : ''}
        </div>
      </div>
      ${P.fn(dashData())}`,
    bind(root) {
      $('#choisir', root)?.addEventListener('click', async () => {
        state.settings.styleAccueil = P.id; await save(); toast(`« ${P.nom} » est maintenant votre accueil`); go('#/');
      });
      $('#reset', root)?.addEventListener('click', async () => {
        state.settings.styleAccueil = ''; await save(); toast('Accueil d’origine rétabli'); go('#/');
      });
    },
  };
}


/* ---------- « Chantiers en cours » de l’accueil : 3 présentations ---------- */
const STYLES_CHANTIERS = [
  { id: 'a', nom: 'Cartes photo', desc: 'Chaque chantier avec sa dernière photo de réalisation en couverture.' },
  { id: 'b', nom: 'Barres de suivi', desc: 'Barre encaissé / reste, montants détaillés et jours restants.' },
  { id: 'c', nom: 'Tuiles pastel', desc: 'Grand pourcentage coloré, paiement comparé au temps écoulé.' },
];
const JOUR = 86400000;
function infoDelai(c) {
  const t0 = Date.parse(today());
  const d = c.dateDebut ? Date.parse(c.dateDebut) : NaN, f = c.dateFin ? Date.parse(c.dateFin) : NaN;
  const jours = isFinite(f) ? Math.round((f - t0) / JOUR) : null;
  const temps = isFinite(d) && isFinite(f) && f > d ? Math.min(100, Math.max(0, Math.round(((t0 - d) / (f - d)) * 100))) : null;
  const label = jours === null ? 'Sans date de fin' : jours > 0 ? `J-${jours}` : jours === 0 ? 'Fin aujourd’hui' : `${-jours} j de retard`;
  return { jours, temps, label, retard: jours !== null && jours < 0 };
}
const montantAdapte = (n) => `<span class="m-full">${money(n)}</span><span class="m-short">${moneyCompact(n)}</span>`;
const derniereImage = (id) => byDateDesc(state.realisations.filter((r) => r.chantierId === id && r.type === 'image'))[0];

function blocChantiers(D, style) {
  const tete = (cls) => `<header><h3>Chantiers en cours <span class="ch-n">${D.enCours.length}</span></h3><a href="#/chantiers">Tout voir →</a></header>`;
  const vide = '<p class="muted p1-empty">Aucun chantier en cours</p>';
  const tot = D.enCours.map(chantierStats).reduce((t, x) => ({ m: t.m + x.contrat, e: t.e + x.encaisse, r: t.r + x.reste }), { m: 0, e: 0, r: 0 });
  const pctTot = tot.m ? Math.min(100, Math.round((tot.e / tot.m) * 100)) : 0;
  const total = D.enCours.length ? `<div class="ch-total">
      <div class="ch-total-main"><span>Montant total des marchés</span><strong>${money(tot.m)}</strong></div>
      <div class="ch-total-bar"><span style="width:${pctTot}%"></span></div>
      <div class="ch-total-sub"><span><i class="g"></i>Encaissé <b>${money(tot.e)}</b></span><span><i class="o"></i>Reste <b>${money(tot.r)}</b></span></div>
    </div>` : '';
  if (style === 'a') {
    return `<section class="p1-card ch-a">${tete()}${total}<div class="cha-list">${D.enCours.map((c, i) => {
      const st = chantierStats(c), dl = infoDelai(c), img = derniereImage(c.id);
      return `<a class="cha-card hue-${i % 4}" href="#/chantiers/${c.id}"${img ? ` data-cover="${img.id}"` : ''}>
        <span class="cha-cover"><span class="cha-mono">${initiales(c.nom)}</span></span>
        <span class="cha-top"><span class="cha-pill">${icon('calendar')}${dl.label}</span><span class="cha-pct">${st.pct}<small>%</small></span></span>
        <span class="cha-body"><strong>${esc(c.nom)}</strong><small>${esc(c.client || '')}${c.adresse ? ' · ' + esc(c.adresse) : ''}</small>
          <span class="cha-bar"><span style="width:${st.pct}%"></span></span>
          <span class="cha-foot"><span>Reçu <b>${montantAdapte(st.encaisse)}</b></span><span class="cha-tot">Montant total <b>${montantAdapte(st.contrat)}</b></span><span>Reste <b>${montantAdapte(st.reste)}</b></span></span></span>
      </a>`; }).join('') || vide}</div></section>`;
  }
  if (style === 'b') {
    return `<section class="p1-card ch-b">${tete()}${total}<div class="chb-list">${D.enCours.map((c) => {
      const st = chantierStats(c), dl = infoDelai(c);
      return `<a class="chb-item" href="#/chantiers/${c.id}">
        <span class="chb-head"><span class="chb-av">${initiales(c.client || c.nom)}</span>
          <span class="chb-txt"><strong>${esc(c.nom)}</strong><small>${esc(c.client || '')}</small></span>
          <span class="chb-days${dl.retard ? ' late' : ''}">${dl.label}</span></span>
        <span class="chb-bar"><span class="chb-in" style="width:${st.pct}%"></span><span class="chb-pct" style="left:${st.pct}%">${st.pct}%</span></span>
        <span class="chb-nums"><span><i class="g"></i>Encaissé<b>${moneyCompact(st.encaisse)}</b></span><span><i class="o"></i>Reste<b>${moneyCompact(st.reste)}</b></span><span><i class="s"></i>Total<b>${moneyCompact(st.contrat)}</b></span></span>
      </a>`; }).join('') || vide}</div></section>`;
  }
  if (style === 'c') {
    return `<section class="p1-card ch-c">${tete()}${total}<div class="chc-grid">${D.enCours.map((c, i) => {
      const st = chantierStats(c), dl = infoDelai(c);
      const alerte = dl.temps !== null && dl.temps > st.pct + 10;
      return `<a class="chc-tile tone-${i % 4}" href="#/chantiers/${c.id}">
        <span class="chc-top"><span class="chc-ico">${icon('chantier')}</span><span class="chc-days">${dl.label}</span></span>
        <span class="chc-big">${st.pct}<small>%</small></span><span class="chc-cap">encaissé</span>
        <strong>${esc(c.nom)}</strong><small class="chc-client">${esc(c.client || '')}</small>
        <span class="chc-total"><small>Montant total</small><b>${montantAdapte(st.contrat)}</b></span>
        <span class="chc-meters">
          <span class="chc-m"><span>Payé</span><span class="chc-track"><span class="pay" style="width:${st.pct}%"></span></span><b>${st.pct}%</b></span>
          ${dl.temps !== null ? `<span class="chc-m"><span>Temps</span><span class="chc-track"><span class="time" style="width:${dl.temps}%"></span></span><b>${dl.temps}%</b></span>` : ''}
        </span>
        <span class="chc-foot${alerte ? ' warn' : ''}">${alerte ? `${icon('alert')}Paiements en retard sur le planning` : `Reste <b>${montantAdapte(st.reste)}</b>`}</span>
      </a>`; }).join('') || vide}</div></section>`;
  }
  return `<section class="p1-card">
        <header><h3>Chantiers en cours</h3><a href="#/chantiers">Tout voir →</a></header>
        ${D.enCours.map((c) => { const st = chantierStats(c); return `<a class="p1-row" href="#/chantiers/${c.id}">
          ${ring(st.pct, 46, 5, '#16a34a', '#eef0f3')}
          <span class="p1-row-txt"><strong>${esc(c.nom)}</strong><small>${esc(c.client || '')}</small></span>
          <span class="p1-row-val"><small>Reste</small><b>${money(st.reste)}</b></span></a>`; }).join('') || '<p class="muted p1-empty">Aucun chantier en cours</p>'}
      </section>`;
}

// Met la dernière photo de chaque chantier en couverture (présentation « Cartes photo »).
function bindCouvertures(root) {
  $$('[data-cover]', root).forEach(async (el) => {
    try {
      const blob = await MDB.run('get', el.dataset.cover);
      if (!blob) return;
      el.querySelector('.cha-cover').style.backgroundImage = `url("${mediaUrl(blob)}")`;
      el.classList.add('has-photo');
    } catch (e) { /* pas de photo : on garde le dégradé */ }
  });
}


/* ---------- « Activité récente » de l’accueil : 3 présentations ---------- */
const STYLES_ACTIVITE = [
  { id: 'a', nom: 'Fil par jour', desc: 'Mouvements regroupés par jour, avec une icône par type de dépense.' },
  { id: 'b', nom: 'Tickets', desc: 'Graphique des 6 mois, puis chaque mouvement comme un reçu.' },
  { id: 'c', nom: 'Graphique + liste', desc: 'Entrées et sorties des 6 derniers mois en barres, puis la liste compacte.' },
];
function iconeMouvement(p) {
  if (p.type === 'entree') return 'in';
  if (p.ouvrierId) return 'ouvriers';
  return { 'Matériaux': 'stock', "Main-d'œuvre": 'ouvriers', 'Transport': 'chantier', 'Location matériel': 'stock' }[p.categorie] || 'out';
}
function jourLabel(d) {
  const t = today(), h = new Date(Date.parse(t) - JOUR).toISOString().slice(0, 10);
  if (d === t) return 'Aujourd’hui';
  if (d === h) return 'Hier';
  return capitalize(new Date(d + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }));
}

function blocActivite(D, style) {
  const tete = `<header><h3>Activité récente</h3><a href="#/paiements">Tout voir →</a></header>`;
  const solde = D.cur.in - D.cur.out;
  const total = `<div class="ac-total">
      <div class="ac-total-main"><span>Solde du mois</span><strong class="${solde >= 0 ? 'pos' : 'neg'}">${solde >= 0 ? '+' : '−'}${money(Math.abs(solde))}</strong></div>
      <div class="ac-total-sub"><span><i class="g"></i>Entrées <b>+${money(D.cur.in)}</b></span><span><i class="r"></i>Sorties <b>−${money(D.cur.out)}</b></span></div>
    </div>`;
  const vide = '<p class="muted p1-empty">Aucun mouvement pour l’instant</p>';
  const mx = Math.max(1, ...D.mois6.flatMap((m) => [m.in, m.out]));
  const h = (v) => Math.max(v ? 4 : 2, Math.round((v / mx) * 100));
  const graphique = `<div class="acc-chart">${D.mois6.map((m, i) => `<div class="acc-col${i === 5 ? ' now' : ''}" title="${m.label} — entrées ${money(m.in)} · sorties ${money(m.out)}">
        <div class="acc-bars"><span class="in" style="height:${h(m.in)}%"></span><span class="out" style="height:${h(m.out)}%"></span></div><small>${m.label}</small></div>`).join('')}</div>
      <div class="acc-legend"><span><i class="g"></i>Entrées</span><span><i class="r"></i>Sorties</span><span class="acc-6m">6 derniers mois</span></div>`;
  if (style === 'a') {
    const jours = [];
    D.derniers.forEach((p) => { const j = jours.find((x) => x.d === p.date); j ? j.l.push(p) : jours.push({ d: p.date, l: [p] }); });
    return `<section class="p1-card ac-a">${tete}${total}${jours.map((j) => `<div class="aca-day"><span class="aca-dlbl">${jourLabel(j.d)}</span>
      ${j.l.map((p) => { const m = mvInfo(p); return `<a class="aca-row ${m.entree ? 'in' : 'out'}" href="#/paiements/${p.id}">
        <span class="aca-ico">${icon(iconeMouvement(p))}</span>
        <span class="aca-txt"><strong>${m.titre}</strong><small>${m.lieu}</small></span>
        <span class="aca-amt">${m.entree ? '+' : '−'}${montantAdapte(p.montant)}</span></a>`; }).join('')}</div>`).join('') || vide}</section>`;
  }
  if (style === 'b') {
    return `<section class="p1-card ac-b">${tete}${total}${graphique}<div class="acb-list">${D.derniers.map((p) => { const m = mvInfo(p); return `<a class="acb-ticket ${m.entree ? 'in' : 'out'}" href="#/paiements/${p.id}">
        <span class="acb-ico">${icon(iconeMouvement(p))}</span>
        <span class="acb-txt"><strong>${m.titre}</strong><small>${m.lieu}</small>
          <span class="acb-tags"><span>${icon('calendar')}${fmtDate(p.date)}</span>${p.mode ? `<span>${icon('wallet')}${esc(p.mode)}</span>` : ''}${!m.entree && p.categorie ? `<span>${esc(p.categorie)}</span>` : ''}</span></span>
        <span class="acb-amt"><small>${m.entree ? 'Reçu' : 'Payé'}</small><b>${m.entree ? '+' : '−'}${montantAdapte(p.montant)}</b></span></a>`; }).join('') || vide}</div></section>`;
  }
  if (style === 'c') {
    return `<section class="p1-card ac-c">${tete}${total}${graphique}
      <div class="acc-list">${D.derniers.map((p) => { const m = mvInfo(p); return `<a class="acc-row ${m.entree ? 'in' : 'out'}" href="#/paiements/${p.id}">
        <span class="acc-dot">${icon(m.entree ? 'in' : 'out')}</span>
        <span class="acc-txt"><strong>${m.titre}</strong><small>${fmtDate(p.date)} · ${m.lieu}</small></span>
        <b>${m.entree ? '+' : '−'}${montantAdapte(p.montant)}</b></a>`; }).join('') || vide}</div></section>`;
  }
  return `<section class="p1-card">
        <header><h3>Activité récente</h3><a href="#/paiements">Tout voir →</a></header>
        <ol class="p1-tl">${D.derniers.map((p) => { const m = mvInfo(p); return `<li class="${m.entree ? 'in' : 'out'}"><span class="p1-tl-dot"></span>
          <div><strong>${m.titre}</strong><small>${fmtDate(p.date)} · ${m.lieu}</small></div><b>${m.montant}</b></li>`; }).join('')}</ol>
      </section>`;
}

function viewChoixActivite(params) {
  const v = params.get('v') || 'a';
  const P = STYLES_ACTIVITE.find((x) => x.id === v) || STYLES_ACTIVITE[0];
  const actuel = state.settings.styleActivite || '';
  return {
    title: 'Activité récente : 3 choix', noPagebar: true, wide: true, shellClass: 'shell-p1',
    html: `<div class="pv-switch chx-switch">
        <div class="pv-tabs">${STYLES_ACTIVITE.map((p, i) => `<a href="#/choix-activite?v=${p.id}" class="${p.id === P.id ? 'on' : ''}"><b>${i + 1}</b>${p.nom}</a>`).join('')}</div>
        <div class="pv-choose"><small>${P.desc}</small>
          ${actuel === P.id ? `<span class="pv-chosen">✓ Présentation actuelle</span>` : `<button class="btn primary small" id="choisir">Choisir celle-ci</button>`}
          ${actuel ? `<button class="btn small" id="reset">Revenir à la liste d’origine</button>` : ''}
        </div>
      </div>
      ${proposition1(dashData(), state.settings.styleChantiers, P.id)}`,
    bind(root) {
      bindCouvertures(root);
      const g = $('.p1-grid', root);
      if (g) setTimeout(() => window.scrollTo({ top: g.getBoundingClientRect().top + scrollY - 150 }), 30);
      $('#choisir', root)?.addEventListener('click', async () => { state.settings.styleActivite = P.id; await save(); toast(`« ${P.nom} » choisie`); go('#/'); });
      $('#reset', root)?.addEventListener('click', async () => { state.settings.styleActivite = ''; await save(); toast('Liste d’origine rétablie'); go('#/'); });
    },
  };
}

function viewChoixChantiers(params) {
  const v = params.get('v') || 'a';
  const P = STYLES_CHANTIERS.find((x) => x.id === v) || STYLES_CHANTIERS[0];
  const actuel = state.settings.styleChantiers || '';
  return {
    title: 'Chantiers en cours : 3 choix', noPagebar: true, wide: true, shellClass: 'shell-p1',
    html: `<div class="pv-switch chx-switch">
        <div class="pv-tabs">${STYLES_CHANTIERS.map((p, i) => `<a href="#/choix-chantiers?v=${p.id}" class="${p.id === P.id ? 'on' : ''}"><b>${i + 1}</b>${p.nom}</a>`).join('')}</div>
        <div class="pv-choose"><small>${P.desc}</small>
          ${actuel === P.id ? `<span class="pv-chosen">✓ Présentation actuelle</span>` : `<button class="btn primary small" id="choisir">Choisir celle-ci</button>`}
          ${actuel ? `<button class="btn small" id="reset">Revenir à la liste d’origine</button>` : ''}
        </div>
      </div>
      ${proposition1(dashData(), P.id)}`,
    bind(root) {
      bindCouvertures(root);
      const g = $('.p1-grid', root);
      if (g) setTimeout(() => window.scrollTo({ top: g.getBoundingClientRect().top + scrollY - 150 }), 30);
      $('#choisir', root)?.addEventListener('click', async () => { state.settings.styleChantiers = P.id; await save(); toast(`« ${P.nom} » choisie`); go('#/'); });
      $('#reset', root)?.addEventListener('click', async () => { state.settings.styleChantiers = ''; await save(); toast('Liste d’origine rétablie'); go('#/'); });
    },
  };
}

/* ---------- Réalisations (photos et vidéos des chantiers) ---------- */
const MEDIA_URLS = [];
function mediaUrl(blob) { const u = URL.createObjectURL(blob); MEDIA_URLS.push(u); return u; }
function libererMedias() { MEDIA_URLS.splice(0).forEach((u) => URL.revokeObjectURL(u)); }

// Réduit les photos (max 1920 px, JPEG) pour économiser la place sur le téléphone.
async function compresserImage(file, max = 1920, qualite = 0.82) {
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = URL.createObjectURL(file);
    });
    URL.revokeObjectURL(img.src);
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    if (k === 1 && file.size < 900 * 1024) return file;
    const cv = document.createElement('canvas');
    cv.width = Math.round(img.naturalWidth * k);
    cv.height = Math.round(img.naturalHeight * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', qualite));
    return blob && blob.size < file.size ? blob : file;
  } catch (e) { return file; }
}

async function ajouterMedias(chantierId, files) {
  let n = 0;
  for (const f of files) {
    const type = f.type.startsWith('video/') ? 'video' : f.type.startsWith('image/') ? 'image' : null;
    if (!type) continue;
    const blob = type === 'image' ? await compresserImage(f) : f;
    const id = uid();
    try { await MDB.run('put', id, blob); }
    catch (e) {
      const plein = e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || ''));
      alert(plein ? `Impossible d’enregistrer « ${f.name} » : plus assez de place sur l’appareil.`
        : `Impossible d’enregistrer « ${f.name} ».\n\nFermez les autres onglets de l’application puis réessayez. (Le mode navigation privée peut aussi bloquer l’enregistrement des photos.)\n\nDétail : ${e?.message || e}`);
      break;
    }
    state.realisations.push({ id, chantierId, type, mime: blob.type || f.type, nom: f.name, taille: blob.size, date: today(), createdAt: Date.now(), legende: '' });
    n++;
  }
  if (n) await save();
  return n;
}

async function supprimerMedia(id) {
  state.realisations = state.realisations.filter((r) => r.id !== id);
  try { await MDB.run('del', id); } catch (e) { /* déjà absent */ }
  await save();
}

const mediasDe = (chantierId) => byDateDesc(state.realisations.filter((r) => r.chantierId === chantierId));
const resumeMedias = (arr) => {
  const ph = arr.filter((r) => r.type === 'image').length, vi = arr.length - ph;
  return [ph ? `${ph} photo${ph > 1 ? 's' : ''}` : '', vi ? `${vi} vidéo${vi > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ') || 'Aucun média';
};

function mediaTile(r, i, { chantier = false } = {}) {
  const ch = chantier ? chantierById(r.chantierId) : null;
  return `<button type="button" class="real-item${r.type === 'video' ? ' is-video' : ''}" data-media="${r.id}" data-i="${i}" aria-label="${r.type === 'video' ? 'Vidéo' : 'Photo'} du ${fmtDate(r.date)}">
    <span class="real-ph"></span>
    ${r.type === 'video' ? `<span class="real-play">${icon('play')}</span>` : ''}
    <span class="real-cap">${r.legende ? `<b>${esc(r.legende)}</b>` : ''}<small>${ch ? esc(ch.nom) + ' · ' : ''}${fmtDate(r.date)}</small></span>
  </button>`;
}

function realisationsSection(c) {
  const arr = mediasDe(c.id);
  return `<section class="real" data-chantier="${c.id}">
    <header class="real-head">
      <span class="real-ico">${icon('camera')}</span>
      <div class="real-titles"><h3>Réalisations</h3><small>${resumeMedias(arr)}</small></div>
      <label class="real-add">${icon('plus')}<span>Ajouter</span><input type="file" class="real-input" accept="image/*,video/*" multiple hidden></label>
    </header>
    ${arr.length ? `<div class="real-grid">${arr.map((r, i) => mediaTile(r, i)).join('')}</div>`
      : `<label class="real-empty">${icon('camera')}<strong>Ajoutez les photos et vidéos de vos travaux</strong>
          <small>Fondations, élévation, dalle, finitions… pour garder une trace et les montrer à vos clients.</small>
          <input type="file" class="real-input" accept="image/*,video/*" multiple hidden></label>`}
  </section>`;
}

// Charge les vignettes et branche l'ajout et la visionneuse.
function bindRealisations(root) {
  $$('.real-input', root).forEach((inp) => inp.addEventListener('change', async (e) => {
    const files = [...e.target.files];
    const sec = e.target.closest('[data-chantier]');
    if (!files.length || !sec) return;
    try { await MDB.open(); }
    catch (err) { alert(`Le stockage des photos ne répond pas.\n\nFermez les autres onglets de l’application, rechargez la page puis réessayez.\n\nDétail : ${err?.message || err}`); e.target.value = ''; return; }
    sec.classList.add('is-loading');
    toast(`Ajout de ${files.length} fichier(s)…`);
    const n = await ajouterMedias(sec.dataset.chantier, files);
    if (n) toast(`${n} média(s) ajouté(s)`);
    render();
  }));
  const tiles = $$('.real-item', root);
  const liste = tiles.map((t) => state.realisations.find((r) => r.id === t.dataset.media)).filter(Boolean);
  tiles.forEach(async (t) => {
    const r = state.realisations.find((x) => x.id === t.dataset.media);
    t.addEventListener('click', () => ouvrirVisionneuse(liste, liste.indexOf(r)));
    let blob = null;
    try { blob = await MDB.run('get', r.id); } catch (e) { /* indisponible */ }
    const ph = $('.real-ph', t);
    if (!blob) { t.classList.add('is-missing'); ph.innerHTML = `<em>Fichier absent sur cet appareil</em>`; return; }
    const u = mediaUrl(blob);
    ph.innerHTML = r.type === 'video' ? `<video src="${u}#t=0.1" muted playsinline preload="metadata"></video>` : `<img src="${u}" alt="" loading="lazy">`;
  });
}

function ouvrirVisionneuse(liste, index) {
  fermerVisionneuse();
  let i = Math.max(0, index);
  const box = document.createElement('div');
  box.className = 'viewer';
  box.id = 'viewer';
  box.innerHTML = `<div class="vw-top">
      <div class="vw-info"><strong></strong><small></small></div>
      <button class="vw-btn" data-a="close" aria-label="Fermer">${icon('close')}</button></div>
    <div class="vw-stage"><button class="vw-nav prev" data-a="prev" aria-label="Précédent">${icon('left')}</button><div class="vw-media"></div><button class="vw-nav next" data-a="next" aria-label="Suivant">${icon('chevron')}</button></div>
    <div class="vw-bar">
      <input class="vw-legende" placeholder="Ajouter une légende (ex. : coulage de la dalle)" maxlength="120">
      <div class="vw-acts">
        <button class="vw-btn" data-a="share">${icon('share')}<span>Partager</span></button>
        <button class="vw-btn" data-a="download">${icon('download')}<span>Enregistrer</span></button>
        <button class="vw-btn danger" data-a="del">${icon('trash')}<span>Supprimer</span></button>
      </div></div>`;
  document.body.appendChild(box);
  document.body.classList.add('viewer-open');
  let blob = null, url = null;

  const afficher = async () => {
    const r = liste[i];
    const ch = chantierById(r.chantierId);
    $('.vw-info strong', box).textContent = ch ? ch.nom : 'Réalisation';
    $('.vw-info small', box).textContent = `${r.type === 'video' ? 'Vidéo' : 'Photo'} ${i + 1} / ${liste.length} · ${fmtDate(r.date)}`;
    $('.vw-legende', box).value = r.legende || '';
    $('.vw-nav.prev', box).hidden = i === 0;
    $('.vw-nav.next', box).hidden = i === liste.length - 1;
    const zone = $('.vw-media', box);
    zone.innerHTML = '';
    if (url) URL.revokeObjectURL(url);
    blob = null; url = null;
    try { blob = await MDB.run('get', r.id); } catch (e) { /* indisponible */ }
    if (liste[i] !== r) return;
    if (!blob) { zone.innerHTML = '<p class="vw-missing">Fichier absent sur cet appareil.</p>'; return; }
    url = URL.createObjectURL(blob);
    zone.innerHTML = r.type === 'video' ? `<video src="${url}" controls autoplay playsinline></video>` : `<img src="${url}" alt="">`;
  };
  const nomFichier = (r) => { const ch = chantierById(r.chantierId); const ext = (blob?.type.split('/')[1] || (r.type === 'video' ? 'mp4' : 'jpg')).replace('jpeg', 'jpg').replace('quicktime', 'mov'); return `${(ch?.nom || 'realisation').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-')}-${r.date}-${i + 1}.${ext}`; };

  box.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a && e.target.classList.contains('vw-stage')) return fermerVisionneuse(true);
    const r = liste[i];
    if (a === 'close') fermerVisionneuse(true);
    else if (a === 'prev' && i > 0) { i--; afficher(); }
    else if (a === 'next' && i < liste.length - 1) { i++; afficher(); }
    else if (a === 'share' && blob) {
      const f = new File([blob], nomFichier(r), { type: blob.type });
      if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f], title: r.legende || 'Réalisation' }); } catch (err) { /* annulé */ } }
      else toast('Partage non disponible : utilisez « Enregistrer »');
    } else if (a === 'download' && blob) {
      const l = document.createElement('a');
      l.href = url; l.download = nomFichier(r);
      document.body.appendChild(l); l.click(); l.remove();
    } else if (a === 'del') {
      if (!confirm(`Supprimer cette ${r.type === 'video' ? 'vidéo' : 'photo'} ?`)) return;
      await supprimerMedia(r.id);
      liste.splice(i, 1);
      toast('Supprimé');
      if (!liste.length) return fermerVisionneuse(true);
      i = Math.min(i, liste.length - 1);
      afficher();
    }
  });
  $('.vw-legende', box).addEventListener('change', async (e) => {
    liste[i].legende = e.target.value.trim();
    await save();
    toast('Légende enregistrée');
  });
  let x0 = null;
  box.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  box.addEventListener('touchend', (e) => {
    if (x0 === null || e.target.closest('input, video')) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (dx > 60 && i > 0) { i--; afficher(); } else if (dx < -60 && i < liste.length - 1) { i++; afficher(); }
  });
  box._key = (e) => {
    if (e.target.matches?.('input')) return;
    if (e.key === 'Escape') fermerVisionneuse(true);
    else if (e.key === 'ArrowLeft' && i > 0) { i--; afficher(); }
    else if (e.key === 'ArrowRight' && i < liste.length - 1) { i++; afficher(); }
  };
  box._clean = () => { if (url) URL.revokeObjectURL(url); };
  document.addEventListener('keydown', box._key);
  afficher();
}

function fermerVisionneuse(rafraichir = false) {
  const box = $('#viewer');
  if (!box) return;
  document.removeEventListener('keydown', box._key);
  box._clean?.();
  box.remove();
  document.body.classList.remove('viewer-open');
  if (rafraichir) render();
}

function viewRealisations(params) {
  const f = params.get('chantier') || '';
  const avec = state.chantiers.filter((c) => state.realisations.some((r) => r.chantierId === c.id));
  const arr = byDateDesc(state.realisations.filter((r) => (!f || r.chantierId === f) && chantierById(r.chantierId)));
  const chips = [['', `Tous <span class="chip-n">${state.realisations.length}</span>`], ...avec.map((c) => [c.id, `${esc(c.nom)} <span class="chip-n">${mediasDe(c.id).length}</span>`])];
  return {
    title: 'Réalisations', eyebrow: 'Photos et vidéos de vos chantiers',
    html: `
    <div class="real-intro">
      <span class="real-ico lg">${icon('camera')}</span>
      <div><strong>${resumeMedias(state.realisations)}</strong><small>sur ${avec.length} chantier${avec.length > 1 ? 's' : ''}. Pour en ajouter, ouvrez un chantier puis « Réalisations ».</small></div>
    </div>
    ${avec.length > 1 ? `<div class="chips">${chips.map(([v, l]) => `<a class="chip${v === f ? ' active' : ''}" data-v="${v ? 'en_cours' : 'tous'}" href="#/realisations${v ? '?chantier=' + v : ''}">${l}</a>`).join('')}</div>` : ''}
    ${arr.length ? `<div class="real-grid big">${arr.map((r, i) => mediaTile(r, i, { chantier: true })).join('')}</div>`
      : `<div class="real-empty static">${icon('camera')}<strong>Aucune réalisation pour l’instant</strong>
          <small>Ouvrez un chantier et ajoutez vos photos et vidéos dans la partie « Réalisations ».</small>
          ${state.chantiers.length ? `<a class="btn primary" href="#/chantiers">Choisir un chantier</a>` : ''}</div>`}`,
    bind: bindRealisations,
  };
}

/* ---------- Chantiers ---------- */
function siteCard(c, { statut = false } = {}) {
  const st = chantierStats(c);
  const dates = c.dateDebut || c.dateFin ? `<span class="site-dates">${icon('calendar')}${fmtDate(c.dateDebut)}${c.dateFin ? ' → ' + fmtDate(c.dateFin) : ''}</span>` : '';
  return `<a class="site-card${c.statut === 'termine' ? ' is-done' : ''}" href="#/chantiers/${c.id}">
    <div class="site-top"><strong>${esc(c.nom)}</strong>${statut ? badge(c.statut, STATUTS_CHANTIER[c.statut] || c.statut) : `<span class="site-pct">${st.contrat ? st.pct + ' %' : '—'}</span>`}</div>
    <small>${esc(c.client || 'Client non renseigné')}${c.adresse ? ' · ' + esc(c.adresse) : ''}</small>
    ${statut && dates ? `<div class="site-meta">${dates}</div>` : ''}
    ${st.contrat ? `<div class="bar-row"><div class="bar"><span style="width:${st.pct}%"></span></div>${statut ? `<span class="site-pct">${st.pct} %</span>` : ''}</div>
    <div class="site-foot"><span>Reçu <b>${money(st.encaisse)}</b></span>${st.reste ? `<span>Reste <b class="warn">${money(st.reste)}</b></span>` : `<span class="pos"><b class="pos">Payé ✓</b></span>`}</div>`
    : `<div class="site-foot site-nocontract"><span>Aucun montant de marché pour l’instant</span></div>`}
  </a>`;
}

const STYLES_LISTE_CHANTIERS = [
  { id: 'a', nom: 'Galerie photo', desc: 'Grandes cartes avec la dernière photo du chantier en fond.' },
  { id: 'b', nom: 'Tableau', desc: 'Une ligne par chantier : avancement, total, reçu, reste, fin.' },
  { id: 'c', nom: 'Colonnes par statut', desc: 'Prévus, en cours, terminés, suspendus : chaque statut dans sa colonne.' },
];
const COUL_STATUT = { prevu: '#7c3aed', en_cours: '#2563eb', termine: '#16a34a', suspendu: '#dc2626' };

function carteChantierPhoto(c, i) {
  const st = chantierStats(c), dl = infoDelai(c), img = derniereImage(c.id);
  return `<a class="cha-card hue-${i % 4}${c.statut === 'termine' ? ' is-done' : ''}" href="#/chantiers/${c.id}"${img ? ` data-cover="${img.id}"` : ''}>
    <span class="cha-cover"><span class="cha-mono">${initiales(c.nom)}</span></span>
    <span class="cha-top"><span class="cha-pills"><span class="cha-pill st" style="--s:${COUL_STATUT[c.statut] || '#64748b'}"><i></i>${STATUTS_CHANTIER[c.statut] || c.statut}</span>${c.statut === 'en_cours' || c.statut === 'prevu' ? `<span class="cha-pill">${icon('calendar')}${dl.label}</span>` : ''}</span><span class="cha-pct">${st.pct}<small>%</small></span></span>
    <span class="cha-body"><strong>${esc(c.nom)}</strong><small>${esc(c.client || '')}${c.adresse ? ' · ' + esc(c.adresse) : ''}</small>
      <span class="cha-bar"><span style="width:${st.pct}%"></span></span>
      <span class="cha-foot"><span>Reçu <b>${montantAdapte(st.encaisse)}</b></span><span class="cha-tot">Montant total <b>${montantAdapte(st.contrat)}</b></span><span>Reste <b>${montantAdapte(st.reste)}</b></span></span></span>
  </a>`;
}

function ligneTableauChantier(c) {
  const st = chantierStats(c), dl = infoDelai(c);
  return `<a class="clt-row" href="#/chantiers/${c.id}">
    <span class="clt-name"><span class="clt-av" style="--s:${COUL_STATUT[c.statut] || '#64748b'}">${initiales(c.nom)}</span><span><strong>${esc(c.nom)}</strong><small>${esc(c.client || '—')}${c.adresse ? ' · ' + esc(c.adresse) : ''}</small></span></span>
    <span class="clt-st">${badge(c.statut, STATUTS_CHANTIER[c.statut] || c.statut)}</span>
    <span class="clt-prog"><span class="clt-bar"><span style="width:${st.pct}%"></span></span><b>${st.pct}%</b></span>
    <span class="clt-num" data-l="Total">${montantAdapte(st.contrat)}</span>
    <span class="clt-num in" data-l="Reçu">${montantAdapte(st.encaisse)}</span>
    <span class="clt-num out" data-l="Reste">${!st.contrat ? '—' : st.reste ? montantAdapte(st.reste) : '<em>Payé ✓</em>'}</span>
    <span class="clt-end${dl.retard && c.statut !== 'termine' ? ' late' : ''}" data-l="Fin">${c.dateFin ? fmtDate(c.dateFin) : '—'}${(c.statut === 'en_cours' || c.statut === 'prevu') && c.dateFin ? `<small>${dl.label}</small>` : ''}</span>
  </a>`;
}

function miniCarteKanban(c) {
  const st = chantierStats(c), dl = infoDelai(c);
  return `<a class="clk-card" href="#/chantiers/${c.id}">
    <strong>${esc(c.nom)}</strong><small>${esc(c.client || '—')}</small>
    <span class="clk-bar"><span style="width:${st.pct}%"></span></span>
    <span class="clk-foot"><span>${st.pct}% reçu</span><b>${montantAdapte(st.contrat)}</b></span>
    ${(c.statut === 'en_cours' || c.statut === 'prevu') && c.dateFin ? `<span class="clk-days${dl.retard ? ' late' : ''}">${icon('calendar')}${dl.label}</span>` : ''}
  </a>`;
}

function viewChantiers(params = new URLSearchParams()) {
  const apercu = params.get('style');
  const style = apercu ?? state.settings.styleListeChantiers ?? '';
  const P = STYLES_LISTE_CHANTIERS.find((x) => x.id === style);
  const count = (f) => state.chantiers.filter((c) => f === 'tous' || (f === 'actifs' ? c.statut === 'en_cours' || c.statut === 'prevu' : c.statut === f)).length;
  const chips = [['actifs', 'Actifs'], ['en_cours', 'En cours'], ['prevu', 'Prévus'], ['termine', 'Terminés'], ['suspendu', 'Suspendus'], ['tous', 'Tous']]
    .map(([v, l]) => [v, `${l} <span class="chip-n">${count(v)}</span>`]);
  const tri = () => [...state.chantiers].sort((a, b) => (b.dateDebut || '').localeCompare(a.dateDebut || ''));
  const texte = (c) => [c.nom, c.client, c.adresse, c.telephone].join(' ');
  const vide = state.chantiers.length ? 'Aucun chantier ne correspond.' : `Aucun chantier pour l’instant.<br><br><a class="btn primary" href="#/chantiers/new">Créer mon premier chantier</a>`;

  // Bandeau total (styles a, b, c)
  const tot = state.chantiers.filter((c) => c.statut !== 'suspendu').map(chantierStats).reduce((t, x) => ({ m: t.m + x.contrat, e: t.e + x.encaisse, r: t.r + x.reste }), { m: 0, e: 0, r: 0 });
  const pctTot = tot.m ? Math.min(100, Math.round((tot.e / tot.m) * 100)) : 0;
  const bandeau = P && state.chantiers.length ? `<div class="ch-total cl-total">
      <div class="ch-total-main"><span>Montant total des marchés</span><strong>${money(tot.m)}</strong></div>
      <div class="ch-total-bar"><span style="width:${pctTot}%"></span></div>
      <div class="ch-total-sub"><span><i class="g"></i>Encaissé <b>${money(tot.e)}</b></span><span>${pctTot}% encaissé</span><span><i class="o"></i>Reste <b>${money(tot.r)}</b></span></div>
    </div>` : '';
  const lienStyle = `<a class="cl-style-link no-print" href="#/chantiers?style=${style || 'a'}">🎨 Changer de présentation</a>`;
  const barre = apercu !== null || !state.settings.styleListeChantiers ? `<div class="pv-switch chx-switch">
      <div class="pv-tabs">${STYLES_LISTE_CHANTIERS.map((p, i) => `<a href="#/chantiers?style=${p.id}" class="${p.id === style ? 'on' : ''}"><b>${i + 1}</b>${p.nom}</a>`).join('')}</div>
      <div class="pv-choose"><small>${P ? P.desc : '👆 Touchez 1, 2 ou 3 pour voir les nouvelles présentations de cette page.'}</small>
        ${!P ? '' : (state.settings.styleListeChantiers || '') === style ? `<span class="pv-chosen">✓ Présentation actuelle</span>` : `<button class="btn primary small" id="choisirStyle">Choisir celle-ci</button>`}
        ${state.settings.styleListeChantiers ? `<button class="btn small" id="resetStyle">Liste d’origine</button>` : ''}
      </div></div>` : lienStyle;
  const bindBarre = (root) => {
    $('#choisirStyle', root)?.addEventListener('click', async () => { state.settings.styleListeChantiers = style; await save(); toast(`« ${P ? P.nom : 'Liste d’origine'} » choisie`); go('#/chantiers'); });
    $('#resetStyle', root)?.addEventListener('click', async () => { state.settings.styleListeChantiers = ''; await save(); toast('Liste d’origine rétablie'); go('#/chantiers'); });
  };
  const fab = `<a class="fab no-print" href="#/chantiers/new" aria-label="Nouveau chantier">${icon('plus')}</a>`;
  const base = { title: 'Chantiers', wide: !!P, shellClass: P ? 'cl-' + style : '' };

  if (style === 'c') {
    const f = (ui.chantiersK ??= { q: '' });
    const cols = [['prevu', 'Prévus'], ['en_cours', 'En cours'], ['termine', 'Terminés'], ['suspendu', 'Suspendus']];
    return { ...base,
      html: `${barre}${bandeau}<div class="toolbar no-print"><div class="search-wrap">${icon('search')}<input type="search" class="search" placeholder="Chantier, client, quartier…" value="${esc(f.q)}"></div></div><div class="clk-board" id="board"></div>${fab}`,
      bind(root) {
        bindBarre(root);
        const draw = () => {
          const q = f.q.trim().toLowerCase();
          const items = tri().filter((c) => !q || texte(c).toLowerCase().includes(q));
          $('#board', root).innerHTML = cols.map(([v, l]) => { const arr = items.filter((c) => c.statut === v); return `<section class="clk-col" style="--s:${COUL_STATUT[v]}">
            <header><i></i><h3>${l}</h3><span>${arr.length}</span></header>
            <div class="clk-list">${arr.map(miniCarteKanban).join('') || '<p class="clk-empty">Aucun</p>'}</div>
            ${v === 'prevu' || v === 'en_cours' ? `<a class="clk-add" href="#/chantiers/new">${icon('plus')}Ajouter</a>` : ''}</section>`; }).join('');
        };
        $('.search', root).addEventListener('input', (e) => { f.q = e.target.value; draw(); });
        draw();
      } };
  }

  const l = filterableList({
    key: 'chantiers', chips,
    listClass: style === 'a' ? 'cl-gallery' : style === 'b' ? 'clt-body' : 'site-list',
    listHead: style === 'b' ? `<div class="clt-head"><span>Chantier</span><span>Statut</span><span>Avancement</span><span>Total</span><span>Reçu</span><span>Reste</span><span>Fin</span></div>` : '',
    placeholder: 'Chantier, client, quartier…',
    items: tri,
    match: (c, f) => f === 'tous' || (f === 'actifs' ? c.statut === 'en_cours' || c.statut === 'prevu' : c.statut === f),
    text: texte,
    render: style === 'a' ? (() => { let i = 0; return (c) => carteChantierPhoto(c, i++); })() : style === 'b' ? ligneTableauChantier : (c) => siteCard(c, { statut: true }),
    afterDraw: style === 'a' ? (root) => bindCouvertures(root) : null,
    empty: vide,
  });
  return { ...base, html: barre + bandeau + l.html + fab, bind(root) { bindBarre(root); l.bind(root); } };
}

function viewChantier(id) {
  const c = chantierById(id);
  if (!c) return notFound();
  const st = chantierStats(c);
  const devis = byDateDesc(state.devis.filter((d) => d.chantierId === id));
  const pays = byDateDesc(state.paiements.filter((p) => p.chantierId === id));
  const mats = state.materiels.filter((m) => m.emplacement === id);
  const mo = state.ouvriers.map((o) => {
    const pts = state.pointages.filter((p) => p.chantierId === id && p.ouvrierId === o.id);
    return { o, jours: pts.reduce((s, p) => s + num(p.jours), 0), montant: sumMontant(pts), n: pts.length };
  }).filter((x) => x.n);

  return {
    title: c.nom, back: '#/chantiers',
    html: `
    <div class="card">
      <div class="card-head"><strong style="font-size:1.1rem">${esc(c.nom)}</strong>
        <select id="statut" style="width:auto;padding:6px 8px">${Object.entries(STATUTS_CHANTIER).map(([v, l]) => `<option value="${v}" ${v === c.statut ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      <div>👤 ${esc(c.client || '—')}</div>
      ${c.telephone ? `<div class="info-line">📞 ${esc(c.telephone)}
        <a class="btn small" href="tel:${esc(c.telephone)}">Appeler</a>
        <a class="btn small" href="${waLink(c.telephone, `Bonjour ${c.client || ''}, `)}" target="_blank" rel="noopener">WhatsApp</a></div>` : ''}
      ${c.adresse ? `<div class="info-line">📍 ${esc(c.adresse)} <a class="btn small" href="https://maps.google.com/?q=${encodeURIComponent(c.adresse)}" target="_blank" rel="noopener">Carte</a></div>` : ''}
      <small style="margin-top:6px">📅 Début : ${fmtDate(c.dateDebut)} · Fin prévue : ${fmtDate(c.dateFin)}</small>
    </div>

    <div class="stats">
      ${stat('Montant du marché', money(st.contrat))}
      ${stat('Déjà reçu', money(st.encaisse), 'pos')}
      ${stat('Reste à payer', money(st.reste), 'warn')}
      ${stat('Dépenses', money(st.depenses), 'neg')}
      ${stat('Caisse (reçu − dépensé)', money(st.solde), st.solde >= 0 ? 'pos' : 'neg', true)}
      ${stat('Marché − dépenses à ce jour', money(st.marge), st.marge >= 0 ? 'pos' : 'neg', true)}
    </div>
    ${st.contrat ? `<div class="progress"><span style="width:${st.pct}%"></span></div><small>${st.pct} % du marché encaissé</small>` : `<small>💡 Ajoutez un montant au chantier ou un devis accepté pour suivre le reste à payer.</small>`}

    <div class="actions">
      <a class="btn green" href="#/paiements/new?type=entree&chantier=${id}">+ Paiement reçu</a>
      <a class="btn" href="#/paiements/new?type=sortie&chantier=${id}">+ Dépense</a>
      <a class="btn" href="#/devis/new?chantier=${id}">+ Devis</a>
      <a class="btn" href="#/pointage?chantier=${id}">📋 Pointage</a>
      <a class="btn" href="#/materiel/new?chantier=${id}">+ Matériel</a>
    </div>

    <h2>Devis (${devis.length})</h2>
    ${devis.length ? `<div class="rows">${devis.map(devisRow).join('')}</div>` : `<p class="empty">Aucun devis lié.</p>`}

    <h2>Paiements et dépenses (${pays.length})</h2>
    ${pays.length ? `<div class="rows">${pays.map(paiementRow).join('')}</div>` : `<p class="empty">Aucun mouvement.</p>`}

    <h2>Main-d'œuvre (${mo.length} ouvrier${mo.length > 1 ? 's' : ''})</h2>
    ${mo.length ? `<div class="rows">${mo.map((x) => `<a class="row" href="#/ouvriers/${x.o.id}"><div class="row-main"><strong>👷 ${esc(x.o.nom)}</strong><small>${esc(x.o.metier || '')}${x.jours ? ' · ' + fmtNum(x.jours) + ' jour(s)' : ''}</small></div><div class="amount">${money(x.montant)}</div></a>`).join('')}
      <div class="row"><strong>Total main-d'œuvre</strong><span class="amount">${money(mo.reduce((s, x) => s + x.montant, 0))}</span></div></div>`
      : `<p class="empty">Aucun pointage sur ce chantier.</p>`}

    <h2>Matériel sur le chantier (${mats.length})</h2>
    ${mats.length ? mats.map(materielCard).join('') : `<p class="empty">Aucun matériel affecté.</p>`}

    ${realisationsSection(c)}

    ${c.notes ? `<h2>Notes</h2><div class="card notes">${esc(c.notes)}</div>` : ''}

    <div class="actions">
      <a class="btn" href="#/chantiers/${id}/edit">✏️ Modifier</a>
      <button class="btn danger" id="del">Supprimer</button>
    </div>`,
    bind(root) {
      $('#statut', root).addEventListener('change', async (e) => {
        c.statut = e.target.value;
        await save();
        toast('Statut mis à jour');
      });
      bindMaterielQty(root, render);
      bindRealisations(root);
      $('#del', root).addEventListener('click', async () => {
        if (!confirm(`Supprimer le chantier « ${c.nom} » ?\n\nSes paiements, dépenses, pointages, photos et vidéos seront aussi supprimés. Les devis seront conservés et le matériel revient au dépôt.`)) return;
        state.chantiers = state.chantiers.filter((x) => x.id !== id);
        state.paiements = state.paiements.filter((p) => p.chantierId !== id);
        state.devis.forEach((d) => { if (d.chantierId === id) d.chantierId = ''; });
        state.materiels.forEach((m) => { if (m.emplacement === id) m.emplacement = ''; });
        state.pointages = state.pointages.filter((p) => p.chantierId !== id);
        const medias = state.realisations.filter((r) => r.chantierId === id);
        state.realisations = state.realisations.filter((r) => r.chantierId !== id);
        for (const r of medias) { try { await MDB.run('del', r.id); } catch (e) { /* déjà absent */ } }
        await save();
        toast('Chantier supprimé');
        go('#/chantiers', true);
      });
    },
  };
}

function formChantier(id) {
  const c = id ? chantierById(id) : { statut: 'en_cours', dateDebut: today() };
  if (!c) return notFound();
  return {
    title: id ? 'Modifier le chantier' : 'Nouveau chantier',
    back: id ? `#/chantiers/${id}` : '#/chantiers',
    html: `<form class="form" id="f">
      ${field('Nom du chantier *', `<input name="nom" required value="${esc(c.nom)}" placeholder="Ex : Villa M. Diop – Keur Massar">`)}
      ${field('Client', `<input name="client" value="${esc(c.client)}" placeholder="Nom du client">`)}
      ${field('Téléphone du client', `<input name="telephone" type="tel" inputmode="tel" value="${esc(c.telephone)}" placeholder="77 123 45 67">`)}
      ${field('Adresse / quartier', `<input name="adresse" value="${esc(c.adresse)}">`)}
      <div class="grid2">
        ${field('Date de début', `<input type="date" name="dateDebut" value="${esc(c.dateDebut)}">`)}
        ${field('Fin prévue', `<input type="date" name="dateFin" value="${esc(c.dateFin)}">`)}
      </div>
      ${field('Statut', select('statut', STATUTS_CHANTIER, c.statut))}
      ${field(`Montant du marché (${esc(state.settings.devise)})`, `<input name="montant" type="number" inputmode="numeric" min="0" step="any" value="${esc(c.montant)}" placeholder="Vide = total des devis acceptés">`)}
      ${field('Notes', `<textarea name="notes" rows="3" placeholder="Accès, contacts, remarques…">${esc(c.notes)}</textarea>`)}
      <button class="btn primary block">Enregistrer</button>
    </form>`,
    bind(root) {
      $('#f', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = formData(e.target);
        let targetId = id;
        if (id) Object.assign(c, d);
        else { targetId = uid(); state.chantiers.push({ ...d, id: targetId, createdAt: Date.now() }); }
        await save();
        toast('Chantier enregistré');
        go(`#/chantiers/${targetId}`, true);
      });
    },
  };
}

/* ---------- Devis ---------- */
function viewDevisList() {
  const l = filterableList({
    key: 'devis', rows: true,
    chips: [['tous', 'Tous'], ['brouillon', 'Brouillons'], ['envoye', 'Envoyés'], ['accepte', 'Acceptés'], ['refuse', 'Refusés']],
    items: () => byDateDesc(state.devis),
    match: (d, f) => f === 'tous' || d.statut === f,
    text: (d) => [d.numero, d.client, d.objet, chantierById(d.chantierId)?.nom].join(' '),
    render: devisRow,
    summary: (items) => `<span>${items.length} devis</span><span>Total : <b>${money(items.reduce((s, d) => s + devisTotal(d), 0))}</b></span>`,
    empty: 'Aucun devis ici.<br>Touchez <b>+</b> pour en créer un.',
  });
  return { title: 'Devis', html: l.html + `<a class="fab no-print" href="#/devis/new" aria-label="Nouveau devis">+</a>`, bind: l.bind };
}

function ligneHTML(l = {}) {
  return `<div class="ligne">
    <input data-k="designation" list="dl-designations" placeholder="Désignation des travaux" value="${esc(l.designation)}">
    <div class="ligne-nums">
      <input data-k="quantite" type="number" step="any" inputmode="decimal" placeholder="Qté" value="${esc(l.quantite)}">
      <input data-k="unite" list="dl-unites" placeholder="Unité" value="${esc(l.unite)}">
      <input data-k="prixUnitaire" type="number" step="any" inputmode="numeric" placeholder="Prix unitaire" value="${esc(l.prixUnitaire)}">
      <button type="button" class="icon-btn del-ligne" aria-label="Supprimer la ligne">🗑️</button>
    </div>
    <div class="ligne-foot"><small>Montant de la ligne</small><output>—</output></div>
  </div>`;
}

function formDevis(id, params) {
  const preChantier = params.get('chantier') || '';
  const pc = chantierById(preChantier);
  const d = id ? devisById(id) : {
    date: today(), validite: 30, statut: 'brouillon', remise: '',
    chantierId: preChantier, client: pc?.client || '', telephone: pc?.telephone || '', adresse: pc?.adresse || '',
    objet: pc ? pc.nom : '', conditions: state.settings.mentions,
    lignes: [{ quantite: '', unite: 'm²' }],
  };
  if (!d) return notFound();
  const dev = esc(state.settings.devise);

  return {
    title: id ? `Modifier ${d.numero}` : 'Nouveau devis',
    back: id ? `#/devis/${id}` : '#/devis',
    html: `<form class="form" id="f">
      <datalist id="dl-designations">${DESIGNATIONS.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <datalist id="dl-unites">${UNITES.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>

      ${field('Client *', `<input name="client" required value="${esc(d.client)}">`)}
      <div class="grid2">
        ${field('Téléphone', `<input name="telephone" type="tel" inputmode="tel" value="${esc(d.telephone)}">`)}
        ${field('Adresse', `<input name="adresse" value="${esc(d.adresse)}">`)}
      </div>
      ${field('Chantier lié', `<select name="chantierId" id="chantierSel">${chantierOptions(d.chantierId, '— Pas encore de chantier —')}</select>`)}
      ${field('Objet des travaux', `<input name="objet" value="${esc(d.objet)}" placeholder="Ex : Construction R+1, clôture…">`)}
      <div class="grid2">
        ${field('Date', `<input type="date" name="date" value="${esc(d.date)}">`)}
        ${field('Validité (jours)', `<input type="number" name="validite" min="1" inputmode="numeric" value="${esc(d.validite)}">`)}
      </div>
      ${field('Statut', select('statut', STATUTS_DEVIS, d.statut))}

      <div class="form-section">Détail des travaux</div>
      <div id="lignes">${(d.lignes?.length ? d.lignes : [{}]).map(ligneHTML).join('')}</div>
      <button type="button" class="btn block" id="addLigne">+ Ajouter une ligne</button>

      <div class="form-section">Total</div>
      ${field(`Remise (${dev})`, `<input name="remise" type="number" min="0" step="any" inputmode="numeric" value="${esc(d.remise)}" placeholder="0">`)}
      <div class="total-box"><span>Total</span><b id="total">—</b></div>
      ${field('Conditions / mentions', `<textarea name="conditions" rows="3">${esc(d.conditions)}</textarea>`)}
      <button class="btn primary block">Enregistrer le devis</button>
    </form>`,
    bind(root) {
      const box = $('#lignes', root);
      const recalc = () => {
        let st = 0;
        $$('.ligne', box).forEach((row) => {
          const v = num($('[data-k=quantite]', row).value) * num($('[data-k=prixUnitaire]', row).value);
          st += v;
          $('output', row).textContent = money(v);
        });
        $('#total', root).textContent = money(Math.max(0, st - num($('[name=remise]', root).value)));
      };
      box.addEventListener('input', recalc);
      $('[name=remise]', root).addEventListener('input', recalc);
      box.addEventListener('click', (e) => {
        const b = e.target.closest('.del-ligne');
        if (!b) return;
        if ($$('.ligne', box).length === 1) { $$('input', b.closest('.ligne')).forEach((i) => { i.value = ''; }); }
        else b.closest('.ligne').remove();
        recalc();
      });
      $('#addLigne', root).addEventListener('click', () => {
        box.insertAdjacentHTML('beforeend', ligneHTML({ unite: 'm²' }));
        $$('.ligne', box).at(-1).querySelector('input').focus();
      });
      $('#chantierSel', root).addEventListener('change', (e) => {
        const c = chantierById(e.target.value);
        if (!c) return;
        for (const k of ['client', 'telephone', 'adresse']) {
          const inp = $(`[name=${k}]`, root);
          if (!inp.value && c[k]) inp.value = c[k];
        }
        const obj = $('[name=objet]', root);
        if (!obj.value) obj.value = c.nom;
      });
      recalc();

      $('#f', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        const data = formData(e.target);
        data.lignes = $$('.ligne', box).map((row) => ({
          designation: $('[data-k=designation]', row).value.trim(),
          quantite: $('[data-k=quantite]', row).value,
          unite: $('[data-k=unite]', row).value.trim(),
          prixUnitaire: $('[data-k=prixUnitaire]', row).value,
        })).filter((l) => l.designation || num(l.quantite) || num(l.prixUnitaire));
        if (!data.lignes.length) { toast('Ajoutez au moins une ligne'); return; }
        let targetId = id;
        if (id) Object.assign(d, data);
        else {
          const s = state.settings;
          const numero = `D${today().slice(0, 4)}-${String(s.prochainDevis).padStart(3, '0')}`;
          s.prochainDevis = num(s.prochainDevis) + 1;
          targetId = uid();
          state.devis.push({ ...data, id: targetId, numero, createdAt: Date.now() });
        }
        await save();
        toast('Devis enregistré');
        go(`#/devis/${targetId}`, true);
      });
    },
  };
}

function docEntete(titre, lignesDroite) {
  const s = state.settings;
  return `<div class="doc-head">
    <div><h3>${esc(s.entreprise)}</h3><p>${s.adresse ? esc(s.adresse) + '<br>' : ''}${s.telephone ? 'Tél : ' + esc(s.telephone) + '<br>' : ''}${s.ninea ? 'NINEA : ' + esc(s.ninea) : ''}</p></div>
    <div class="doc-title"><h3>${titre}</h3><p>${lignesDroite}</p></div>
  </div>`;
}

function devisDoc(d) {
  const st = devisSousTotal(d), total = devisTotal(d), remise = num(d.remise);
  return `<div class="doc">
    ${docEntete('DEVIS', `N° ${esc(d.numero)}<br>Date : ${fmtDate(d.date)}<br>Valable ${esc(d.validite || 30)} jours`)}
    <div class="doc-client"><strong>Client :</strong> ${esc(d.client)}${d.telephone ? '<br>Tél : ' + esc(d.telephone) : ''}${d.adresse ? '<br>' + esc(d.adresse) : ''}</div>
    ${d.objet ? `<p><strong>Objet :</strong> ${esc(d.objet)}</p>` : ''}
    <div class="table-wrap"><table class="doc-table">
      <thead><tr><th>Désignation</th><th class="n">Qté</th><th>Unité</th><th class="n">P.U.</th><th class="n">Montant</th></tr></thead>
      <tbody>${(d.lignes || []).map((l) => `<tr><td>${esc(l.designation)}</td><td class="n">${fmtNum(l.quantite)}</td><td>${esc(l.unite)}</td><td class="n">${fmtNum(Math.round(num(l.prixUnitaire)))}</td><td class="n">${fmtNum(Math.round(num(l.quantite) * num(l.prixUnitaire)))}</td></tr>`).join('')}</tbody>
      <tfoot>
        ${remise ? `<tr><td colspan="4" class="n">Sous-total</td><td class="n">${money(st)}</td></tr><tr><td colspan="4" class="n">Remise</td><td class="n">− ${money(remise)}</td></tr>` : ''}
        <tr class="grand"><td colspan="4" class="n">TOTAL</td><td class="n">${money(total)}</td></tr>
      </tfoot>
    </table></div>
    <p class="doc-words">Arrêté le présent devis à la somme de : <strong>${esc(montantEnLettres(total))}</strong>.</p>
    ${d.conditions ? `<div class="doc-cond">${esc(d.conditions)}</div>` : ''}
    <div class="doc-sign"><div>Le client<br><small>(Bon pour accord)</small></div><div>L'entrepreneur<br><small>${esc(state.settings.proprietaire)}</small></div></div>
  </div>`;
}

function devisTexte(d) {
  const s = state.settings;
  const lignes = (d.lignes || []).map((l) => `• ${l.designation} : ${fmtNum(l.quantite)} ${l.unite} × ${fmtNum(l.prixUnitaire)} = ${money(num(l.quantite) * num(l.prixUnitaire))}`).join('\n');
  return `*DEVIS N° ${d.numero}* — ${s.entreprise}\nDate : ${fmtDate(d.date)}\nClient : ${d.client}\n${d.objet ? 'Objet : ' + d.objet + '\n' : ''}\n${lignes}\n${num(d.remise) ? `\nRemise : − ${money(d.remise)}` : ''}\n*TOTAL : ${money(devisTotal(d))}*\n\n${d.conditions || ''}\n\n${s.proprietaire}${s.telephone ? ' — ' + s.telephone : ''}`;
}

function viewDevis(id) {
  const d = devisById(id);
  if (!d) return notFound();
  const c = chantierById(d.chantierId);
  return {
    title: `Devis ${d.numero}`, back: c ? `#/chantiers/${c.id}` : '#/devis',
    html: `
    <div class="card no-print">
      <div class="card-head"><span>Statut</span>
        <select id="statut" style="width:auto;padding:6px 8px">${Object.entries(STATUTS_DEVIS).map(([v, l]) => `<option value="${v}" ${v === d.statut ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      ${c ? `<small>Chantier : <a href="#/chantiers/${c.id}">${esc(c.nom)}</a></small>` : ''}
      <div class="actions">
        <button class="btn primary" id="print">🖨️ Imprimer / PDF</button>
        ${d.telephone ? `<a class="btn green" href="${waLink(d.telephone, devisTexte(d))}" target="_blank" rel="noopener">WhatsApp</a>` : `<button class="btn" id="share">Partager</button>`}
        <a class="btn" href="#/devis/${id}/edit">✏️ Modifier</a>
        <button class="btn" id="dup">Dupliquer</button>
        ${c ? `<a class="btn" href="#/paiements/new?type=entree&chantier=${c.id}&devis=${id}">💰 Encaisser</a>` : `<button class="btn" id="toChantier">🏗️ Créer le chantier</button>`}
        <button class="btn danger" id="del">Supprimer</button>
      </div>
    </div>
    ${devisDoc(d)}`,
    bind(root) {
      $('#statut', root).addEventListener('change', async (e) => {
        d.statut = e.target.value;
        await save();
        toast('Statut mis à jour');
        if (d.statut === 'accepte' && !d.chantierId && confirm('Devis accepté 🎉\nCréer le chantier correspondant maintenant ?')) creerChantierDepuisDevis(d);
      });
      $('#print', root).addEventListener('click', () => window.print());
      $('#share', root)?.addEventListener('click', async () => {
        const text = devisTexte(d);
        if (navigator.share) { try { await navigator.share({ title: `Devis ${d.numero}`, text }); } catch (e) { /* annulé */ } }
        else { await navigator.clipboard?.writeText(text); toast('Devis copié'); }
      });
      $('#toChantier', root)?.addEventListener('click', () => creerChantierDepuisDevis(d));
      $('#dup', root).addEventListener('click', async () => {
        const s = state.settings;
        const copy = structuredClone(d);
        copy.id = uid();
        copy.numero = `D${today().slice(0, 4)}-${String(s.prochainDevis).padStart(3, '0')}`;
        s.prochainDevis = num(s.prochainDevis) + 1;
        Object.assign(copy, { date: today(), statut: 'brouillon', createdAt: Date.now() });
        state.devis.push(copy);
        await save();
        toast('Devis dupliqué');
        go(`#/devis/${copy.id}/edit`);
      });
      $('#del', root).addEventListener('click', async () => {
        if (!confirm(`Supprimer le devis ${d.numero} ?`)) return;
        state.devis = state.devis.filter((x) => x.id !== id);
        state.paiements.forEach((p) => { if (p.devisId === id) p.devisId = ''; });
        await save();
        toast('Devis supprimé');
        go('#/devis', true);
      });
    },
  };
}

async function creerChantierDepuisDevis(d) {
  const c = {
    id: uid(), createdAt: Date.now(),
    nom: d.objet || `Chantier ${d.client}`, client: d.client, telephone: d.telephone, adresse: d.adresse,
    statut: 'prevu', dateDebut: today(), dateFin: '', montant: '', notes: `Créé depuis le devis ${d.numero}`,
  };
  state.chantiers.push(c);
  d.chantierId = c.id;
  d.statut = 'accepte';
  await save();
  toast('Chantier créé');
  go(`#/chantiers/${c.id}`);
}

/* ---------- Paiements ---------- */
function viewPaiements() {
  const mois = today().slice(0, 7);
  const l = filterableList({
    key: 'paiements', rows: true,
    chips: [['tous', 'Tout'], ['entree', 'Reçus'], ['sortie', 'Dépenses'], ['mois', 'Ce mois']],
    items: () => byDateDesc(state.paiements),
    match: (p, f) => f === 'tous' || (f === 'mois' ? (p.date || '').startsWith(mois) : p.type === f),
    text: (p) => [p.libelle, p.mode, p.categorie, p.notes, chantierById(p.chantierId)?.nom, chantierById(p.chantierId)?.client].join(' '),
    render: paiementRow,
    summary: (items) => {
      const e = sumMontant(items.filter((p) => p.type === 'entree')), s = sumMontant(items.filter((p) => p.type === 'sortie'));
      return `<span>Reçu : <b class="pos">${money(e)}</b></span><span>Dépensé : <b class="neg">${money(s)}</b></span><span>Solde : <b class="${e - s >= 0 ? 'pos' : 'neg'}">${money(e - s)}</b></span>`;
    },
    empty: 'Aucun mouvement ici.<br>Touchez <b>+</b> pour enregistrer un paiement.',
  });
  return { title: 'Paiements', html: l.html + `<a class="fab no-print" href="#/paiements/new" aria-label="Nouveau paiement">+</a>`, bind: l.bind };
}

function formPaiement(id, params) {
  const p = id ? paiementById(id) : {
    type: params.get('type') || 'entree', date: today(), chantierId: params.get('chantier') || '',
    devisId: params.get('devis') || '', mode: 'Espèces', categorie: 'Matériaux', ouvrierId: params.get('ouvrier') || '',
  };
  const ouvPre = !id && p.ouvrierId ? state.ouvriers.find((o) => o.id === p.ouvrierId) : null;
  if (ouvPre) {
    p.categorie = "Main-d'œuvre";
    p.libelle = 'Paie ' + ouvPre.nom;
    const r = ouvrierStats(ouvPre).reste;
    if (r > 0) p.montant = Math.round(r);
    const dernier = byDateDesc(state.pointages.filter((x) => x.ouvrierId === ouvPre.id))[0];
    if (!p.chantierId && dernier) p.chantierId = dernier.chantierId;
  }
  const ouvOpts = `<option value="">— Aucun —</option>` + state.ouvriers
    .map((o) => `<option value="${o.id}" ${o.id === p.ouvrierId ? 'selected' : ''}>${esc(o.nom)}${o.metier ? ' · ' + esc(o.metier) : ''}</option>`).join('');
  if (!p) return notFound();
  const devisOpts = `<option value="">— Aucun —</option>` + byDateDesc(state.devis)
    .map((d) => `<option value="${d.id}" data-ch="${d.chantierId || ''}" ${d.id === p.devisId ? 'selected' : ''}>${esc(d.numero)} · ${esc(d.client)} · ${money(devisTotal(d))}</option>`).join('');
  const seg = (v, l) => `<label><input type="radio" name="type" value="${v}" ${p.type === v ? 'checked' : ''}><span>${l}</span></label>`;

  return {
    title: id ? 'Modifier le mouvement' : 'Nouveau mouvement',
    back: id ? (p.type === 'entree' ? `#/paiements/${id}` : '#/paiements') : params.get('ouvrier') ? `#/ouvriers/${params.get('ouvrier')}` : (p.chantierId ? `#/chantiers/${p.chantierId}` : '#/paiements'),
    html: `<form class="form" id="f">
      <div class="segmented">${seg('entree', '💰 Paiement reçu')}${seg('sortie', '🧾 Dépense')}</div>
      ${field(`Montant (${esc(state.settings.devise)}) *`, `<input name="montant" type="number" inputmode="numeric" min="0" step="any" required value="${esc(p.montant)}" style="font-size:1.3rem;font-weight:700">`)}
      <div class="grid2">
        ${field('Date', `<input type="date" name="date" value="${esc(p.date)}">`)}
        ${field('Mode', select('mode', MODES, p.mode))}
      </div>
      ${field('Chantier', `<select name="chantierId" id="chSel">${chantierOptions(p.chantierId)}</select>`)}
      ${field('Devis concerné', `<select name="devisId" id="dvSel">${devisOpts}</select>`, 'only-entree')}
      ${field('Catégorie', select('categorie', CATEGORIES, p.categorie, 'id="catSel"'), 'only-sortie')}
      ${field('Ouvrier payé (si paie / avance)', `<select name="ouvrierId" id="ouvSel">${ouvOpts}</select>`, 'only-sortie')}
      ${field('Libellé', `<input name="libelle" value="${esc(p.libelle)}" id="libelle">`)}
      ${field('Notes', `<textarea name="notes" rows="2">${esc(p.notes)}</textarea>`)}
      <button class="btn primary block">Enregistrer</button>
      ${id ? `<button type="button" class="btn danger block" id="del" style="margin-top:10px">Supprimer</button>` : ''}
    </form>`,
    bind(root) {
      const f = $('#f', root);
      const sync = () => {
        const t = f.type.value;
        $$('.only-entree', root).forEach((x) => { x.hidden = t !== 'entree'; });
        $$('.only-sortie', root).forEach((x) => { x.hidden = t !== 'sortie'; });
        $('#libelle', root).placeholder = t === 'entree' ? 'Ex : Avance, 2e tranche, solde…' : 'Ex : 50 sacs de ciment, paie manœuvres…';
      };
      $$('[name=type]', root).forEach((r) => r.addEventListener('change', sync));
      $('#ouvSel', root).addEventListener('change', (e) => {
        const o = state.ouvriers.find((x) => x.id === e.target.value);
        if (!o) return;
        $('#catSel', root).value = "Main-d'œuvre";
        const lib = $('#libelle', root);
        if (!lib.value || lib.value.startsWith('Paie ')) lib.value = 'Paie ' + o.nom;
      });
      $('#dvSel', root).addEventListener('change', (e) => {
        const ch = e.target.selectedOptions[0]?.dataset.ch;
        if (ch && !$('#chSel', root).value) $('#chSel', root).value = ch;
      });
      sync();
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = formData(f);
        if (d.type === 'entree') { d.categorie = ''; d.ouvrierId = ''; } else d.devisId = '';
        let targetId = id;
        if (id) Object.assign(p, d);
        else { targetId = uid(); state.paiements.push({ ...d, id: targetId, createdAt: Date.now() }); }
        await save();
        toast(d.type === 'entree' ? 'Paiement enregistré' : 'Dépense enregistrée');
        if (d.type === 'entree') go(`#/paiements/${targetId}`, true);
        else if (params.get('ouvrier') && d.ouvrierId) go(`#/ouvriers/${d.ouvrierId}`, true);
        else go(d.chantierId ? `#/chantiers/${d.chantierId}` : '#/paiements', true);
      });
      $('#del', root)?.addEventListener('click', async () => {
        if (!confirm('Supprimer ce mouvement ?')) return;
        state.paiements = state.paiements.filter((x) => x.id !== id);
        await save();
        toast('Supprimé');
        go(p.chantierId ? `#/chantiers/${p.chantierId}` : '#/paiements', true);
      });
    },
  };
}

function viewPaiement(id) {
  const p = paiementById(id);
  if (!p) return notFound();
  if (p.type !== 'entree') return formPaiement(id, new URLSearchParams());
  const c = chantierById(p.chantierId);
  const d = devisById(p.devisId);
  const st = c ? chantierStats(c) : null;
  const numero = `R${(p.date || '').replace(/-/g, '')}-${id.slice(-4).toUpperCase()}`;
  const client = c?.client || d?.client || '';
  const tel = c?.telephone || d?.telephone || '';
  const texte = `*REÇU N° ${numero}* — ${state.settings.entreprise}\nDate : ${fmtDate(p.date)}\nReçu de : ${client}\nMontant : *${money(p.montant)}* (${p.mode})\n${c ? 'Chantier : ' + c.nom + '\n' : ''}${p.libelle ? 'Motif : ' + p.libelle + '\n' : ''}${st && st.contrat ? `\nTotal reçu : ${money(st.encaisse)} / ${money(st.contrat)}\nReste à payer : *${money(st.reste)}*` : ''}\n\nMerci pour votre confiance.\n${state.settings.proprietaire}`;

  return {
    title: 'Reçu de paiement', back: c ? `#/chantiers/${c.id}` : '#/paiements',
    html: `
    <div class="actions no-print">
      <button class="btn primary" id="print">🖨️ Imprimer / PDF</button>
      ${tel ? `<a class="btn green" href="${waLink(tel, texte)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
      <a class="btn" href="#/paiements/${id}/edit">✏️ Modifier</a>
    </div>
    <div class="doc">
      ${docEntete('REÇU', `N° ${numero}<br>Date : ${fmtDate(p.date)}`)}
      <p>Reçu de <strong>${esc(client || '………………………')}</strong> la somme de :</p>
      <div class="doc-big">${money(p.montant)}</div>
      <p style="text-align:center"><em>${esc(montantEnLettres(p.montant))}</em></p>
      <table class="doc-table"><tbody>
        <tr><td>Mode de paiement</td><td class="n">${esc(p.mode)}</td></tr>
        ${p.libelle ? `<tr><td>Motif</td><td class="n">${esc(p.libelle)}</td></tr>` : ''}
        ${c ? `<tr><td>Chantier</td><td class="n">${esc(c.nom)}</td></tr>` : ''}
        ${d ? `<tr><td>Devis</td><td class="n">${esc(d.numero)}</td></tr>` : ''}
        ${st && st.contrat ? `<tr><td>Montant du marché</td><td class="n">${money(st.contrat)}</td></tr>
        <tr><td>Total déjà reçu</td><td class="n">${money(st.encaisse)}</td></tr>
        <tr><td><strong>Reste à payer</strong></td><td class="n"><strong>${money(st.reste)}</strong></td></tr>` : ''}
      </tbody></table>
      ${p.notes ? `<p class="doc-cond">${esc(p.notes)}</p>` : ''}
      <div class="doc-sign"><div>Le client</div><div>Pour ${esc(state.settings.entreprise)}<br><small>${esc(state.settings.proprietaire)}</small></div></div>
    </div>`,
    bind(root) { $('#print', root).addEventListener('click', () => window.print()); },
  };
}

/* ---------- Ouvriers ---------- */
const METIERS = ['Maçon', 'Manœuvre', 'Ferrailleur', 'Coffreur', 'Carreleur', 'Plombier', 'Électricien', 'Peintre', 'Menuisier', 'Chef d’équipe', 'Autre'];
const TYPES_PAIE = { jour: 'À la journée', tache: 'À la tâche / forfait' };
const PRESENCES = [['0', 'Absent'], ['0.5', '½ journée'], ['1', 'Journée']];

const ouvrierById = (id) => state.ouvriers.find((o) => o.id === id);
const actifsOuvriers = () => state.ouvriers.filter((o) => o.actif !== 'non');

function ouvrierStats(o) {
  const travaux = state.pointages.filter((p) => p.ouvrierId === o.id);
  const paies = state.paiements.filter((p) => p.type === 'sortie' && p.ouvrierId === o.id);
  const jours = travaux.reduce((s, p) => s + num(p.jours), 0);
  const du = sumMontant(travaux);
  const paye = sumMontant(paies);
  return { travaux, paies, jours, du, paye, reste: du - paye };
}

function resteLabel(r) {
  if (Math.round(r) > 0) return `<b class="warn">${money(r)}</b> à payer`;
  if (Math.round(r) < 0) return `<b class="pos">${money(-r)}</b> d'avance`;
  return `<b class="pos">À jour</b>`;
}

function ouvrierCard(o) {
  const st = ouvrierStats(o);
  return `<a class="card link" href="#/ouvriers/${o.id}">
    <div class="card-head"><strong>👷 ${esc(o.nom)}</strong>${o.actif === 'non' ? badge('suspendu', 'Inactif') : ''}</div>
    <small>${esc(o.metier || '')} · ${o.typePaie === 'tache' ? 'À la tâche' : money(o.tarif) + ' / jour'}</small>
    <small style="margin-top:4px">${fmtNum(st.jours)} jour(s) · ${resteLabel(st.reste)}</small>
  </a>`;
}

function viewOuvriers() {
  const l = filterableList({
    key: 'ouvriers',
    chips: [['actifs', 'Actifs'], ['apayer', 'À payer'], ['tous', 'Tous']],
    items: () => [...state.ouvriers].sort((a, b) => a.nom.localeCompare(b.nom, 'fr')),
    match: (o, f) => f === 'tous' || (f === 'actifs' ? o.actif !== 'non' : Math.round(ouvrierStats(o).reste) > 0),
    text: (o) => [o.nom, o.metier, o.telephone].join(' '),
    render: ouvrierCard,
    summary: (items) => {
      const r = items.reduce((s, o) => s + Math.max(0, ouvrierStats(o).reste), 0);
      return `<span>${items.length} ouvrier(s)</span>${r ? `<span>Total à payer : <b class="warn">${money(r)}</b></span>` : ''}`;
    },
    empty: 'Aucun ouvrier ici.<br>Touchez <b>+</b> pour ajouter un ouvrier.',
  });
  return {
    title: 'Ouvriers',
    html: `<a class="btn primary block" href="#/pointage" style="margin-bottom:12px">📋 Faire le pointage du jour</a>` + l.html
      + `<a class="fab no-print" href="#/ouvriers/new" aria-label="Nouvel ouvrier">+</a>`,
    bind: l.bind,
  };
}

function formOuvrier(id) {
  const o = id ? ouvrierById(id) : { metier: 'Maçon', typePaie: 'jour', actif: 'oui' };
  if (!o) return notFound();
  return {
    title: id ? "Modifier l'ouvrier" : 'Nouvel ouvrier',
    back: id ? `#/ouvriers/${id}` : '#/ouvriers',
    html: `<form class="form" id="f">
      ${field('Nom complet *', `<input name="nom" required value="${esc(o.nom)}">`)}
      ${field('Téléphone', `<input name="telephone" type="tel" inputmode="tel" value="${esc(o.telephone)}">`)}
      ${field('Métier', select('metier', METIERS, o.metier))}
      ${field('Mode de paie', select('typePaie', TYPES_PAIE, o.typePaie, 'id="typePaie"'))}
      ${field(`Tarif journalier (${esc(state.settings.devise)})`, `<input name="tarif" type="number" min="0" step="any" inputmode="numeric" value="${esc(o.tarif)}" placeholder="Ex : 7000">`, 'only-jour')}
      ${field('Statut', select('actif', { oui: 'Actif', non: 'Inactif (ne travaille plus)' }, o.actif))}
      ${field('Notes', `<textarea name="notes" rows="2" placeholder="Quartier, CNI, contact d'urgence…">${esc(o.notes)}</textarea>`)}
      <button class="btn primary block">Enregistrer</button>
      ${id ? `<button type="button" class="btn danger block" id="del" style="margin-top:10px">Supprimer</button>` : ''}
    </form>`,
    bind(root) {
      const sync = () => { $$('.only-jour', root).forEach((x) => { x.hidden = $('#typePaie', root).value !== 'jour'; }); };
      $('#typePaie', root).addEventListener('change', sync);
      sync();
      $('#f', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = formData(e.target);
        let targetId = id;
        if (id) Object.assign(o, d);
        else { targetId = uid(); state.ouvriers.push({ ...d, id: targetId, createdAt: Date.now() }); }
        await save();
        toast('Ouvrier enregistré');
        go(`#/ouvriers/${targetId}`, true);
      });
      $('#del', root)?.addEventListener('click', async () => {
        if (!confirm(`Supprimer ${o.nom} ?\n\nSes pointages seront supprimés. Les paiements déjà faits restent dans les dépenses.\n(Astuce : vous pouvez plutôt le passer en « Inactif ».)`)) return;
        state.ouvriers = state.ouvriers.filter((x) => x.id !== id);
        state.pointages = state.pointages.filter((p) => p.ouvrierId !== id);
        await save();
        toast('Ouvrier supprimé');
        go('#/ouvriers', true);
      });
    },
  };
}

function viewOuvrier(id) {
  const o = ouvrierById(id);
  if (!o) return notFound();
  const st = ouvrierStats(o);
  const lignes = byDateDesc([
    ...st.travaux.map((t) => ({ ...t, _k: 'travail' })),
    ...st.paies.map((p) => ({ ...p, _k: 'paie' })),
  ]);
  const ligne = (x) => {
    const c = chantierById(x.chantierId);
    if (x._k === 'paie') {
      return `<a class="row" href="#/paiements/${x.id}"><div class="row-main"><strong>💵 ${esc(x.libelle || 'Paiement')}</strong>
        <small>${fmtDate(x.date)} · ${esc(x.mode || '')}${c ? ' · ' + esc(c.nom) : ''}</small></div>
        <div class="amount pos">payé ${money(x.montant)}</div></a>`;
    }
    const quoi = x.libelle ? esc(x.libelle) : (num(x.jours) === 0.5 ? '½ journée' : `${fmtNum(x.jours)} journée(s)`);
    return `<div class="row"><div class="row-main"><strong>🧱 ${quoi}</strong>
      <small>${fmtDate(x.date)} · ${esc(c ? c.nom : 'Sans chantier')}${x.jours ? ' · ' + money(x.tarif) + '/j' : ''}</small></div>
      <div style="display:flex;align-items:center;gap:4px"><span class="amount">${money(x.montant)}</span>
      <button class="icon-btn" data-delpt="${x.id}" aria-label="Supprimer" style="width:32px;height:32px;font-size:1rem">✕</button></div></div>`;
  };
  const texte = `Bonjour ${o.nom},\nVoici votre relevé (${state.settings.entreprise}) :\n• Jours travaillés : ${fmtNum(st.jours)}\n• Total gagné : ${money(st.du)}\n• Déjà payé : ${money(st.paye)}\n• ${st.reste >= 0 ? 'Reste à payer : ' + money(st.reste) : 'Avance reçue : ' + money(-st.reste)}\n\n${state.settings.proprietaire}`;

  return {
    title: o.nom, back: '#/ouvriers',
    html: `
    <div class="card">
      <div class="card-head"><strong style="font-size:1.1rem">👷 ${esc(o.nom)}</strong>${o.actif === 'non' ? badge('suspendu', 'Inactif') : badge('termine', 'Actif')}</div>
      <div>${esc(o.metier || '')} · ${o.typePaie === 'tache' ? 'Payé à la tâche' : money(o.tarif) + ' / jour'}</div>
      ${o.telephone ? `<div class="info-line">📞 ${esc(o.telephone)}
        <a class="btn small" href="tel:${esc(o.telephone)}">Appeler</a>
        <a class="btn small" href="${waLink(o.telephone, texte)}" target="_blank" rel="noopener">Envoyer son relevé</a></div>` : ''}
      ${o.notes ? `<small class="notes" style="margin-top:6px">${esc(o.notes)}</small>` : ''}
    </div>
    <div class="stats">
      ${stat('Jours travaillés', fmtNum(st.jours))}
      ${stat('Total gagné', money(st.du))}
      ${stat('Déjà payé', money(st.paye), 'pos')}
      ${st.reste >= 0 ? stat('Reste à lui payer', money(st.reste), 'warn') : stat("Avance (il doit du travail)", money(-st.reste), 'pos')}
    </div>
    <div class="actions">
      <a class="btn green" href="#/paiements/new?type=sortie&ouvrier=${id}">💵 Payer / Avance</a>
      <a class="btn" href="#/pointage">📋 Pointage</a>
      <a class="btn" href="#/ouvriers/${id}/tache">+ Tâche à forfait</a>
    </div>
    <h2>Historique</h2>
    ${lignes.length ? `<div class="rows">${lignes.map(ligne).join('')}</div>` : `<p class="empty">Aucun travail ni paiement enregistré.</p>`}
    <div class="actions"><a class="btn" href="#/ouvriers/${id}/edit">✏️ Modifier</a></div>`,
    bind(root) {
      root.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-delpt]');
        if (!b || !confirm('Supprimer cette ligne de travail ?')) return;
        state.pointages = state.pointages.filter((p) => p.id !== b.dataset.delpt);
        await save();
        toast('Supprimé');
        render();
      });
    },
  };
}

function formTache(id) {
  const o = ouvrierById(id);
  if (!o) return notFound();
  const enCours = state.chantiers.find((c) => c.statut === 'en_cours');
  return {
    title: `Tâche · ${o.nom}`, back: `#/ouvriers/${id}`,
    html: `<form class="form" id="f">
      <p class="muted" style="margin-top:0">Travail payé au forfait (ex : « Pose carrelage salon », « Élévation 40 m² »). Le montant s'ajoute à ce qui lui est dû.</p>
      ${field('Travail réalisé *', `<input name="libelle" required placeholder="Ex : Enduit façade">`)}
      ${field(`Montant convenu (${esc(state.settings.devise)}) *`, `<input name="montant" type="number" min="0" step="any" inputmode="numeric" required>`)}
      <div class="grid2">
        ${field('Date', `<input type="date" name="date" value="${today()}">`)}
        ${field('Chantier', `<select name="chantierId">${chantierOptions(enCours?.id || '')}</select>`)}
      </div>
      <button class="btn primary block">Enregistrer</button>
    </form>`,
    bind(root) {
      $('#f', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = formData(e.target);
        state.pointages.push({ ...d, id: uid(), ouvrierId: id, jours: '', tarif: '', createdAt: Date.now() });
        await save();
        toast('Tâche enregistrée');
        go(`#/ouvriers/${id}`, true);
      });
    },
  };
}

function viewPointage(params) {
  const date = params.get('date') || today();
  const defCh = state.chantiers.find((c) => c.statut === 'en_cours');
  const chantierId = params.has('chantier') ? params.get('chantier') : (defCh?.id || '');
  const ouvriers = actifsOuvriers().filter((o) => o.typePaie !== 'tache').sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  const existants = state.pointages.filter((p) => p.date === date && p.chantierId === chantierId && num(p.jours) > 0);
  const ailleurs = (oid) => state.pointages.filter((p) => p.date === date && p.ouvrierId === oid && p.chantierId !== chantierId && num(p.jours) > 0)
    .map((p) => chantierById(p.chantierId)?.nom || 'autre chantier');

  const ligne = (o) => {
    const ex = existants.find((p) => p.ouvrierId === o.id);
    const val = ex ? String(num(ex.jours)) : '0';
    const tarif = ex ? ex.tarif : o.tarif;
    const autres = ailleurs(o.id);
    return `<div class="card pt" data-id="${o.id}">
      <div class="card-head"><strong>${esc(o.nom)}</strong><small>${esc(o.metier || '')}</small></div>
      ${autres.length ? `<small class="warn">⚠️ Déjà pointé ce jour sur : ${esc(autres.join(', '))}</small>` : ''}
      <div class="segmented seg3">${PRESENCES.map(([v, l]) => `<label><input type="radio" name="p-${o.id}" value="${v}" ${v === val ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
      <div class="pt-foot"><label>Tarif/jour <input type="number" class="tarif" min="0" step="any" inputmode="numeric" value="${esc(tarif)}"></label><output>—</output></div>
    </div>`;
  };

  return {
    title: 'Pointage', back: chantierId ? `#/chantiers/${chantierId}` : '#/ouvriers',
    html: `
    <div class="form" style="margin-bottom:12px">
      <div class="grid2">
        ${field('Jour', `<input type="date" id="ptDate" value="${esc(date)}">`)}
        ${field('Chantier', `<select id="ptCh">${chantierOptions(chantierId)}</select>`)}
      </div>
      <div class="actions" style="margin:0">
        <button type="button" class="btn small" id="tousPresents">✅ Tous présents</button>
        <button type="button" class="btn small" id="tousAbsents">Tous absents</button>
      </div>
    </div>
    ${ouvriers.length ? ouvriers.map(ligne).join('') : `<p class="empty">Aucun ouvrier payé à la journée.<br><br><a class="btn" href="#/ouvriers/new">+ Ajouter un ouvrier</a></p>`}
    ${ouvriers.length ? `<div class="total-box"><span><span id="nbPresents">0</span> présent(s)</span><b id="ptTotal">—</b></div>
    <button class="btn primary block" id="ptSave">Enregistrer le pointage</button>` : ''}`,
    bind(root) {
      const reload = () => go(`#/pointage?date=${$('#ptDate', root).value}&chantier=${$('#ptCh', root).value}`, true);
      $('#ptDate', root).addEventListener('change', reload);
      $('#ptCh', root).addEventListener('change', reload);
      const cards = () => $$('.pt', root);
      const recalc = () => {
        let total = 0, n = 0;
        cards().forEach((c) => {
          const j = num($('input[type=radio]:checked', c)?.value);
          const m = j * num($('.tarif', c).value);
          total += m; n += j > 0 ? 1 : 0;
          $('output', c).textContent = j ? money(m) : '—';
          c.style.opacity = j ? 1 : 0.65;
        });
        if ($('#ptTotal', root)) { $('#ptTotal', root).textContent = money(total); $('#nbPresents', root).textContent = n; }
      };
      root.addEventListener('change', recalc);
      root.addEventListener('input', recalc);
      const setAll = (v) => { cards().forEach((c) => { $(`input[value="${v}"]`, c).checked = true; }); recalc(); };
      $('#tousPresents', root).addEventListener('click', () => setAll('1'));
      $('#tousAbsents', root).addEventListener('click', () => setAll('0'));
      recalc();
      $('#ptSave', root)?.addEventListener('click', async () => {
        const d = $('#ptDate', root).value, ch = $('#ptCh', root).value;
        if (!d) { toast('Choisissez un jour'); return; }
        if (!ch && !confirm('Aucun chantier choisi. Enregistrer quand même ?')) return;
        state.pointages = state.pointages.filter((p) => !(p.date === d && p.chantierId === ch && num(p.jours) > 0 && cards().some((c) => c.dataset.id === p.ouvrierId)));
        let n = 0;
        cards().forEach((c) => {
          const j = num($('input[type=radio]:checked', c)?.value);
          if (!j) return;
          const tarif = num($('.tarif', c).value);
          state.pointages.push({ id: uid(), date: d, chantierId: ch, ouvrierId: c.dataset.id, jours: j, tarif, montant: j * tarif, createdAt: Date.now() });
          n++;
        });
        await save();
        toast(`Pointage enregistré (${n} présent${n > 1 ? 's' : ''})`);
        go(ch ? `#/chantiers/${ch}` : '#/ouvriers', true);
      });
    },
  };
}

/* ---------- Matériel ---------- */
function bindMaterielQty(root, redraw) {
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-dq]');
    if (!b) return;
    const m = materielById(b.dataset.id);
    if (!m) return;
    m.quantite = Math.max(0, num(m.quantite) + num(b.dataset.dq));
    await save();
    redraw();
  });
}

function viewMateriel() {
  const l = filterableList({
    key: 'materiel',
    chips: [['tous', 'Tout'], ['outil', 'Outils & machines'], ['materiau', 'Matériaux'], ['depot', 'Au dépôt'], ['bas', 'Stock bas']],
    items: () => [...state.materiels].sort((a, b) => a.nom.localeCompare(b.nom, 'fr')),
    match: (m, f) => f === 'tous' || (f === 'depot' ? !m.emplacement : f === 'bas' ? isStockBas(m) : m.type === f),
    text: (m) => [m.nom, m.etat, m.notes, chantierById(m.emplacement)?.nom].join(' '),
    render: materielCard,
    summary: (items) => {
      const v = items.reduce((s, m) => s + num(m.quantite) * num(m.prixUnitaire), 0);
      return `<span>${items.length} article(s)</span>${v ? `<span>Valeur estimée : <b>${money(v)}</b></span>` : ''}`;
    },
    onListClick: async (e, draw) => {
      const b = e.target.closest('[data-dq]');
      if (!b) return;
      const m = materielById(b.dataset.id);
      if (!m) return;
      m.quantite = Math.max(0, num(m.quantite) + num(b.dataset.dq));
      await save();
      draw();
    },
    empty: 'Aucun matériel ici.<br>Touchez <b>+</b> pour ajouter un outil ou un matériau.',
  });
  return { title: 'Matériel', html: l.html + `<a class="fab no-print" href="#/materiel/new" aria-label="Nouveau matériel">+</a>`, bind: l.bind };
}

function formMateriel(id, params) {
  const m = id ? materielById(id) : { type: 'outil', quantite: 1, unite: 'u', etat: 'Bon état', emplacement: params.get('chantier') || '' };
  if (!m) return notFound();
  const seg = (v, l) => `<label><input type="radio" name="type" value="${v}" ${m.type === v ? 'checked' : ''}><span>${l}</span></label>`;
  return {
    title: id ? 'Modifier le matériel' : 'Nouveau matériel',
    back: '#/materiel',
    html: `<form class="form" id="f">
      <datalist id="dl-unites">${UNITES.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <div class="segmented">${seg('outil', '🛠️ Outil / machine')}${seg('materiau', '🧱 Matériau')}</div>
      ${field('Nom *', `<input name="nom" required value="${esc(m.nom)}" id="nom">`)}
      <div class="grid2">
        ${field('Quantité', `<input name="quantite" type="number" step="any" min="0" inputmode="decimal" value="${esc(m.quantite)}">`)}
        ${field('Unité', `<input name="unite" list="dl-unites" value="${esc(m.unite)}">`)}
      </div>
      ${field(`Prix unitaire (${esc(state.settings.devise)})`, `<input name="prixUnitaire" type="number" step="any" min="0" inputmode="numeric" value="${esc(m.prixUnitaire)}">`)}
      ${field('Où se trouve-t-il ?', `<select name="emplacement">${chantierOptions(m.emplacement, '🏠 Au dépôt')}</select>`)}
      ${field('État', select('etat', ETATS, m.etat), 'only-outil')}
      ${field('Alerte si quantité ≤', `<input name="seuil" type="number" step="any" min="0" inputmode="decimal" value="${esc(m.seuil)}" placeholder="Ex : 10">`, 'only-materiau')}
      ${field('Notes', `<textarea name="notes" rows="2" placeholder="N° de série, prêté à…">${esc(m.notes)}</textarea>`)}
      <button class="btn primary block">Enregistrer</button>
      ${id ? `<button type="button" class="btn danger block" id="del" style="margin-top:10px">Supprimer</button>` : ''}
    </form>`,
    bind(root) {
      const f = $('#f', root);
      const sync = () => {
        const t = f.type.value;
        $$('.only-outil', root).forEach((x) => { x.hidden = t !== 'outil'; });
        $$('.only-materiau', root).forEach((x) => { x.hidden = t !== 'materiau'; });
        $('#nom', root).placeholder = t === 'outil' ? 'Ex : Bétonnière, brouette, niveau…' : 'Ex : Ciment 50 kg, fer de 10…';
      };
      $$('[name=type]', root).forEach((r) => r.addEventListener('change', sync));
      sync();
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = formData(f);
        if (d.type === 'outil') d.seuil = ''; else d.etat = '';
        if (id) Object.assign(m, d);
        else state.materiels.push({ ...d, id: uid(), createdAt: Date.now() });
        await save();
        toast('Matériel enregistré');
        go(params.get('chantier') ? `#/chantiers/${params.get('chantier')}` : '#/materiel', true);
      });
      $('#del', root)?.addEventListener('click', async () => {
        if (!confirm(`Supprimer « ${m.nom} » ?`)) return;
        state.materiels = state.materiels.filter((x) => x.id !== id);
        await save();
        toast('Supprimé');
        go('#/materiel', true);
      });
    },
  };
}

/* ---------- Réglages ---------- */
function viewReglages() {
  const s = state.settings;
  const bk = s.derniereSauvegarde ? new Date(s.derniereSauvegarde).toLocaleString('fr-FR') : 'jamais';
  return {
    title: 'Réglages', back: '#/',
    html: `<form class="form" id="f">
      <div class="form-section" style="margin-top:0;border:0;padding:0">Mon entreprise (apparaît sur les devis et reçus)</div>
      ${field("Nom de l'entreprise", `<input name="entreprise" value="${esc(s.entreprise)}">`)}
      ${field('Nom du responsable', `<input name="proprietaire" value="${esc(s.proprietaire)}">`)}
      ${field('Téléphone', `<input name="telephone" type="tel" value="${esc(s.telephone)}">`)}
      ${field('Adresse', `<input name="adresse" value="${esc(s.adresse)}">`)}
      ${field('NINEA / RCCM (facultatif)', `<input name="ninea" value="${esc(s.ninea)}">`)}
      <div class="grid2">
        ${field('Devise', `<input name="devise" value="${esc(s.devise)}">`)}
        ${field('Indicatif pays', `<input name="indicatif" inputmode="numeric" value="${esc(s.indicatif)}">`)}
      </div>
      ${field('Conditions par défaut des devis', `<textarea name="mentions" rows="3">${esc(s.mentions)}</textarea>`)}
      ${field('Prochain numéro de devis', `<input name="prochainDevis" type="number" min="1" value="${esc(s.prochainDevis)}">`)}
      <button class="btn primary block">Enregistrer</button>
    </form>

    <h2>Sauvegarde des données</h2>
    <div class="card">
      <p style="margin-top:0">Les données sont enregistrées <b>uniquement sur ce téléphone</b>. Faites une sauvegarde régulièrement (et envoyez-la-vous par WhatsApp ou e-mail) pour ne rien perdre si le téléphone est perdu ou changé.</p>
      <small>Dernière sauvegarde : ${bk}</small>
      <small style="display:block;margin-top:6px">📸 Les photos et vidéos des réalisations ne sont pas dans ce fichier (trop lourdes) : gardez-les aussi dans la galerie du téléphone.</small>
      <div class="actions">
        <button class="btn primary" id="export">💾 Sauvegarder</button>
        <label class="btn">📂 Restaurer<input type="file" id="import" accept=".json,application/json" hidden></label>
      </div>
    </div>

    ${installPrompt ? `<h2>Application</h2>
    <div class="card"><p style="margin-top:0">📲 Installer l'application sur l'écran d'accueil de ce téléphone.</p>
      <button class="btn primary block" id="installBtn">Installer</button></div>` : ''}

    <h2>Démonstration</h2>
    <div class="card">
      <p style="margin-top:0">Remplit l'application avec des chantiers, devis, ouvriers et paiements d'exemple pour découvrir les fonctions.</p>
      <a class="btn block" href="#/propositions?v=1">🎨 Style de l’accueil (Lumineux, Sombre, Bento)</a>
      <a class="btn block" href="#/choix-chantiers?v=a" style="margin-top:8px">🏗️ Présentation des chantiers en cours (3 choix)</a>
      <a class="btn block" href="#/choix-activite?v=a" style="margin-top:8px">🧾 Présentation de l’activité récente (3 choix)</a>
      <a class="btn block" href="#/chantiers?style=a" style="margin-top:8px">🗂️ Présentation de la page Chantiers (3 choix)</a>
      <a class="btn block" href="#/demo">🧪 Charger les données d'exemple</a>
    </div>

    <h2>Zone dangereuse</h2>
    <div class="card">
      <button class="btn danger block" id="reset">Effacer toutes les données</button>
    </div>
    <p class="muted" style="text-align:center;font-size:.8rem">Omar Chantiers v${APP_VERSION} · fonctionne hors connexion</p>`,
    bind(root) {
      $('#f', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = formData(e.target);
        d.prochainDevis = Math.max(1, Math.floor(num(d.prochainDevis)) || 1);
        Object.assign(state.settings, d);
        await save();
        toast('Réglages enregistrés');
      });
      $('#installBtn', root)?.addEventListener('click', async () => {
        installPrompt.prompt();
        await installPrompt.userChoice;
        installPrompt = null;
        render();
      });
      $('#export', root).addEventListener('click', exporter);
      $('#import', root).addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          const data = JSON.parse(await file.text());
          if (!data || !Array.isArray(data.chantiers)) throw new Error('format');
          const n = `${data.chantiers.length} chantier(s), ${(data.devis || []).length} devis, ${(data.paiements || []).length} paiement(s), ${(data.ouvriers || []).length} ouvrier(s)`;
          if (!confirm(`Restaurer cette sauvegarde ?\n(${n})\n\nLes données actuelles de ce téléphone seront remplacées.`)) return;
          state = normalize(data);
          await save();
          toast('Données restaurées');
          go('#/');
        } catch (err) {
          alert("Ce fichier n'est pas une sauvegarde valide.");
        } finally { e.target.value = ''; }
      });
      $('#reset', root).addEventListener('click', async () => {
        if (!confirm('Effacer TOUTES les données (chantiers, devis, paiements, ouvriers, matériel) ?')) return;
        if (prompt('Pour confirmer, écrivez EFFACER') !== 'EFFACER') return;
        state = normalize({ settings: state.settings });
        await save();
        toast('Données effacées');
        go('#/');
      });
    },
  };
}

async function exporter() {
  state.settings.derniereSauvegarde = Date.now();
  await save();
  const name = `sauvegarde-chantiers-${today()}.json`;
  const json = JSON.stringify({ ...state, _app: 'omar-chantiers', _version: APP_VERSION }, null, 2);
  const file = new File([json], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); toast('Sauvegarde prête'); render(); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Sauvegarde téléchargée');
  render();
}

/* ---------- Données de démonstration ---------- */
function donneesDemo() {
  const j = (n) => { const d = new Date(); d.setDate(d.getDate() + n); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const an = today().slice(0, 4);
  const L = (designation, quantite, unite, prixUnitaire) => ({ designation, quantite: String(quantite), unite, prixUnitaire: String(prixUnitaire) });
  const chantiers = [
    { id: 'demo-c1', nom: 'Villa M. Diop – Keur Massar', client: 'Moussa Diop', telephone: '77 123 45 67', adresse: 'Keur Massar, Dakar', statut: 'en_cours', dateDebut: j(-40), dateFin: j(80), montant: '', notes: 'Clé chez le gardien. Livraison sable par la rue derrière.' },
    { id: 'demo-c2', nom: 'Immeuble R+2 – Mme Ndiaye', client: 'Awa Ndiaye', telephone: '78 234 56 78', adresse: 'Rufisque, cité SOCABEG', statut: 'en_cours', dateDebut: j(-15), dateFin: j(150), montant: '', notes: '' },
    { id: 'demo-c3', nom: 'Clôture et portail – M. Sarr', client: 'Ousmane Sarr', telephone: '76 345 67 89', adresse: 'Pikine Icotaf', statut: 'termine', dateDebut: j(-75), dateFin: j(-50), montant: '1850000', notes: '' },
    { id: 'demo-c5', nom: 'Villa R+1 – M. Gueye', client: 'Abdoulaye Gueye', telephone: '77 654 32 10', adresse: 'Saly, Mbour', statut: 'en_cours', dateDebut: j(-60), dateFin: j(30), montant: '12500000', notes: 'Dalle du 1er étage coulée. Prévoir les escaliers.' },
    { id: 'demo-c4', nom: 'Extension maison – Famille Ba', client: 'Mamadou Ba', telephone: '70 456 78 90', adresse: 'Guédiawaye', statut: 'prevu', dateDebut: j(20), dateFin: j(70), montant: '', notes: 'Attente du permis.' },
  ];
  const mentions = DEFAULT_SETTINGS.mentions;
  const devis = [
    { id: 'demo-d1', numero: `D${an}-001`, client: 'Moussa Diop', telephone: '77 123 45 67', adresse: 'Keur Massar', chantierId: 'demo-c1', objet: 'Construction villa R+0 (4 chambres)', date: j(-50), validite: '30', statut: 'accepte', remise: '150000', conditions: mentions,
      lignes: [L('Implantation et terrassement', 1, 'forfait', 250000), L('Semelles en béton armé', 18, 'm³', 95000), L('Fondation en agglos pleins', 45, 'm²', 12500), L('Élévation murs en agglos creux 15', 180, 'm²', 9500), L('Dalle en béton armé', 120, 'm²', 25000), L('Enduit intérieur', 360, 'm²', 2500)] },
    { id: 'demo-d2', numero: `D${an}-002`, client: 'Awa Ndiaye', telephone: '78 234 56 78', adresse: 'Rufisque', chantierId: 'demo-c2', objet: 'Gros œuvre immeuble R+2', date: j(-25), validite: '30', statut: 'accepte', remise: '', conditions: mentions,
      lignes: [L('Fouilles en rigole', 60, 'ml', 4000), L('Semelles en béton armé', 30, 'm³', 95000), L('Poteaux en béton armé', 36, 'u', 45000), L('Élévation murs en agglos creux 20', 420, 'm²', 10500), L('Dalle en béton armé', 300, 'm²', 25000), L('Escalier en béton armé', 2, 'forfait', 450000)] },
    { id: 'demo-d3', numero: `D${an}-003`, client: 'Ousmane Sarr', telephone: '76 345 67 89', adresse: 'Pikine', chantierId: 'demo-c3', objet: 'Clôture 60 ml + portail', date: j(-80), validite: '30', statut: 'accepte', remise: '50000', conditions: mentions,
      lignes: [L('Clôture', 60, 'ml', 26000), L('Chaînage', 60, 'ml', 3500), L('Pose portail', 1, 'forfait', 130000)] },
    { id: 'demo-d4', numero: `D${an}-004`, client: 'Mamadou Ba', telephone: '70 456 78 90', adresse: 'Guédiawaye', chantierId: 'demo-c4', objet: 'Extension 2 chambres + salle de bain', date: j(-5), validite: '30', statut: 'envoye', remise: '', conditions: mentions,
      lignes: [L('Fondation en agglos pleins', 20, 'm²', 12500), L('Élévation murs en agglos creux 15', 75, 'm²', 9500), L('Dalle en béton armé', 35, 'm²', 25000), L('Enduit intérieur', 150, 'm²', 2500), L('Pose carrelage sol', 35, 'm²', 4000)] },
    { id: 'demo-d5', numero: `D${an}-005`, client: 'Fatou Gueye', telephone: '77 987 65 43', adresse: 'Thiaroye', chantierId: '', objet: 'Fosse septique', date: j(-2), validite: '15', statut: 'brouillon', remise: '', conditions: mentions,
      lignes: [L('Fosse septique', 1, 'forfait', 650000), L('Main-d’œuvre', 1, 'forfait', 150000)] },
  ];
  const P = (id, type, montant, date, chantierId, mode, libelle, extra = {}) => ({ id, type, montant: String(montant), date, chantierId, mode, libelle, categorie: type === 'sortie' ? 'Matériaux' : '', devisId: '', ouvrierId: '', notes: '', createdAt: 0, ...extra });
  const paiements = [
    P('demo-p1', 'entree', 2500000, j(-45), 'demo-c1', 'Wave', 'Avance 40 %', { devisId: 'demo-d1' }),
    P('demo-p2', 'entree', 1500000, j(0), 'demo-c1', 'Virement', '2e tranche', { devisId: 'demo-d1' }),
    P('demo-p3', 'entree', 4000000, j(-14), 'demo-c2', 'Orange Money', 'Avance au démarrage', { devisId: 'demo-d2' }),
    P('demo-p4', 'entree', 750000, j(-74), 'demo-c3', 'Espèces', 'Avance'),
    P('demo-p5', 'entree', 1100000, j(-50), 'demo-c3', 'Wave', 'Solde fin de travaux'),
    P('demo-s1', 'sortie', 780000, j(-42), 'demo-c1', 'Espèces', '120 sacs de ciment'),
    P('demo-s2', 'sortie', 540000, j(-41), 'demo-c1', 'Espèces', 'Fer de 10 et de 12'),
    P('demo-s3', 'sortie', 210000, j(-38), 'demo-c1', 'Wave', '3 camions de sable'),
    P('demo-s4', 'sortie', 45000, j(-20), 'demo-c1', 'Espèces', 'Location bétonnière 3 jours', { categorie: 'Location matériel' }),
    P('demo-s5', 'sortie', 1250000, j(-13), 'demo-c2', 'Virement', '200 sacs ciment + fer'),
    P('demo-s6', 'sortie', 60000, j(-10), 'demo-c2', 'Espèces', 'Transport matériaux', { categorie: 'Transport' }),
    P('demo-s7', 'sortie', 420000, j(-70), 'demo-c3', 'Espèces', 'Agglos et ciment clôture'),
    P('demo-p6', 'entree', 5000000, j(-58), 'demo-c5', 'Virement', 'Avance au démarrage'),
    P('demo-p7', 'entree', 3000000, j(-21), 'demo-c5', 'Wave', '2e tranche (dalle)'),
    P('demo-s9', 'sortie', 1650000, j(-55), 'demo-c5', 'Virement', 'Ciment, fer et agglos'),
    P('demo-s10', 'sortie', 380000, j(-24), 'demo-c5', 'Espèces', 'Coffrage et étais dalle', { categorie: 'Location matériel' }),
    P('demo-s8', 'sortie', 350000, j(-55), 'demo-c3', 'Espèces', 'Équipe clôture (forfait)', { categorie: "Main-d'œuvre" }),
  ];
  const ouvriers = [
    { id: 'demo-o1', nom: 'Ibrahima Sow', telephone: '77 111 22 33', metier: 'Maçon', typePaie: 'jour', tarif: '10000', actif: 'oui', notes: "Chef d'équipe sur Keur Massar" },
    { id: 'demo-o2', nom: 'Cheikh Fall', telephone: '78 222 33 44', metier: 'Manœuvre', typePaie: 'jour', tarif: '5000', actif: 'oui', notes: '' },
    { id: 'demo-o3', nom: 'Lamine Diallo', telephone: '76 333 44 55', metier: 'Ferrailleur', typePaie: 'jour', tarif: '8000', actif: 'oui', notes: '' },
    { id: 'demo-o4', nom: 'Pape Ndoye', telephone: '70 444 55 66', metier: 'Manœuvre', typePaie: 'jour', tarif: '5000', actif: 'oui', notes: '' },
    { id: 'demo-o5', nom: 'Modou Kane', telephone: '77 555 66 77', metier: 'Carreleur', typePaie: 'tache', tarif: '', actif: 'oui', notes: 'Travaille au m²' },
  ];
  // Pointages des 12 derniers jours ouvrés (hors dimanche)
  const pointages = [];
  let k = 0;
  for (let n = -16; n <= -1; n++) {
    const date = j(n);
    if (new Date(date + 'T12:00').getDay() === 0) continue;
    const plan = [['demo-o1', 'demo-c1', 1], ['demo-o2', 'demo-c1', 1], ['demo-o3', 'demo-c2', n % 3 === 0 ? 0.5 : 1], ['demo-o4', 'demo-c2', n % 5 === 0 ? 0 : 1]];
    for (const [oid, cid, jours] of plan) {
      if (!jours) continue;
      const tarif = num(ouvriers.find((o) => o.id === oid).tarif);
      pointages.push({ id: `demo-pt${++k}`, date, chantierId: cid, ouvrierId: oid, jours, tarif, montant: jours * tarif, createdAt: 0 });
    }
  }
  pointages.push({ id: 'demo-pt-t1', date: j(-9), chantierId: 'demo-c1', ouvrierId: 'demo-o5', libelle: 'Carrelage salon 40 m²', jours: '', tarif: '', montant: '160000', createdAt: 0 });
  paiements.push(
    P('demo-s9', 'sortie', 60000, j(-8), 'demo-c1', 'Espèces', 'Paie Ibrahima Sow', { categorie: "Main-d'œuvre", ouvrierId: 'demo-o1' }),
    P('demo-s10', 'sortie', 30000, j(-8), 'demo-c1', 'Espèces', 'Paie Cheikh Fall', { categorie: "Main-d'œuvre", ouvrierId: 'demo-o2' }),
    P('demo-s11', 'sortie', 50000, j(-7), 'demo-c2', 'Wave', 'Avance Lamine Diallo', { categorie: "Main-d'œuvre", ouvrierId: 'demo-o3' }),
    P('demo-s12', 'sortie', 100000, j(-6), 'demo-c1', 'Wave', 'Paie Modou Kane (acompte)', { categorie: "Main-d'œuvre", ouvrierId: 'demo-o5' }),
  );
  const M = (id, type, nom, quantite, unite, prixUnitaire, emplacement, extra = {}) => ({ id, type, nom, quantite: String(quantite), unite, prixUnitaire: String(prixUnitaire), emplacement, etat: type === 'outil' ? 'Bon état' : '', seuil: '', notes: '', ...extra });
  const materiels = [
    M('demo-m1', 'outil', 'Bétonnière 350 L', 1, 'u', 650000, 'demo-c1'),
    M('demo-m2', 'outil', 'Brouette', 4, 'u', 35000, 'demo-c1'),
    M('demo-m3', 'outil', 'Brouette', 2, 'u', 35000, 'demo-c2'),
    M('demo-m4', 'outil', 'Vibreur à béton', 1, 'u', 280000, '', { etat: 'À réparer', notes: 'Moteur à vérifier' }),
    M('demo-m5', 'outil', 'Niveau à bulle 1,20 m', 3, 'u', 12000, ''),
    M('demo-m6', 'outil', 'Étais métalliques', 60, 'u', 9000, 'demo-c2'),
    M('demo-m7', 'outil', 'Moule à agglos', 2, 'u', 45000, 'demo-c1'),
    M('demo-m8', 'materiau', 'Ciment 50 kg', 8, 'sac', 4300, 'demo-c1', { seuil: '20' }),
    M('demo-m9', 'materiau', 'Ciment 50 kg', 45, 'sac', 4300, 'demo-c2', { seuil: '20' }),
    M('demo-m10', 'materiau', 'Fer de 10', 35, 'barre', 4500, 'demo-c2', { seuil: '20' }),
    M('demo-m11', 'materiau', 'Fer de 12', 12, 'barre', 6200, 'demo-c2', { seuil: '15' }),
    M('demo-m12', 'materiau', 'Fil de fer recuit', 3, 'kg', 1500, '', { seuil: '5' }),
  ];
  return normalize({
    chantiers, devis, paiements, materiels, ouvriers, pointages,
    settings: { ...state.settings, prochainDevis: 6, derniereSauvegarde: Date.now() },
  });
}

async function chargerDemo() {
  const vide = !(state.chantiers.length || state.devis.length || state.paiements.length || state.ouvriers.length);
  if (!vide && !confirm('Charger les données de démonstration ?\n\nLes données actuelles seront REMPLACÉES.')) return go('#/', true);
  state = donneesDemo();
  await save();
  toast('Données de démonstration chargées');
  go('#/', true);
}

/* ---------- Accès (code verrouillant l'application sur ce téléphone) ---------- */
const AUTH_KEY = 'balk-session';
function hashPin(pin) {
  const str = 'balkhawmi:' + pin;
  let h = 0x811c9dc5;
  for (let r = 0; r < 2000; r++) {
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    h = (h ^ r) >>> 0;
  }
  return h.toString(16);
}
const hasPin = () => !!state.settings.pinHash;
const isLogged = () => hasPin() && sessionStorage.getItem(AUTH_KEY) === state.settings.pinHash;
const isLocked = () => hasPin() && !isLogged();
const pinValide = (p) => /^\d{4,6}$/.test(p);
const BRICK_SVG = '<svg viewBox="0 0 24 24"><rect x="2" y="5" width="9" height="4" rx="1"/><rect x="13" y="5" width="9" height="4" rx="1"/><rect x="2" y="10.5" width="4" height="4" rx="1"/><rect x="7.5" y="10.5" width="9" height="4" rx="1"/><rect x="18" y="10.5" width="4" height="4" rx="1"/><rect x="2" y="16" width="9" height="4" rx="1"/><rect x="13" y="16" width="9" height="4" rx="1"/></svg>';

function seConnecter() { sessionStorage.setItem(AUTH_KEY, state.settings.pinHash); }
function seDeconnecter() {
  sessionStorage.removeItem(AUTH_KEY);
  toast('Vous êtes déconnecté');
  if (location.hash === '#/') render(); else go('#/');
}

function renderAuthSlot() {
  const slot = $('#authSlot');
  const s = state.settings;
  if (!isLogged()) {
    slot.innerHTML = `<a class="login-btn" href="#/connexion">
      <svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/></svg><span>Connexion</span></a>`;
    return;
  }
  const nom = s.proprietaire || 'Moi';
  slot.innerHTML = `<button class="avatar-btn" id="avatarBtn" aria-haspopup="true" aria-expanded="false">
      <span class="avatar">${esc(nom.charAt(0).toUpperCase())}</span><span class="avatar-name">${esc(nom)}</span>
      <svg class="caret" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button>
    <div class="menu" id="userMenu" hidden>
      <div class="menu-head"><strong>${esc(nom)}</strong><small>${esc(s.entreprise)}</small></div>
      <a href="#/connexion">🔐 Mon accès</a>
      <a href="#/reglages">⚙️ Réglages</a>
      <button type="button" class="danger" id="logoutBtn">↪ Se déconnecter</button>
    </div>`;
  const menu = $('#userMenu'), btn = $('#avatarBtn');
  btn.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); });
  $('#logoutBtn').addEventListener('click', seDeconnecter);
}
document.addEventListener('click', (e) => {
  const m = $('#userMenu');
  if (m && !m.hidden && !e.target.closest('.auth-slot')) m.hidden = true;
});

function viewConnexion() {
  const s = state.settings;
  const carte = (titre, sousTitre, corps) => ({
    title: 'Connexion', noPagebar: true,
    html: `<div class="auth-wrap"><div class="auth-card">
      <span class="auth-mark">${BRICK_SVG}</span>
      <h2>${titre}</h2><p class="muted">${sousTitre}</p>${corps}</div></div>`,
  });

  // 1) Application verrouillée : saisie du code
  if (isLocked()) {
    const v = carte('Connexion', `Bonjour ${esc(s.proprietaire || '')}, entrez votre code d'accès.`, `
      <form id="loginForm">
        <input type="password" id="pin" class="pin-input" inputmode="numeric" autocomplete="current-password" maxlength="6" placeholder="••••" aria-label="Code d'accès">
        <p class="auth-error" id="err" hidden>Code incorrect</p>
        <button class="btn primary block">Se connecter</button>
      </form>
      <button type="button" class="link-btn" id="forgot">Code oublié ?</button>`);
    v.bind = (root) => {
      const pin = $('#pin', root);
      setTimeout(() => pin.focus(), 50);
      $('#loginForm', root).addEventListener('submit', (e) => {
        e.preventDefault();
        if (hashPin(pin.value) === s.pinHash) { seConnecter(); toast(`Bienvenue ${s.proprietaire || ''}`); if (/^#\/connexion/.test(location.hash)) go('#/', true); else render(); }
        else { $('#err', root).hidden = false; pin.value = ''; pin.classList.add('shake'); setTimeout(() => pin.classList.remove('shake'), 400); }
      });
      $('#forgot', root).addEventListener('click', async () => {
        if (prompt("Sans le code, vous pouvez supprimer le verrouillage (vos données sont conservées).\n\nPour confirmer, écrivez REINITIALISER") !== 'REINITIALISER') return;
        s.pinHash = '';
        await save();
        toast('Code supprimé — créez-en un nouveau');
        render();
      });
    };
    return v;
  }

  // 2) Pas encore de code : création de l'accès
  if (!hasPin()) {
    const v = carte("Créer votre accès", "Protégez l'application avec un code. Il sera demandé à chaque ouverture.", `
      <form id="setupForm" class="auth-form">
        ${field('Votre nom', `<input name="nom" value="${esc(s.proprietaire)}" required>`)}
        ${field('Code (4 à 6 chiffres)', `<input name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" required>`)}
        ${field('Confirmer le code', `<input name="pin2" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" required>`)}
        <p class="auth-error" id="err" hidden></p>
        <button class="btn primary block">Activer la connexion</button>
      </form>`);
    v.bind = (root) => {
      $('#setupForm', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = formData(e.target), err = $('#err', root);
        if (!pinValide(d.pin)) { err.textContent = 'Le code doit contenir 4 à 6 chiffres.'; err.hidden = false; return; }
        if (d.pin !== d.pin2) { err.textContent = 'Les deux codes ne sont pas identiques.'; err.hidden = false; return; }
        s.proprietaire = d.nom.trim() || s.proprietaire;
        s.pinHash = hashPin(d.pin);
        await save();
        seConnecter();
        toast('Accès activé 🔐');
        go('#/', true);
      });
    };
    return v;
  }

  // 3) Connecté : gestion de l'accès
  const v = carte(`Connecté : ${esc(s.proprietaire || '')}`, "L'application est protégée par votre code sur ce téléphone.", `
    <form id="changeForm" class="auth-form">
      <div class="form-section" style="margin-top:6px">Changer le code</div>
      ${field('Code actuel', `<input name="old" type="password" inputmode="numeric" maxlength="6" required>`)}
      ${field('Nouveau code (4 à 6 chiffres)', `<input name="pin" type="password" inputmode="numeric" maxlength="6" required>`)}
      <p class="auth-error" id="err" hidden></p>
      <button class="btn block">Changer le code</button>
    </form>
    <div class="actions" style="margin-top:16px">
      <button class="btn primary" id="logout">Se déconnecter</button>
      <button class="btn danger" id="disable">Désactiver le code</button>
    </div>`);
  v.bind = (root) => {
    const err = $('#err', root);
    $('#changeForm', root).addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = formData(e.target);
      if (hashPin(d.old) !== s.pinHash) { err.textContent = 'Code actuel incorrect.'; err.hidden = false; return; }
      if (!pinValide(d.pin)) { err.textContent = 'Le nouveau code doit contenir 4 à 6 chiffres.'; err.hidden = false; return; }
      s.pinHash = hashPin(d.pin);
      await save();
      seConnecter();
      toast('Code modifié');
      go('#/', true);
    });
    $('#logout', root).addEventListener('click', seDeconnecter);
    $('#disable', root).addEventListener('click', async () => {
      const p = prompt('Entrez votre code actuel pour désactiver la connexion :');
      if (p === null) return;
      if (hashPin(p) !== s.pinHash) { toast('Code incorrect'); return; }
      s.pinHash = '';
      sessionStorage.removeItem(AUTH_KEY);
      await save();
      toast('Connexion désactivée');
      go('#/', true);
    });
  };
  return v;
}

function notFound() {
  return { title: 'Introuvable', back: '#/', html: `<p class="empty">Cet élément n'existe pas ou a été supprimé.<br><br><a class="btn" href="#/">Retour à l'accueil</a></p>` };
}

/* =========================================================
   ROUTEUR
   ========================================================= */
const ID = '([\\w-]+)';
const ROUTES = [
  [/^$/, () => viewDashboard()],
  [/^chantiers$/, (m, p) => viewChantiers(p)],
  [/^chantiers\/new$/, () => formChantier(null)],
  [new RegExp(`^chantiers/${ID}/edit$`), (m) => formChantier(m[1])],
  [new RegExp(`^chantiers/${ID}$`), (m) => viewChantier(m[1])],
  [/^devis$/, () => viewDevisList()],
  [/^devis\/new$/, (m, p) => formDevis(null, p)],
  [new RegExp(`^devis/${ID}/edit$`), (m, p) => formDevis(m[1], p)],
  [new RegExp(`^devis/${ID}$`), (m) => viewDevis(m[1])],
  [/^paiements$/, () => viewPaiements()],
  [/^paiements\/new$/, (m, p) => formPaiement(null, p)],
  [new RegExp(`^paiements/${ID}/edit$`), (m, p) => formPaiement(m[1], p)],
  [new RegExp(`^paiements/${ID}$`), (m) => viewPaiement(m[1])],
  [/^ouvriers$/, () => viewOuvriers()],
  [/^ouvriers\/new$/, () => formOuvrier(null)],
  [new RegExp(`^ouvriers/${ID}/edit$`), (m) => formOuvrier(m[1])],
  [new RegExp(`^ouvriers/${ID}/tache$`), (m) => formTache(m[1])],
  [new RegExp(`^ouvriers/${ID}$`), (m) => viewOuvrier(m[1])],
  [/^pointage$/, (m, p) => viewPointage(p)],
  [/^materiel$/, () => viewMateriel()],
  [/^materiel\/new$/, (m, p) => formMateriel(null, p)],
  [new RegExp(`^materiel/${ID}$`), (m, p) => formMateriel(m[1], p)],
  [/^realisations$/, (m, p) => viewRealisations(p)],
  [/^choix-chantiers$/, (m, p) => viewChoixChantiers(p)],
  [/^choix-activite$/, (m, p) => viewChoixActivite(p)],
  [/^reglages$/, () => viewReglages()],
  [/^propositions$/, (m, p) => viewPropositions(p)],
  [/^connexion$/, () => viewConnexion()],
  [/^demo$/, () => { setTimeout(chargerDemo, 50); return { title: 'Démonstration', html: '<p class="empty">Chargement…</p>' }; }],
];

let currentBack = null;

function render() {
  const raw = decodeURI(location.hash.replace(/^#\/?/, ''));
  const [path, qs = ''] = raw.split('?');
  const params = new URLSearchParams(qs);
  const locked = isLocked();
  let view = null;
  if (locked) view = viewConnexion(); // verrouillé : seule la page de connexion est accessible
  else {
    for (const [re, fn] of ROUTES) {
      const m = path.match(re);
      if (m) { view = fn(m, params); break; }
    }
  }
  view = view || notFound();

  fermerVisionneuse();
  libererMedias();
  const app = $('#app');
  const fresh = app.cloneNode(false); // remplace #app pour supprimer les anciens écouteurs
  app.replaceWith(fresh);
  fresh.innerHTML = view.html;
  view.bind?.(fresh);

  const home = path === '' && !locked;
  document.body.classList.toggle('is-home', home);
  const hero = !!view.hero && !locked;
  document.body.classList.toggle('has-hero', hero);
  document.body.classList.toggle('wide', !!view.wide);
  $('#shell').className = 'shell' + (view.shellClass ? ' ' + view.shellClass : '');
  document.body.classList.toggle('locked', locked);
  document.body.classList.toggle('theme-lumineux', state.settings.styleAccueil === 'p1');
  $('#pageEyebrow').textContent = view.eyebrow || capitalize(new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }));
  $('#pagebar').hidden = hero || !!view.noPagebar;
  $('#title').textContent = view.title;
  $('#brandName').textContent = state.settings.entreprise || 'Balkhawmi';
  document.title = `${view.title} · ${state.settings.entreprise || 'Balkhawmi'}`;
  currentBack = view.back || null;
  $('#backBtn').hidden = !currentBack;
  renderAuthSlot();

  const tab = path.split('/')[0].replace(/^pointage$/, 'ouvriers');
  const nav = $('#mainnav');
  let actif = null;
  $$('a', nav).forEach((a) => { const on = !locked && a.dataset.tab === tab; a.classList.toggle('active', on); if (on) actif = a; });
  if (actif && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = actif.offsetLeft - (nav.clientWidth - actif.offsetWidth) / 2;
  window.scrollTo(0, 0);
}

/* =========================================================
   DÉMARRAGE
   ========================================================= */
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  if (location.hash === '#/reglages') render();
});

(async function init() {
  await load();
  $('#backBtn').addEventListener('click', () => { if (currentBack) go(currentBack); });
  window.addEventListener('hashchange', render);
  render();
  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      reloading = true;
      location.reload(); // nouvelle version installée : on l'affiche tout de suite
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => r.update()).catch(() => {});
  }
  navigator.storage?.persist?.().catch(() => {});
})();
