// OpenPOS Owner dashboard (/owner). Talks only to /api/auth/* and /api/owner/*.
// The server checks that the signed-in email matches OPENPOS_OWNER_EMAIL and
// answers 404 to every other account, so this page holds no secrets itself.
(function () {
  const $ = id => document.getElementById(id);
  const state = {
    overview: null,
    businesses: [],
    requests: [],
    audit: [],
    view: 'overview',
    search: '',
    deleteTarget: null
  };

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'className') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (value === true) node.setAttribute(key, '');
      else node.setAttribute(key, String(value));
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function button(label, { variant = 'secondary', size = 'sm', onClick, disabled, title } = {}) {
    const node = el('button', {
      type: 'button',
      className: `btn btn-${variant}${size ? ` btn-${size}` : ''}`,
      disabled,
      title
    }, label);
    if (onClick) node.addEventListener('click', onClick);
    return node;
  }

  function formatDate(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
  }

  function formatNumber(value) {
    try { return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(Number(value) || 0); }
    catch { return String(Number(value) || 0); }
  }

  const ACTION_LABELS = {
    'premium.enabled': 'Enabled Premium',
    'premium.paused': 'Paused Premium',
    'account.deleted': 'Deleted account',
    'request.resolved': 'Resolved request'
  };

  function notify(message, type = 'success') {
    let region = document.querySelector('.toast-region');
    if (!region) {
      region = el('div', { className: 'toast-region', role: 'status', 'aria-live': 'polite' });
      document.body.append(region);
    }
    const node = el('div', { className: `toast${type === 'error' ? ' toast-error' : ''}`, text: message });
    region.append(node);
    setTimeout(() => node.remove(), 3600);
  }

  async function api(path, { method = 'GET', body } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetch(`/api/${path}`, {
        method,
        credentials: 'same-origin',
        headers,
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch {
      const error = new Error('Could not reach the server. Check your connection and try again.');
      error.offline = true;
      throw error;
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result.error || `Request failed (${response.status})`);
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function showScreen(id) {
    for (const name of ['owner-loading', 'owner-login', 'owner-denied', 'owner-app']) {
      $(name).hidden = name !== id;
    }
  }

  function handleSessionError(error) {
    if (error.status === 401) {
      showScreen('owner-login');
      $('owner-login-error').textContent = 'Your session has ended. Sign in again.';
      return true;
    }
    if (error.status === 404) {
      showScreen('owner-denied');
      return true;
    }
    return false;
  }

  async function loadAll() {
    try {
      const [overview, businessData, requestData, auditData] = await Promise.all([
        api('owner/overview'),
        api('owner/businesses'),
        api('owner/requests'),
        api('owner/audit')
      ]);
      state.overview = overview;
      state.businesses = businessData.businesses || [];
      state.requests = requestData.requests || [];
      state.audit = auditData.entries || [];
      $('owner-error').hidden = true;
      renderAll();
    } catch (error) {
      if (handleSessionError(error)) return;
      $('owner-error').hidden = false;
      $('owner-error').textContent = error.message;
    }
  }

  function renderAll() {
    renderOverview();
    renderBusinesses();
    renderRequests();
    renderActivity();
    updateNavCount();
  }

  function updateNavCount() {
    const open = state.requests.filter(item => item.status === 'open').length;
    const badge = $('nav-request-count');
    badge.hidden = open === 0;
    badge.textContent = String(open);
  }

  function renderOverview() {
    const overview = state.overview;
    if (!overview) return;
    const totals = overview.totals;
    const kpis = [
      { label: 'Businesses', value: formatNumber(totals.businesses), sub: `+${totals.newBusinesses30d} in 30 days` },
      { label: 'Premium active', value: formatNumber(totals.premiumActive), sub: 'Multi-store enabled' },
      { label: 'Premium paused', value: formatNumber(totals.premiumPaused), sub: 'One store available' },
      { label: 'Free plan', value: formatNumber(totals.free), sub: 'One store location' },
      { label: 'Active stores', value: formatNumber(totals.stores), sub: 'All businesses' },
      { label: 'Accounts', value: formatNumber(totals.accounts), sub: 'Cloud logins' },
      { label: 'Sales (30 days)', value: formatNumber(totals.sales30d),
        sub: totals.revenue30dUsd == null
          ? `${formatNumber(totals.revenue30d)} total value`
          : `${formatNumber(totals.revenue30dUsd)} USD (≈ ${formatNumber(totals.revenue30d)} BDT)` },
      { label: 'Open requests', value: formatNumber(totals.openPremiumRequests + totals.openDeletionRequests),
        sub: `${totals.openPremiumRequests} premium · ${totals.openDeletionRequests} deletion` }
    ];
    $('owner-kpis').replaceChildren(...kpis.map(item =>
      el('div', { className: 'kpi' },
        el('span', { text: item.label }),
        el('strong', { text: String(item.value) }),
        el('small', { text: item.sub }))));

    const counts = new Map((overview.growth || []).map(row => [row.day, row.count]));
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const date = new Date();
      date.setUTCHours(0, 0, 0, 0);
      date.setUTCDate(date.getUTCDate() - i);
      const key = date.toISOString().slice(0, 10);
      days.push({ key, label: String(date.getUTCDate()), count: counts.get(key) || 0 });
    }
    const max = Math.max(1, ...days.map(day => day.count));
    $('owner-growth').replaceChildren(...days.map(day =>
      el('div', { className: 'owner-bar', title: `${day.key}: ${day.count} new` },
        el('strong', { text: String(day.count) }),
        el('div', { className: `owner-bar-fill${day.count ? '' : ' is-zero'}` }),
        el('span', { text: day.label }))));
    // Set relative heights after the nodes exist.
    [...$('owner-growth').children].forEach((bar, index) => {
      const fill = bar.querySelector('.owner-bar-fill');
      if (fill) fill.style.height = `${Math.max(4, Math.round((days[index].count / max) * 100))}%`;
    });

    renderActivityList($('owner-activity-compact'), (overview.activity || []).slice(0, 8), true);
  }

  function activityLine(entry) {
    const label = ACTION_LABELS[entry.action] || entry.action;
    return el('li', {},
      el('strong', { text: `${label} — ${entry.target || '—'}` }),
      el('span', { text: formatDate(entry.createdAt) }));
  }

  function renderActivityList(list, entries, compact) {
    if (!entries.length) {
      list.replaceChildren(el('li', {}, el('span', { className: 'muted', text: 'No activity yet.' })));
      return;
    }
    list.replaceChildren(...entries.map(entry => compact ? activityLine(entry) :
      el('li', {},
        el('strong', { text: `${ACTION_LABELS[entry.action] || entry.action} — ${entry.target || '—'}` }),
        el('span', { text: formatDate(entry.createdAt) }))));
  }

  function planBadge(plan) {
    if (plan === 'active') return el('span', { className: 'badge badge-success', text: 'Premium' });
    if (plan === 'paused') return el('span', { className: 'badge badge-warning', text: 'Paused' });
    return el('span', { className: 'badge', text: 'Free' });
  }

  function renderBusinesses() {
    const needle = state.search.trim().toLowerCase();
    const rows = state.businesses.filter(item => !needle
      || String(item.name || '').toLowerCase().includes(needle)
      || String(item.ownerEmail || '').toLowerCase().includes(needle));
    $('businesses-count').textContent = `${rows.length} business${rows.length === 1 ? '' : 'es'}`;
    $('businesses-list').replaceChildren(...rows.map(item => {
      const actions = [];
      if (item.plan === 'active') {
        actions.push(button('Pause', { variant: 'secondary', onClick: () => setPremium(item, 'pause') }));
      } else {
        actions.push(button(item.plan === 'paused' ? 'Enable' : 'Enable Premium', { variant: 'primary', onClick: () => setPremium(item, 'enable') }));
      }
      actions.push(button('Delete account', { variant: 'danger-ghost', onClick: () => openDeleteDialog({
        accountId: item.ownerId,
        confirmText: item.name,
        summary: `Delete the account ${item.ownerEmail}? This also deletes the business “${item.name}”, its ${item.storeCount} active store${item.storeCount === 1 ? '' : 's'}, ${item.memberCount} team member${item.memberCount === 1 ? '' : 's'} and all products, customers and sales. This cannot be undone.`,
        hint: `Type the business name “${item.name}” to confirm.`
      }) }));
      return el('tr', {},
        el('td', { className: 'cell-strong', text: item.name }),
        el('td', { text: item.ownerEmail }),
        el('td', { className: 'num', text: String(item.storeCount) }),
        el('td', { className: 'num', text: String(item.memberCount) }),
        el('td', {}, planBadge(item.plan)),
        el('td', { className: 'muted', text: formatDate(item.createdAt) }),
        el('td', { className: 'row-actions' }, el('div', { className: 'button-row' }, actions)));
    }));
    $('businesses-empty').hidden = rows.length > 0;
  }

  async function setPremium(business, action) {
    try {
      await api('owner/businesses', {
        method: 'PATCH',
        body: { id: business.id, premium: action }
      });
      notify(action === 'enable' ? `Premium enabled for ${business.name}` : `Premium paused for ${business.name}`);
      await loadAll();
    } catch (error) {
      if (handleSessionError(error)) return;
      notify(error.message, 'error');
    }
  }

  async function resolveRequest(request, status) {
    try {
      await api('owner/requests', { method: 'PATCH', body: { id: request.id, status } });
      notify(status === 'done' ? 'Request marked done' : 'Request dismissed');
      await loadAll();
    } catch (error) {
      if (handleSessionError(error)) return;
      notify(error.message, 'error');
    }
  }

  function renderRequestList(listId, emptyId, items) {
    const list = $(listId);
    list.replaceChildren(...items.map(item => {
      const resolved = item.status !== 'open';
      const actions = [];
      if (!resolved) {
        if (item.kind === 'premium' && item.businessId) {
          actions.push(button('Enable Premium', { variant: 'primary', onClick: () => setPremium({ id: item.businessId, name: item.businessName }, 'enable') }));
        }
        if (item.kind === 'deletion' && item.accountId) {
          const expected = item.ownedBusinessName || item.email;
          const summary = item.ownedBusinessName
            ? `Delete the account ${item.email}? This also deletes the business “${item.ownedBusinessName}” and all its stores, team members, products, customers and sales. This cannot be undone.`
            : `Delete the team member account ${item.email}? The business “${item.businessName}” keeps its data and other team members. This cannot be undone.`;
          actions.push(button('Delete account', { variant: 'danger-ghost', onClick: () => openDeleteDialog({
            accountId: item.accountId,
            confirmText: expected,
            summary,
            hint: `Type “${expected}” to confirm.`
          }) }));
        }
        actions.push(button('Dismiss', { variant: 'ghost', onClick: () => resolveRequest(item, 'dismissed') }));
      }
      return el('li', { className: resolved ? 'is-resolved' : '' },
        el('div', { className: 'owner-request-head' },
          el('strong', { text: item.businessName || item.email || 'Unknown business' }),
          el('span', { className: `badge ${item.status === 'open' ? 'badge-accent' : ''}`, text: item.status })),
        el('span', { className: 'muted', text: `${item.email || '—'} · ${formatDate(item.createdAt)}` }),
        item.message ? el('p', { text: item.message }) : null,
        actions.length ? el('div', { className: 'button-row' }, actions) : null);
    }));
    $(emptyId).hidden = items.length > 0;
  }

  function renderRequests() {
    renderRequestList('premium-requests-list', 'premium-requests-empty',
      state.requests.filter(item => item.kind === 'premium'));
    renderRequestList('deletion-requests-list', 'deletion-requests-empty',
      state.requests.filter(item => item.kind === 'deletion'));
  }

  function renderActivity() {
    const rows = state.audit.map(entry => {
      let details = '';
      try {
        const detail = typeof entry.detail === 'string' ? JSON.parse(entry.detail) : entry.detail;
        details = detail && Object.keys(detail).length ? JSON.stringify(detail) : '';
      } catch { details = ''; }
      return el('tr', {},
        el('td', { className: 'nowrap muted', text: formatDate(entry.createdAt) }),
        el('td', {}, el('span', { className: 'badge', text: ACTION_LABELS[entry.action] || entry.action })),
        el('td', { className: 'cell-strong', text: entry.target || '—' }),
        el('td', { className: 'muted', text: details || '—' }));
    });
    $('owner-audit-list').replaceChildren(...rows);
    $('owner-audit-empty').hidden = rows.length > 0;
  }

  // ---- Views ----------------------------------------------------------------
  const VIEW_TEXT = {
    overview: ['Overview', 'Usage of the OpenPOS cloud service at a glance.'],
    businesses: ['Businesses', 'Enable or pause Premium, and delete an account when its user requests it.'],
    requests: ['Requests', 'Premium and account deletion requests sent from the app.'],
    activity: ['Activity', 'Every action taken from this dashboard.']
  };

  function setView(view) {
    state.view = view;
    for (const name of ['overview', 'businesses', 'requests', 'activity']) {
      $(`view-${name}`).hidden = name !== view;
    }
    document.querySelectorAll('#owner-nav [data-view]').forEach(btn => {
      if (btn.dataset.view === view) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    $('owner-title').textContent = VIEW_TEXT[view][0];
    $('owner-subtitle').textContent = VIEW_TEXT[view][1];
  }

  document.querySelectorAll('#owner-nav [data-view]').forEach(btn => {
    btn.addEventListener('click', () => setView(btn.dataset.view));
  });
  $('business-search').addEventListener('input', event => {
    state.search = event.target.value;
    renderBusinesses();
  });
  $('owner-refresh').addEventListener('click', () => loadAll());

  // ---- Delete account dialog ------------------------------------------------
  const dialog = $('delete-dialog');
  const confirmInput = $('delete-confirm-input');
  const confirmBtn = $('delete-confirm-btn');

  function updateDeleteConfirm() {
    if (!state.deleteTarget) return;
    const matches = confirmInput.value.trim().toLowerCase() === state.deleteTarget.confirmText.trim().toLowerCase();
    confirmBtn.disabled = !matches;
  }

  function openDeleteDialog(target) {
    state.deleteTarget = target;
    $('delete-summary').textContent = target.summary;
    $('delete-hint').textContent = target.hint;
    $('delete-confirm-label').textContent = `Type “${target.confirmText}” to confirm`;
    confirmInput.value = '';
    $('delete-error').textContent = '';
    confirmBtn.disabled = true;
    dialog.showModal();
    setTimeout(() => confirmInput.focus(), 0);
  }

  confirmInput.addEventListener('input', updateDeleteConfirm);
  $('delete-cancel-btn').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { state.deleteTarget = null; });
  $('delete-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!state.deleteTarget || confirmBtn.disabled) return;
    const target = state.deleteTarget;
    confirmBtn.disabled = true;
    $('delete-error').textContent = '';
    try {
      await api('owner/accounts', {
        method: 'DELETE',
        body: { id: target.accountId, confirm: confirmInput.value.trim() }
      });
      dialog.close();
      notify('Account deleted');
      await loadAll();
    } catch (error) {
      if (handleSessionError(error)) { dialog.close(); return; }
      $('delete-error').textContent = error.message;
      confirmBtn.disabled = false;
    }
  });

  // ---- Sign in / out --------------------------------------------------------
  async function signOut() {
    try { await api('auth/logout', { method: 'POST', body: {} }); } catch { /* Show the login form anyway. */ }
    state.overview = null;
    state.businesses = [];
    state.requests = [];
    state.audit = [];
    $('owner-login-error').textContent = '';
    showScreen('owner-login');
  }

  $('owner-signout').addEventListener('click', signOut);
  $('owner-denied-signout').addEventListener('click', signOut);

  $('owner-login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.target);
    const submit = $('owner-login-submit');
    submit.disabled = true;
    $('owner-login-error').textContent = '';
    try {
      await api('auth/login', {
        method: 'POST',
        body: { email: form.get('email'), password: form.get('password') }
      });
      event.target.reset();
      await start();
    } catch (error) {
      $('owner-login-error').textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  async function start() {
    showScreen('owner-loading');
    try {
      const me = await api('auth/me');
      if (!me.user) { showScreen('owner-login'); return; }
      $('owner-email').textContent = me.user.email || '';
      await api('owner/overview');
    } catch (error) {
      if (error.status === 401) showScreen('owner-login');
      else if (error.status === 404) showScreen('owner-denied');
      else {
        showScreen('owner-login');
        $('owner-login-error').textContent = error.message;
      }
      return;
    }
    showScreen('owner-app');
    setView(state.view);
    await loadAll();
  }

  start();
})();
