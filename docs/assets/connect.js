/* Scope CRM (GitHub Pages build): connect this browser to the private data repo.
 * Settings are kept only in this browser (localStorage). The token never leaves it except to api.github.com. */
(function () {
  const KEY = 'crm_conf';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function open(force) {
    const c = load() || {};
    const wrap = document.createElement('main');
    wrap.className = 'auth'; wrap.id = 'conn'; wrap.style.cssText = 'position:fixed;inset:0;z-index:100;overflow:auto;background:var(--bg,#f3f5f9)';
    wrap.innerHTML = `<div class="auth-card" style="max-width:460px">
      <h2>Connect to your data</h2>
      <p>This site has no server. Your leads, team and history are kept in a <b>private GitHub repo</b>, read and written from this browser. Enter the details once per device.</p>
      <form id="cf">
        <label class="field">Data repo (private), e.g. owner/scope-crm-data<input type="text" name="repo" required value="${esc(c.repo || 'scope-edtech/scope-crm-data')}" placeholder="owner/scope-crm-data"></label>
        <label class="field">GitHub token (fine-grained, Contents: read and write, on that repo only)<input type="password" name="token" required autocomplete="off" value="${esc(c.token)}"></label>
        <details><summary class="small">Lead sheets (leave empty to use the built-in list)</summary>
          <label class="field">One tab per line: sheet link or id | tab name | label<textarea name="sources" rows="4" style="font:inherit;font-size:13px" placeholder="https://docs.google.com/spreadsheets/d/…/edit | Sheet2 | Meta: Nashik internship">${esc(c.sources)}</textarea></label>
          <p class="small muted">Built in: Job Guarantee Leads → Sheet2 and NASHIK INTERNSHIP FORM V2 (v3); Scope Landing Page Leads → Sheet1. Each sheet must be shared as "Anyone with the link can view".</p>
        </details>
        <label class="field">Setup code (for creating or resetting the first admin; make one up)<input type="password" name="setupCode" autocomplete="off" value="${esc(c.setupCode)}"></label>
        <details><summary class="small">Write changes back to the sheet (optional)</summary>
          <label class="field">Apps Script web app URL<input type="text" name="writeUrl" value="${esc(c.writeUrl)}"></label>
          <label class="field">Apps Script secret (CRM_SECRET)<input type="password" name="writeSecret" autocomplete="off" value="${esc(c.writeSecret)}"></label>
        </details>
        <p class="err" id="ce"></p>
        <button class="btn wide">Save and connect</button>
        ${force ? '' : '<p class="small"><a href="#" id="cc">Cancel</a></p>'}
      </form>
      <p class="small muted">Anyone holding this token can read and change all CRM data, so give it only to your team and keep the data repo private.</p></div>`;
    document.body.appendChild(wrap);
    const f = wrap.querySelector('#cf'), err = wrap.querySelector('#ce');
    const cc = wrap.querySelector('#cc'); if (cc) cc.onclick = (e) => { e.preventDefault(); wrap.remove(); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(f)); for (const k in v) v[k] = String(v[k]).trim();
      v.repo = v.repo.replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
      if (!/^[\w.-]+\/[\w.-]+$/.test(v.repo)) { err.textContent = 'Write the repo as owner/name.'; return; }
      err.textContent = 'Checking…';
      try {
        const r = await fetch(`https://api.github.com/repos/${v.repo}`, { headers: { authorization: `Bearer ${v.token}`, accept: 'application/vnd.github+json' } });
        if (r.status === 401) throw new Error('GitHub rejected that token.');
        if (r.status === 404) throw new Error('That repo was not found with this token. Check the name and the token\'s repository access.');
        if (!r.ok) throw new Error(`GitHub answered HTTP ${r.status}.`);
        const j = await r.json();
        if (!j.private) throw new Error('That repo is public. Use a private repo so lead data stays private.');
        if (j.permissions && !j.permissions.push) throw new Error('The token can read but not write. Give it Contents: Read and write.');
      } catch (ex) { err.textContent = ex.message; return; }
      localStorage.setItem(KEY, JSON.stringify(v));
      localStorage.removeItem('crm_cookie');
      location.reload();
    };
  }

  // Team link: #connect=<settings> saves the settings in this browser, then opens the sign-in page.
  const m = location.hash.match(/^#connect=([\w-]+)/);
  if (m) {
    try {
      const v = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')))));
      if (v && v.repo && v.token) { localStorage.setItem(KEY, JSON.stringify(v)); localStorage.removeItem('crm_cookie'); }
    } catch { /* bad link: show the connect screen */ }
    history.replaceState(null, '', location.pathname + location.search);
    location.reload();
    return;
  }
  const teamLink = () => {
    const c = load() || {}, { setupCode, ...rest } = c; // the setup code stays with the admin
    const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(rest)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return location.origin + location.pathname + '#connect=' + b64;
  };

  window.addEventListener('DOMContentLoaded', () => {
    if (window.CRM_REMOTE) return; // the server holds the connection: nothing to set up in the browser
    if (!load()) { open(true); return; }
    const auth = document.getElementById('auth');
    if (auth) {
      const a = document.createElement('p');
      a.className = 'small'; a.style.cssText = 'text-align:center;margin-top:14px';
      a.innerHTML = '<a href="#" id="conn-link">Connection settings</a> · <a href="#" id="team-link">Copy sign-in link for the team</a>';
      auth.appendChild(a);
      a.querySelector('#team-link').onclick = async (e) => {
        e.preventDefault();
        const link = teamLink();
        try { await navigator.clipboard.writeText(link); e.target.textContent = 'Link copied. Share it only with your team.'; }
        catch { prompt('Copy this link and share it only with your team:', link); }
      };
      a.querySelector('a').onclick = (e) => { e.preventDefault(); if (!document.getElementById('conn')) open(false); };
    }
  });
})();
