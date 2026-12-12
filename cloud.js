(function () {
  const enabled = location.protocol !== 'file:';
  let client = null;
  let user = null;
  let business = null;
  let membership = null;
  let stores = [];
  let activeStore = null;
  let initError = null;
  let passwordRecovery = false;
  const storeKey = 'openpos.activeStore';

  function getClient() {
    if (!client) throw new Error('Cloud service is not initialized');
    return client;
  }

  function checkError(error) {
    if (error) throw new Error(error.message || 'Cloud request failed');
  }

  function loadSupabaseSdk() {
    return new Promise((resolve, reject) => {
      if (window.supabase?.createClient) return resolve();
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
      script.onload = () => window.supabase?.createClient ? resolve() : reject(new Error('Supabase SDK failed to load'));
      script.onerror = () => reject(new Error('Unable to load Supabase SDK'));
      document.head.appendChild(script);
    });
  }

  async function initialize() {
    if (!enabled) return;
    try {
      const response = await fetch('/api/config', { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Cloud configuration could not be loaded');
      const config = await response.json();
      if (!config.supabaseUrl || !config.supabaseAnonKey) {
        throw new Error('Cloud authentication is not configured');
      }
      await loadSupabaseSdk();
      if (!window.supabase?.createClient) throw new Error('Supabase client library did not load');
      client = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);

      client.auth.onAuthStateChange((event, session) => {
        user = session?.user || null;
        if (!user) clearWorkspace();
        if (event === 'PASSWORD_RECOVERY') {
          passwordRecovery = true;
          window.dispatchEvent(new Event('openpos-password-recovery'));
        }
      });
      const { data, error } = await client.auth.getSession();
      checkError(error);
      user = data.session?.user || null;
      passwordRecovery = new URLSearchParams(location.hash.slice(1)).get('type') === 'recovery';
    } catch (error) {
      initError = error;
    }
  }

  function clearWorkspace() {
    business = null;
    membership = null;
    stores = [];
    activeStore = null;
    try { sessionStorage.removeItem(storeKey); } catch { /* Storage may be unavailable. */ }
  }

  async function signIn(email, password) {
    const { data, error } = await getClient().auth.signInWithPassword({ email, password });
    checkError(error);
    user = data.user;
    return user;
  }

  async function signUp(email, password) {
    const url = new URL(location.href);
    url.search = '';
    url.hash = '';
    const invite = new URLSearchParams(location.search).get('invite');
    if (invite) url.searchParams.set('invite', invite);
    const { data, error } = await getClient().auth.signUp({
      email,
      password,
      options: { emailRedirectTo: url.toString() }
    });
    checkError(error);
    user = data.session?.user || null;
    return { user, needsConfirmation: !data.session };
  }

  async function signOut() {
    const { error } = await getClient().auth.signOut();
    checkError(error);
    user = null;
    clearWorkspace();
  }

  async function sendPasswordReset(email) {
    const { error } = await getClient().auth.resetPasswordForEmail(email, {
      redirectTo: `${location.origin}${location.pathname}`
    });
    checkError(error);
  }

  async function updatePassword(password) {
    const { error } = await getClient().auth.updateUser({ password });
    checkError(error);
  }

  function clearPasswordRecovery() {
    passwordRecovery = false;
    history.replaceState({}, '', `${location.origin}${location.pathname}`);
  }

  async function acceptInviteFromUrl() {
    const token = new URLSearchParams(location.search).get('invite');
    if (!token || !user) return false;
    const { error } = await getClient().rpc('accept_workspace_invite', { p_token: token });
    checkError(error);
    const url = new URL(location.href);
    url.searchParams.delete('invite');
    history.replaceState({}, '', url.toString());
    return true;
  }

  async function loadWorkspace() {
    if (!user) throw new Error('Sign in before loading a workspace');
    const { data, error } = await getClient()
      .from('business_members')
      .select('business_id,user_id,email,role,business:businesses(id,name)')
      .eq('user_id', user.id)
      .maybeSingle();
    checkError(error);
    if (!data) {
      clearWorkspace();
      return null;
    }

    membership = data;
    business = data.business;
    const { data: storeRows, error: storeError } = await getClient()
      .from('stores')
      .select('id,name,address,is_active')
      .eq('business_id', data.business_id)
      .eq('is_active', true)
      .order('name');
    checkError(storeError);
    stores = storeRows || [];
    const preferredId = (() => {
      try { return sessionStorage.getItem(storeKey); } catch { return null; }
    })();
    activeStore = stores.find(store => store.id === preferredId) || stores[0] || null;
    return { business, membership, stores, activeStore };
  }

  async function createBusiness(name, storeName) {
    if (!user) throw new Error('Sign in before creating a workspace');
    const { error } = await getClient().rpc('create_business', {
      p_name: name.trim(),
      p_store_name: storeName.trim()
    });
    checkError(error);
    return loadWorkspace();
  }

  async function createStore(name, address = '') {
    requireContext();
    const { error } = await getClient().rpc('create_store', {
      p_name: name.trim(),
      p_address: address.trim()
    });
    checkError(error);
    return loadWorkspace();
  }

  function setActiveStore(storeId) {
    const selected = stores.find(store => store.id === storeId);
    if (!selected) throw new Error('That store is not available in this workspace');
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
    const { data, error } = await getClient()
      .from('business_members')
      .select('user_id,email,role,created_at')
      .eq('business_id', business.id)
      .order('created_at');
    checkError(error);
    return data || [];
  }

  async function createInvite(email, role) {
    requireContext();
    const allowedRoles = ['admin', 'manager', 'cashier'];
    if (!allowedRoles.includes(role)) throw new Error('Choose a valid team role');
    const { data, error } = await getClient().rpc('create_workspace_invite', {
      p_email: email.trim().toLowerCase(),
      p_role: role
    });
    checkError(error);
    return new URL(`?invite=${encodeURIComponent(data)}`, location.origin).toString();
  }

  async function updateMemberRole(userId, role) {
    requireContext();
    if (!['admin', 'manager', 'cashier'].includes(role)) throw new Error('Choose a valid team role');
    const { error } = await getClient()
      .from('business_members')
      .update({ role })
      .eq('business_id', business.id)
      .eq('user_id', userId);
    checkError(error);
  }

  async function removeMember(userId) {
    requireContext();
    const { error } = await getClient()
      .from('business_members')
      .delete()
      .eq('business_id', business.id)
      .eq('user_id', userId);
    checkError(error);
  }

  window.OpenPOSCloud = {
    enabled,
    initialize,
    getError: () => initError,
    signIn,
    signUp,
    signOut,
    sendPasswordReset,
    updatePassword,
    isPasswordRecovery: () => passwordRecovery,
    clearPasswordRecovery,
    currentUser: () => user,
    isAuthenticated: () => Boolean(user),
    acceptInviteFromUrl,
    loadWorkspace,
    createBusiness,
    createStore,
    setActiveStore,
    requireContext,
    listMembers,
    createInvite,
    updateMemberRole,
    removeMember,
    get business() { return business; },
    get membership() { return membership; },
    get stores() { return stores.slice(); },
    get activeStore() { return activeStore; },
    get client() { return client; }
  };
})();
