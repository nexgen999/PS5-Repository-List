// Fork extras for the Options dialog, kept outside the prebuilt bundle (assets/index.js)
// so upstream bundle updates merge without conflicts:
//  - "PS5 Payload Manager" section with the json/payload_*.json catalog links
//  - English for the French texts hardcoded in the bundle (any UI language except fr)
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
    'Čeština (Tchèque)': 'Čeština (Czech)'
  };

  const uiLang = () => {
    try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}').lang || 'en'; } catch { return 'en'; }
  };

  function translate(root) {
    if (uiLang() === 'fr') return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const key = n.nodeValue.trim();
      if (EN[key]) n.nodeValue = n.nodeValue.replace(key, EN[key]);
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
    translate(anchor.closest('.fixed') || anchor.parentElement.parentElement); // whole dialog; re-run on every DOM change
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

  new MutationObserver(inject).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
})();
