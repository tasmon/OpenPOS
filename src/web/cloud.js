(function () {
  const enabled = location.protocol !== 'file:';
  let user = null;
  let business = null;
  let membership = null;
  let stores = [];
  let activeStore = null;
  let premium = { active: false, paused: false, expired: false, expiresAt: null, daysRemaining: null, requestedAt: null, deletionRequestedAt: null };
  let initError = null;
  const storeKey = 'openpos.activeStore';

  function errorMessage(error, fallback) {
    if (typeof error === 'string' && error.trim()) return error;
    if (error && typeof error === 'object') {
      if (typeof error.message === 'string' && error.message.trim()) return error.message;
      if (typeof error.error === 'string' && error.error.trim()) return error.error;
      try {
        const serialized = JSON.stringify(error);
        if (serialized && serialized !== '{}') return serialized;
      } catch { /* Use the request status when the error is not serializable. */ }
    }
    return fallback;
  }

  function clearWorkspace() {
    business = null;
    membership = null;
    stores = [];
    activeStore = null;
    premium = { active: false, paused: false, expired: false, expiresAt: null, daysRemaining: null, requestedAt: null, deletionRequestedAt: null };
    try { sessionStorage.removeItem(storeKey); } catch { /* Storage may be unavailable. */ }
  }

  async function request(path, { method = 'GET', body, storeScoped = true, storeId } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const selectedStore = storeId || activeStore?.id || (() => {
      try { return sessionStorage.getItem(storeKey); } catch { return null; }
    })();
    if (storeScoped && selectedStore) headers['X-OpenPOS-Store'] = selectedStore;
    const options = {
      method,
      credentials: 'same-origin',
      headers
    };
    if (body !== undefined) options.body = JSON.stringify(body);
    const response = await fetch(`/api/${path}`, options);
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(errorMessage(result.error, `Request failed (${response.status})`));
    }
    return result;
  }

  async function initialize() {
    if (!enabled) return;
    try {
      const result = await request('auth/me', { storeScoped: false });
      user = result.user;
      membership = result.membership;
    } catch (error) {
      initError = error;
    }
  }

  async function signIn(email, password) {
    const result = await request('auth/login', { method: 'POST', body: { email, password }, storeScoped: false });
    user = result.user;
    return user;
  }

  async function signUp(email, password) {
    const result = await request('auth/signup', { method: 'POST', body: { email, password }, storeScoped: false });
    user = result.user;
    return { user, recoveryCodes: result.recoveryCodes };
  }

  async function signOut() {
    await request('auth/logout', { method: 'POST', body: {}, storeScoped: false });
    user = null;
    clearWorkspace();
  }

  async function resetPassword(email, recoveryCode, password) {
    await request('auth/recover', {
      method: 'POST',
      body: { email, recoveryCode, password },
      storeScoped: false
    });
    user = null;
    clearWorkspace();
  }

  async function acceptInviteFromUrl() {
    const token = new URLSearchParams(location.search).get('invite');
    if (!token || !user) return false;
    await request('invites/accept', { method: 'POST', body: { token }, storeScoped: false });
    const url = new URL(location.href);
    url.searchParams.delete('invite');
    history.replaceState({}, '', url.toString());
    return true;
  }

  async function loadWorkspace() {
    if (!user) throw new Error('Sign in before loading a workspace');
    const result = await request('workspace', { storeScoped: false });
    if (!result.workspace) {
      clearWorkspace();
      return null;
    }
    business = result.workspace;
    membership = result.membership;
    stores = result.stores || [];
    premium = {
      active: Boolean(result.premium?.active),
      paused: Boolean(result.premium?.paused),
      expired: Boolean(result.premium?.expired),
      expiresAt: result.premium?.expiresAt || null,
      daysRemaining: result.premium?.daysRemaining == null ? null : Number(result.premium.daysRemaining),
      requestedAt: result.premium?.requestedAt || null,
      deletionRequestedAt: result.premium?.deletionRequestedAt || null
    };
    const preferredId = (() => {
      try { return sessionStorage.getItem(storeKey); } catch { return null; }
    })();
    activeStore = stores.find(store => store.id === preferredId && !store.locked)
      || stores.find(store => store.id === result.activeStore?.id && !store.locked)
      || stores.find(store => !store.locked)
      || stores[0]
      || null;
    if (activeStore) {
      try { sessionStorage.setItem(storeKey, activeStore.id); } catch { /* Selection remains active in memory. */ }
    }
    return { business, membership, stores, activeStore };
  }

  async function createBusiness(name, storeName) {
    if (!user) throw new Error('Sign in before creating a workspace');
    await request('workspace/business', {
      method: 'POST',
      body: { businessName: name.trim(), storeName: storeName.trim() },
      storeScoped: false
    });
    return loadWorkspace();
  }

  async function createStore(name, address = '') {
    requireContext();
    await request('workspace/stores', {
      method: 'POST',
      body: { name: name.trim(), address: address.trim() }
    });
    return loadWorkspace();
  }

  async function updateStore(storeId, name, address = '') {
    requireContext();
    await request(`workspace/stores/${encodeURIComponent(storeId)}`, {
      method: 'PATCH',
      body: { name: name.trim(), address: address.trim() }
    });
    return loadWorkspace();
  }

  async function deleteStore(storeId) {
    requireContext();
    await request(`workspace/stores/${encodeURIComponent(storeId)}`, { method: 'DELETE' });
    return loadWorkspace();
  }

  function setActiveStore(storeId) {
    const selected = stores.find(store => store.id === storeId);
    if (!selected) throw new Error('That store is not available in this workspace');
    if (selected.locked) throw new Error('This store is locked while Premium is paused');
    activeStore = selected;
    try { sessionStorage.setItem(storeKey, selected.id); } catch { /* Selection remains active in memory. */ }
    return selected;
  }

  function requireContext() {
    if (!user) throw new Error('Sign in to access cloud data');
    if (!business || !membership) throw new Error('Create or join a business before using cloud data');
    if (!activeStore) throw new Error('This business has no active store');
    return { business, membership, store: activeStore };
  }

  async function listMembers() {
    requireContext();
    return (await request('workspace/team')).members;
  }

  async function createInvite(email, role) {
    requireContext();
    if (!['admin', 'manager', 'cashier'].includes(role)) throw new Error('Choose a valid team role');
    const result = await request('workspace/invites', {
      method: 'POST',
      body: { email: email.trim().toLowerCase(), role }
    });
    const url = new URL(location.href);
    url.hash = '';
    url.searchParams.set('invite', result.token);
    return url.toString();
  }

  async function updateMemberRole(userId, role) {
    requireContext();
    if (!['admin', 'manager', 'cashier'].includes(role)) throw new Error('Choose a valid team role');
    await request(`workspace/team?userId=${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: { role }
    });
  }

  async function removeMember(userId) {
    requireContext();
    await request(`workspace/team?userId=${encodeURIComponent(userId)}`, { method: 'DELETE' });
  }

  async function requestPremium(message = '') {
    requireContext();
    await request('workspace/premium-request', {
      method: 'POST',
      body: { message: String(message || '').trim() },
      storeScoped: false
    });
    return loadWorkspace();
  }

  async function requestDeletion(message = '') {
    requireContext();
    await request('workspace/deletion-request', {
      method: 'POST',
      body: { message: String(message || '').trim() },
      storeScoped: false
    });
    return loadWorkspace();
  }

  async function recordsRequest(collection, { method = 'GET', id, ids, record, storeId } = {}) {
    const query = ids?.length ? `?ids=${encodeURIComponent(ids.join(','))}` : '';
    const path = `records/${encodeURIComponent(collection)}${id === undefined ? '' : `/${encodeURIComponent(id)}`}${query}`;
    return request(path, {
      method,
      body: record === undefined ? undefined : { record },
      storeId
    });
  }

  window.OpenPOSCloud = {
    enabled,
    initialize,
    getError: () => initError,
    signIn,
    signUp,
    signOut,
    resetPassword,
    currentUser: () => user ? { ...user } : null,
    isAuthenticated: () => Boolean(user),
    acceptInviteFromUrl,
    loadWorkspace,
    createBusiness,
    createStore,
    updateStore,
    deleteStore,
    setActiveStore,
    requireContext,
    listMembers,
    createInvite,
    updateMemberRole,
    removeMember,
    requestPremium,
    requestDeletion,
    recordsRequest,
    get business() { return business; },
    get membership() { return membership; },
    get premium() { return { ...premium }; },
    get stores() { return stores.slice(); },
    get activeStore() { return activeStore; }
  };
})();
