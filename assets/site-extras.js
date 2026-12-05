// Fork extras for the Options dialog, kept outside the prebuilt bundle (assets/index.js)
// so upstream bundle updates merge without conflicts:
//  - "PS5 Payload Manager" section with the json/payload_*.json catalog links
//  - English for the French texts hardcoded in the bundle (any UI language except fr), on the whole page
(() => {
  const SECTION_ID = 'payload-manager-links';
  const PREFS_KEY = 'ps5_repo_preferences_v2';
  const EN = {
    "Langues, typographie et préférences d'affichage": 'Languages, typography and display preferences',
    'Moderne': 'Modern',
    'Géométrique': 'Geometric',
    'Classique': 'Classic',
    'Développeur': 'Developer',
    'Affichage Tech': 'Tech Display',
    'Système Natif': 'Native System',
    'Zéro latence': 'Zero latency',
    'Tiroir coulissant sur le côté droit': 'Sliding drawer on the right side',
    'Fenêtre modale centrée (Popup)': 'Centered modal window (popup)',
    'Dépôt GitHub du Projet': 'Project GitHub Repository',
    'Ouvrir ↗': 'Open ↗',
    'Restaurer défaut': 'Restore default',
    'langues)': 'languages)',
    'العربية (Algérie, Maroc, etc.)': 'العربية (Algeria, Morocco, etc.)',
    'فارسی (Persan / Iran)': 'فارسی (Persian / Iran)',
    '简体中文 (Chine)': '简体中文 (China)',
    '繁體中文 (Taïwan / HK)': '繁體中文 (Taiwan / HK)',
    'हिन्दी (Hindi / Inde)': 'हिन्दी (Hindi / India)',
    'Ελληνικά (Grec)': 'Ελληνικά (Greek)',
    'Svenska (Suède)': 'Svenska (Sweden)',
    'Română (Roumanie)': 'Română (Romania)',
    'Čeština (Tchèque)': 'Čeština (Czech)',
    // main view, table, side panels, release/commit dialogs
    'Effacer recherche': 'Clear search',
    'Historique GitHub': 'GitHub history',
    'Aucun commit récent enregistré.': 'No recent commits recorded.',
    'Inspecter le commit': 'Inspect commit',
    'Page de Release GitHub': 'GitHub release page',
    'Aucun fichier binaire attaché directement à cette release (Code source disponible sur GitHub).': 'No binary files attached to this release (source code is on GitHub).',
    'Aucun asset binaire pour cette version.': 'No binary assets for this release.',
    'Commit récent': 'Recent commit',
    'Commit récent (< 3 jours)': 'Recent commit (< 3 days)',
    'Alerte': 'Alert',
    'Alertes': 'Alerts',
    'Alertes actives': 'Active alerts',
    'Alertes commits': 'Commit alerts',
    'Masquer la barre latérale': 'Hide sidebar',
    'Afficher la barre latérale': 'Show sidebar',
    'Masquer la liste gauche': 'Hide left list',
    'Afficher la liste gauche': 'Show left list',
    'Masquer Liste': 'Hide list',
    'Afficher Liste': 'Show list',
    'Trier par': 'Sort by',
    'Étoiles ★': 'Stars ★',
    'Dernier commit': 'Last commit',
    'Dernier Commit': 'Last Commit',
    'Nom (A-Z)': 'Name (A-Z)',
    'Dernière release': 'Latest release',
    'Auteur': 'Author',
    'Langage': 'Language',
    'Dépôt': 'Repository',
    'Dépôts': 'Repositories',
    'Dépôts sélectionnés': 'Selected repositories',
    'Voir README': 'View README',
    'Commits récents': 'Recent commits',
    "Sélectionnez un dépôt dans la liste de gauche pour l'examiner.": 'Select a repository in the list on the left to inspect it.',
    'Chargement des dépôts PS5...': 'Loading PS5 repositories...'
  };
  // Texts that follow a number ("466 dépôts répertoriés").
  const EN_SUFFIX = {
    ' dépôts répertoriés': ' repositories listed',
    ' commits répertoriés': ' commits listed',
    ' versions récentes prêtes au déploiement': ' recent releases ready to deploy'
  };
  // The same map backwards, so switching to French again restores the bundle's text.
  const FR = Object.fromEntries(Object.entries({ ...EN, ...EN_SUFFIX }).map(([fr, en]) => [en, fr]));
  const ATTRS = ['title', 'aria-label', 'placeholder'];

  const uiLang = () => {
    try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}').lang || 'en'; } catch { return 'en'; }
  };

  // Swap a text for the UI language; returns null when nothing changes.
  function swap(text, toFrench) {
    const key = text.trim();
    const map = toFrench ? FR : EN;
    if (key && map[key]) return text.replace(key, map[key]);
    for (const [fr, en] of Object.entries(EN_SUFFIX)) {
      const [from, to] = toFrench ? [en, fr] : [fr, en];
      if (text.endsWith(from)) return text.slice(0, -from.length) + to;
    }
    return null;
  }

  function translate(root) {
    const toFrench = uiLang() === 'fr';
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const next = swap(n.nodeValue, toFrench);
      if (next !== null && next !== n.nodeValue) n.nodeValue = next;
    }
    for (const e of root.querySelectorAll('[title],[aria-label],[placeholder]')) {
      for (const a of ATTRS) {
        const v = e.getAttribute(a);
        const next = v && swap(v, toFrench);
        if (next && next !== v) e.setAttribute(a, next);
      }
    }
  }
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const fileUrl = (name) => new URL(`json/${name}`, document.baseURI).href;
  let catalogs = null;

  async function loadCatalogs() {
    const res = await fetch(fileUrl('payload_all.json'), { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    const counts = {};
    for (const p of (await res.json()).payloads) counts[p.category] = (counts[p.category] || 0) + 1;
    return [
      { label: 'All payloads', file: 'payload_all.json', count: Object.values(counts).reduce((a, b) => a + b, 0) },
      ...Object.keys(counts).sort().map((c) => ({ label: c, file: `payload_${slug(c)}.json`, count: counts[c] }))
    ];
  }

  function el(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text != null) e.textContent = text;
    return e;
  }

  function row({ label, file, count }) {
    const url = fileUrl(file);
    const wrap = el('div', 'w-full p-3 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 flex items-center justify-between gap-2');
    const left = el('div', 'min-w-0');
    left.append(el('div', 'font-medium text-xs', `${label} (${count})`), el('div', 'text-[11px] text-slate-500 font-mono truncate', url));
    const actions = el('div', 'flex items-center gap-2 shrink-0');
    const copy = el('button', 'text-[11px] text-blue-400 hover:underline font-bold', 'Copy');
    copy.type = 'button';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(url);
        copy.textContent = 'Copied ✓';
      } catch {
        window.prompt('URL', url);
      }
      setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
    };
    const open = el('a', 'text-[11px] text-blue-400 hover:underline font-bold', 'Open ↗');
    open.href = url;
    open.target = '_blank';
    open.rel = 'noreferrer';
    actions.append(copy, open);
    wrap.append(left, actions);
    return wrap;
  }

  async function inject() {
    // The project GitHub link only exists inside the Options dialog (language independent).
    const anchor = document.querySelector('a[href^="https://github.com/"][href$="/PS5-Repository-List"]');
    if (!anchor || !anchor.parentElement) return;
    if (document.getElementById(SECTION_ID)) return;

    const section = el('div', 'pt-2 border-t border-slate-800 space-y-2');
    section.id = SECTION_ID;
    section.append(
      el('label', 'text-xs font-semibold text-slate-200 uppercase tracking-wider block', 'PS5 Payload Manager'),
      el('p', 'text-[11px] text-slate-400', 'Add a URL as source in Payload Manager: Settings → Manage Sources → Add Source.')
    );
    anchor.parentElement.after(section);

    try {
      catalogs = catalogs || await loadCatalogs();
      section.append(...catalogs.map(row));
    } catch (e) {
      section.append(el('p', 'text-[11px] text-slate-500', `Payload catalogs unavailable (${e.message}).`));
    }
  }

  // Batch DOM changes into one pass per frame; our own edits trigger one more, harmless pass.
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      translate(document.body);
      inject();
    });
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
})();
