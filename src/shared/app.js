// OpenPOS application controller, shared by the web and desktop editions.
// The edition is fixed at build time by <html data-edition="web|desktop">.
(async function(){
const UI = window.OpenPOSUI;
const DB = window.OpenPOSDB;
const Auth = window.OpenPOSAuth;
const Cloud = window.OpenPOSCloud;
const I18n = window.OpenPOSI18n;
const EDITION = document.documentElement.dataset.edition === 'desktop' ? 'desktop' : 'web';
const IS_DESKTOP = EDITION === 'desktop';
const IS_CLOUD = !IS_DESKTOP && Cloud?.enabled === true;
const $ = id => document.getElementById(id);
const { el, icon, toast } = UI;

// ---------------------------------------------------------------------------
// Error reporting
let lastErrorAt = 0;
function reportRuntimeError(title, error){
  console.error(title, error);
  document.body.classList.remove('app-loading');
  const message = UI.errorText(error);
  if(/ResizeObserver loop/.test(message)) return;
  if(Date.now() - lastErrorAt < 1500) return; // avoid dialog storms
  lastErrorAt = Date.now();
  const details = el('pre', { className: 'error-details', text: (error && error.stack) || message });
  details.style.cssText = 'max-height:200px;overflow:auto;white-space:pre-wrap;font-size:12px;margin:0';
  UI.openDialog({ title, message: 'Something went wrong. If it keeps happening, copy these details and share them with support.', content: details, hideCancel: true, confirmLabel: 'Close' });
}
window.addEventListener('error', ev => reportRuntimeError('OpenPOS error', ev.error || ev.message));
window.addEventListener('unhandledrejection', ev => reportRuntimeError('OpenPOS error', ev.reason));

// ---------------------------------------------------------------------------
// State
const PAGES = ['pos','products','customers','users','reports','settings','help','about'];
const SETTING_KEYS = ['theme','language','currency','currency.customCode','currency.customSymbol','tax.rate','biz.name','biz.email','biz.phone','biz.address','biz.logo','invoice.prefix'];
const QUESTION_LABELS = {
  parents_meet:'City where your parents met', childhood_nick:'Childhood nickname', favourite_cousin:"Favourite cousin's name",
  mother_maiden:"Mother's maiden name", first_school:'First school', first_pet:"First pet's name",
  fav_teacher:'Favourite teacher', dream_city:'Dream city', best_friend:"Best friend's name"
};
const state = {
  page: 'pos',
  products: [],
  customers: [],
  cart: [],
  customer: null,
  lastSale: null,
  category: 'all',
  settings: new Map(),
  editingProductStores: new Map(),
  reportRows: []
};

// ---------------------------------------------------------------------------
// Settings & formatting
function setting(key, fallback = null){
  const value = state.settings.get(key);
  return value === undefined || value === null || value === '' ? fallback : value;
}
async function saveSetting(key, value){
  await DB.setSetting(key, value);
  state.settings.set(key, value);
}
async function loadSettings(){
  const rows = await DB.getSettings(SETTING_KEYS);
  state.settings = new Map(rows.map(row => [row.key, row.value]));
  buildMoneyFormatter();
  applySettingsToUI();
}

let moneyFormatter = null;
function buildMoneyFormatter(){
  const currency = setting('currency','USD');
  const language = setting('language', navigator.language || 'en-US');
  if(currency === 'CUSTOM'){
    const symbol = setting('currency.customSymbol') || setting('currency.customCode') || '¤';
    let number;
    try{ number = new Intl.NumberFormat(language,{minimumFractionDigits:2,maximumFractionDigits:2}); }
    catch{ number = new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}); }
    moneyFormatter = value => `${symbol}${number.format(Number(value)||0)}`;
    return;
  }
  try{
    const formatter = new Intl.NumberFormat(language,{style:'currency',currency});
    moneyFormatter = value => formatter.format(Number(value)||0);
  }catch{
    moneyFormatter = value => `${currency} ${(Number(value)||0).toFixed(2)}`;
  }
}
function money(value){ if(!moneyFormatter) buildMoneyFormatter(); return moneyFormatter(value); }
const DEFAULT_INVOICE_PREFIX = 'INV-';
function cleanInvoicePrefix(value){ return String(value ?? '').replace(/[^\p{L}\p{N}\-_/.#]/gu, '').slice(0, 12); }
function invoicePrefixSetting(){ return cleanInvoicePrefix(setting('invoice.prefix', DEFAULT_INVOICE_PREFIX)); }
// Sales made before invoice numbers existed: desktop sale IDs were already sequential,
// so they become the invoice number; old web sales keep their short ID.
function invoiceLabel(sale){
  if(!sale) return '';
  const number = sale.invoiceNumber ?? (!IS_CLOUD && Number.isInteger(sale.id) ? sale.id : undefined);
  if(number === undefined || number === null) return sale.id !== undefined ? `#${String(sale.id).slice(0, 8)}` : '';
  // Older sales never had a prefix setting, so they keep the default whatever the setting is now.
  const prefix = sale.invoicePrefix !== undefined ? sale.invoicePrefix : DEFAULT_INVOICE_PREFIX;
  return `${prefix}${String(number).padStart(6, '0')}`;
}
function taxRate(){ return UI.clampNumber(setting('tax.rate',0), 0, 100, 0); }
function formatDate(value){ const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(); }
function formatDateTime(value){ const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(); }

function applyTheme(theme){
  document.documentElement.setAttribute('data-theme', theme);
  try{ localStorage.setItem('openpos.theme', theme); }catch{ /* Storage may be unavailable. */ }
}

function applyLanguage(lang){
  const t = I18n.resolveTranslations(lang);
  document.documentElement.lang = lang || 'en';
  document.documentElement.dir = I18n.isRtl(lang) ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-nav-label]').forEach(node => {
    const index = PAGES.indexOf(node.dataset.navLabel);
    if(!node.dataset.defaultText) node.dataset.defaultText = node.textContent;
    const translated = lang && lang !== 'en' ? t.nav?.[index] : null;
    node.textContent = translated || node.dataset.defaultText;
  });
  document.querySelectorAll('[data-i18n]').forEach(node => {
    if(!node.dataset.defaultText) node.dataset.defaultText = node.textContent;
    const translated = lang && lang !== 'en' ? t[node.dataset.i18n] : null;
    node.textContent = translated || node.dataset.defaultText;
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(node => {
    if(node.dataset.defaultPlaceholder === undefined) node.dataset.defaultPlaceholder = node.placeholder;
    const translated = lang && lang !== 'en' ? t[node.dataset.i18nPlaceholder] : null;
    node.placeholder = translated || node.dataset.defaultPlaceholder;
  });
}

function applySettingsToUI(){
  const theme = setting('theme','light');
  const lang = setting('language','en');
  const currency = setting('currency','USD');
  applyTheme(theme);
  applyLanguage(lang);
  $('theme-select').value = theme;
  $('lang-select').value = lang;
  $('currency-select').value = currency;
  for(const select of [$('theme-select'),$('lang-select'),$('currency-select')]) select.dataset.savedValue = select.value;
  const customCode = setting('currency.customCode','');
  const customSymbol = setting('currency.customSymbol','');
  const customOption = $('currency-select').querySelector('option[value="CUSTOM"]');
  customOption.textContent = customCode && customSymbol ? `${customCode} (${customSymbol})` : 'Custom currency…';
  $('custom-currency-code').value = customCode;
  $('custom-currency-symbol').value = customSymbol;
  $('custom-currency-form').hidden = currency !== 'CUSTOM' || Boolean(customCode && customSymbol);
  $('tax-rate').value = String(taxRate());
  $('biz-name').value = setting('biz.name','');
  $('biz-email').value = setting('biz.email','');
  $('biz-phone').value = setting('biz.phone','');
  $('biz-address').value = setting('biz.address','');
  $('invoice-prefix').value = invoicePrefixSetting();
  renderLogoPreview();
  if($('sidebar-business')) $('sidebar-business').textContent = setting('biz.name') || 'OpenPOS';
}

// ---------------------------------------------------------------------------
// Roles & navigation
function role(){ return Auth.currentUser()?.role || null; }
function isAdmin(){ return role() === 'admin'; }
function isManager(){ return ['admin','manager'].includes(role()); }
function canOpen(page){
  if(!PAGES.includes(page)) return false;
  if(page === 'users') return isAdmin();
  if(page === 'products' || page === 'settings') return isManager();
  return true;
}
function showPage(page){
  if(!canOpen(page)) page = 'pos';
  state.page = page;
  for(const name of PAGES){
    const section = $(`page-${name}`);
    if(section) section.hidden = name !== page;
  }
  document.querySelectorAll('#main-nav [data-page]').forEach(button => {
    if(button.dataset.page === page) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  });
  if(page === 'reports') generateReport().catch(error => toast(UI.errorText(error),{type:'error'}));
  if(page === 'users') renderUsers().catch(error => toast(UI.errorText(error),{type:'error'}));
  if(page === 'pos') setTimeout(() => $('product-search').focus(), 0);
  const content = $('main');
  if(content) content.scrollTop = 0;
  window.scrollTo(0,0);
}
document.querySelectorAll('#main-nav [data-page]').forEach(button => button.addEventListener('click', () => showPage(button.dataset.page)));

function applyRoleVisibility(){
  document.querySelectorAll('#main-nav [data-page]').forEach(button => { button.hidden = !canOpen(button.dataset.page); });
  document.querySelectorAll('.manager-only').forEach(node => { node.hidden = !isManager(); });
  const sectionLabel = document.querySelector('.side-nav-section');
  if(sectionLabel) sectionLabel.hidden = !isManager();
  // Restoring a desktop backup replaces user accounts, so it is admin-only there.
  $('import-backup').hidden = IS_DESKTOP ? !isAdmin() : !isManager();
  if($('stores-panel')) $('stores-panel').hidden = !(IS_CLOUD && isAdmin());
  if($('premium-card')) $('premium-card').hidden = !(IS_CLOUD && isAdmin());
  if($('account-data-card')) $('account-data-card').hidden = !(IS_CLOUD && isManager());
  renderPremiumUI();
}

function showPublic(sectionId){
  $('app-view').hidden = true;
  $('public-view').hidden = false;
  for(const id of ['first-run','auth-gate','password-reset','workspace-setup']){
    const section = $(id);
    if(section) section.hidden = id !== sectionId;
  }
  const focusTarget = $(sectionId)?.querySelector('input');
  if(focusTarget) setTimeout(() => focusTarget.focus(), 0);
}
function showApp(){
  $('public-view').hidden = true;
  $('app-view').hidden = false;
}

function updateUserChip(){
  const user = Auth.currentUser();
  const name = user?.username || '—';
  $('current-user').textContent = name;
  $('current-role').textContent = IS_CLOUD ? (user?.businessRole || '') : (user?.role || '');
  $('user-avatar').textContent = (name.trim()[0] || '?').toUpperCase();
  if($('user-menu-business')) $('user-menu-business').textContent = IS_CLOUD && Cloud.business ? Cloud.business.name : '';
}

// ---------------------------------------------------------------------------
// Session flow
async function enterApp(){
  if(IS_CLOUD){
    const params = new URLSearchParams(location.search);
    if(params.get('invite')){
      try{ await Cloud.acceptInviteFromUrl(); toast('Invitation accepted'); }
      catch(error){
        const url = new URL(location.href);
        url.searchParams.delete('invite');
        history.replaceState({}, '', url.toString());
        await UI.alert(UI.errorText(error), { title: 'Could not accept invitation' });
      }
    }
    const workspace = await Cloud.loadWorkspace();
    if(!workspace){
      $('workspace-error').textContent = '';
      showPublic('workspace-setup');
      return;
    }
    renderStoreSwitcher();
    renderStoresList();
    renderPremiumUI();
  }
  updateUserChip();
  applyRoleVisibility();
  showApp();
  showPage('pos');
  $('app-error').hidden = true;
  try{
    await loadSettings();
    await Promise.all([refreshProducts(), refreshCustomers(), loadLatestSale()]);
    renderCart();
    renderProductLocationInputs();
  }catch(error){
    console.error('Workspace loading failed', error);
    $('app-error').hidden = false;
    $('app-error').textContent = `Signed in, but the workspace could not finish loading: ${UI.errorText(error)}`;
  }
}

function resetSessionState(){
  state.cart = [];
  state.customer = null;
  state.lastSale = null;
  state.products = [];
  state.customers = [];
  renderCustomerChip();
}

async function signOut(){
  try{ await Auth.logout(); }
  catch(error){ toast(`Could not sign out: ${UI.errorText(error)}`,{type:'error'}); return; }
  resetSessionState();
  if(IS_DESKTOP){
    $('login-form').reset();
    showPublic('auth-gate');
  }else{
    $('login-form').reset();
    setSignUpMode(false);
    showPublic('auth-gate');
  }
}

// ---- Web: sign in / sign up / recovery / workspace --------------------------
let signUpMode = false;
function setSignUpMode(on){
  if(IS_DESKTOP) return;
  signUpMode = on;
  $('auth-title').textContent = on ? 'Create your account' : 'Sign in';
  $('auth-subtitle').textContent = on ? 'Your email is your login name. Save the recovery codes shown next.' : 'Use your email address to continue.';
  $('login-submit').textContent = on ? 'Create account' : 'Sign in';
  $('auth-switch-text').textContent = on ? 'Already have an account?' : 'New to OpenPOS?';
  $('show-create').textContent = on ? 'Sign in instead' : 'Create an account';
  $('forgot-row').hidden = on;
  const password = $('login-form').elements.password;
  password.autocomplete = on ? 'new-password' : 'current-password';
  password.minLength = on ? 12 : 0;
  password.placeholder = on ? 'At least 12 characters' : '';
  $('auth-error').textContent = '';
}

async function showRecoveryCodes(codes){
  const list = el('div', { className: 'recovery-codes' }, codes.map(code => el('span', { text: code })));
  const copy = UI.button('Copy codes', { iconName: 'copy', size: 'sm', onClick: async () => {
    try{ await navigator.clipboard.writeText(codes.join('\n')); copy.lastChild.textContent = 'Copied'; }
    catch{ copy.lastChild.textContent = 'Select the codes to copy'; }
  }});
  const save = UI.button('Download as text file', { iconName: 'download', size: 'sm', onClick: () => UI.download('openpos-recovery-codes.txt', codes.join('\r\n'), 'text/plain') });
  await UI.openDialog({
    title: 'Save your recovery codes',
    message: 'These codes are shown only once. Each one can reset your password one time. Store them somewhere private, away from this device.',
    content: el('div', { className: 'stack-form' }, list, el('div', { className: 'button-row' }, copy, save)),
    confirmLabel: 'I saved my codes',
    hideCancel: true,
    wide: true
  });
}

if(!IS_DESKTOP){
  $('show-create').addEventListener('click', () => setSignUpMode(!signUpMode));
  $('login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.target);
    const submit = $('login-submit');
    submit.disabled = true;
    $('auth-error').textContent = '';
    try{
      if(signUpMode){
        const result = await Auth.signUp(form.get('email'), form.get('password'));
        setSignUpMode(false);
        await showRecoveryCodes(result.recoveryCodes);
      }else{
        await Auth.login(form.get('email'), form.get('password'));
      }
      event.target.reset();
      await enterApp();
    }catch(error){
      $('auth-error').textContent = UI.errorText(error);
    }finally{ submit.disabled = false; }
  });
  $('forgot-pw').addEventListener('click', () => {
    $('password-reset-form').elements.email.value = $('login-form').elements.email.value.trim();
    $('password-reset-error').textContent = '';
    showPublic('password-reset');
  });
  $('cancel-password-reset').addEventListener('click', () => showPublic('auth-gate'));
  $('password-reset-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.target);
    try{
      await Auth.resetCloudPassword(form.get('email'), form.get('recoveryCode'), form.get('password'));
      event.target.reset();
      showPublic('auth-gate');
      $('auth-error').textContent = '';
      toast('Password reset. Sign in with your new password.');
    }catch(error){ $('password-reset-error').textContent = UI.errorText(error); }
  });
  $('workspace-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.target);
    try{
      await Cloud.createBusiness(form.get('businessName'), form.get('storeName'));
      event.target.reset();
      await enterApp();
    }catch(error){ $('workspace-error').textContent = `Could not create workspace: ${UI.errorText(error)}`; }
  });
  $('workspace-signout').addEventListener('click', signOut);
}

// ---- Desktop: first run, sign in, recovery ---------------------------------
if(IS_DESKTOP){
  $('create-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.target);
    const errorEl = $('create-error');
    errorEl.textContent = '';
    try{
      if(await Auth.hasLocalUsers()) throw new Error('An administrator already exists. Sign in instead.');
      if(form.get('password') !== form.get('confirm')) throw new Error('The passwords do not match');
      const qa = [1,2,3].map(n => ({ q: form.get(`q${n}`), answer: String(form.get(`a${n}`) || '') }));
      if(qa.filter(item => item.answer.trim()).length < 2) throw new Error('Answer at least two security questions');
      await Auth.createUser(form.get('username'), form.get('password'), 'admin', await Auth.hashSecurityAnswers(qa));
      await Auth.login(form.get('username'), form.get('password'));
      event.target.reset();
      await enterApp();
      toast('Welcome to OpenPOS Desktop');
    }catch(error){ errorEl.textContent = UI.errorText(error); }
  });
  $('restore-first-run').addEventListener('click', async () => {
    const file = await UI.readFile('application/json,.json');
    if(!file) return;
    try{
      await DB.importBackupFile(file, { getPassword: () => UI.prompt('Backup password', { title: 'Encrypted backup', type: 'password', required: true }) });
      await loadSettings();
      toast('Backup restored. Sign in with an account from that backup.');
      showPublic('auth-gate');
    }catch(error){ $('create-error').textContent = UI.errorText(error); }
  });
  $('login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.target);
    $('auth-error').textContent = '';
    try{
      await Auth.login(form.get('username'), form.get('password'));
      event.target.reset();
      await enterApp();
    }catch(error){ $('auth-error').textContent = UI.errorText(error); }
  });
  $('forgot-pw').addEventListener('click', async () => {
    const username = await UI.prompt('Username', { title: 'Reset a password', value: $('login-form').elements.username.value, required: true, confirmLabel: 'Continue' });
    if(!username) return;
    const user = await Auth.getUserByUsername(username);
    if(!user || !user.securityQA?.length){
      await UI.alert('No security questions are saved for that account. Ask an admin to set a new password from the Users page.', { title: 'Cannot reset here' });
      return;
    }
    const fields = user.securityQA.map((qa, index) => ({ name: `a${index}`, label: QUESTION_LABELS[qa.q] || qa.q, placeholder: 'Leave blank to skip' }));
    fields.push({ name: 'password', label: 'New password', type: 'password', required: true, minLength: Auth.MIN_LOCAL_PASSWORD, autocomplete: 'new-password' });
    const values = await UI.openDialog({ title: `Reset password for ${user.username}`, message: 'Answer at least two questions.', fields, confirmLabel: 'Reset password' });
    if(!values) return;
    const answers = {};
    user.securityQA.forEach((qa, index) => { if(values[`a${index}`]) answers[qa.q] = values[`a${index}`]; });
    try{
      await Auth.resetPassword(user.username, answers, values.password);
      $('auth-error').textContent = '';
      toast('Password reset. You can sign in now.');
    }catch(error){ await UI.alert(UI.errorText(error), { title: 'Password not reset' }); }
  });
}

async function changePasswordFlow(){
  const values = await UI.openDialog({
    title: 'Change password',
    fields: [
      { name: 'current', label: 'Current password', type: 'password', required: true, autocomplete: 'current-password' },
      { name: 'next', label: 'New password', type: 'password', required: true, minLength: Auth.MIN_LOCAL_PASSWORD, autocomplete: 'new-password' },
      { name: 'confirm', label: 'Confirm new password', type: 'password', required: true, autocomplete: 'new-password' }
    ],
    confirmLabel: 'Change password'
  });
  if(!values) return;
  try{
    if(values.next !== values.confirm) throw new Error('The new passwords do not match');
    await Auth.changePassword(values.current, values.next);
    toast('Password changed');
  }catch(error){ await UI.alert(UI.errorText(error), { title: 'Password not changed' }); }
}
if($('change-password')) $('change-password').addEventListener('click', changePasswordFlow);

// ---- User menu --------------------------------------------------------------
const userMenu = $('user-menu');
const userMenuButton = $('user-menu-button');
function setUserMenu(open){
  userMenu.hidden = !open;
  userMenuButton.setAttribute('aria-expanded', String(open));
  if(open) userMenu.querySelector('button:not([hidden])')?.focus();
}
userMenuButton.addEventListener('click', event => { event.stopPropagation(); setUserMenu(userMenu.hidden); });
document.addEventListener('click', event => { if(!userMenu.hidden && !userMenu.contains(event.target)) setUserMenu(false); });
document.addEventListener('keydown', event => { if(event.key === 'Escape' && !userMenu.hidden){ setUserMenu(false); userMenuButton.focus(); } });
userMenu.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', async () => {
  setUserMenu(false);
  const action = button.dataset.action;
  if(action === 'settings') showPage('settings');
  else if(action === 'about') showPage('about');
  else if(action === 'password') changePasswordFlow();
  else if(action === 'install') installApp();
  else if(action === 'logout'){
    if(await UI.confirm('Sign out of OpenPOS?', { title: 'Sign out', confirmLabel: 'Sign out' })) signOut();
  }
}));

// ---------------------------------------------------------------------------
// Stores (web)
function renderStoreSwitcher(){
  if(!IS_CLOUD) return;
  const select = $('active-store');
  const stores = Cloud.stores;
  select.replaceChildren(...stores.map(store => el('option', {
    value: store.id,
    text: store.locked ? `${store.name} (locked)` : store.name,
    selected: store.id === Cloud.activeStore?.id,
    disabled: store.locked
  })));
  $('store-switcher').hidden = stores.length === 0;
}
if(IS_CLOUD){
  $('active-store').addEventListener('change', async event => {
    try{
      Cloud.setActiveStore(event.target.value);
      state.cart = [];
      state.customer = null;
      renderCustomerChip();
      await loadSettings();
      await Promise.all([refreshProducts(), refreshCustomers(), loadLatestSale()]);
      renderCart();
      renderProductLocationInputs();
      if(state.page === 'reports') generateReport();
      toast(`Switched to ${Cloud.activeStore.name}`, { type: 'info' });
    }catch(error){ toast(`Could not switch store: ${UI.errorText(error)}`, { type: 'error' }); }
  });
}

function renderStoresList(){
  const list = $('stores-list');
  if(!list || !IS_CLOUD) return;
  list.replaceChildren(...Cloud.stores.map(store => {
    const remove = UI.button('Delete', { variant: 'danger-ghost', size: 'sm', onClick: () => deleteStore(store) });
    remove.disabled = Cloud.stores.length <= 1;
    if(remove.disabled) remove.title = 'A workspace must keep at least one store';
    return el('li', {},
      icon('store', 16),
      el('span', { className: 'grow' }, el('strong', { text: store.name }), store.address ? el('span', { className: 'cell-sub', text: store.address }) : null),
      store.locked ? el('span', { className: 'badge badge-warning', text: 'Locked' }) : null,
      store.id === Cloud.activeStore?.id ? el('span', { className: 'badge badge-accent', text: 'Current' }) : null,
      UI.button('Edit', { variant: 'ghost', size: 'sm', onClick: () => editStore(store) }),
      remove);
  }));
}
function editStore(store){
  const form = $('store-form');
  $('store-id').value = store.id;
  form.elements.name.value = store.name;
  form.elements.address.value = store.address || '';
  $('store-submit').textContent = 'Update store';
  $('store-cancel').hidden = false;
  form.elements.name.focus();
}
function resetStoreForm(){
  $('store-form').reset();
  $('store-id').value = '';
  $('store-submit').textContent = 'Add store';
  $('store-cancel').hidden = true;
}
async function deleteStore(store){
  if(!await UI.confirm(`${store.name} will be removed from location selection. Its existing records are kept on the server.`, { title: `Delete ${store.name}?`, confirmLabel: 'Delete store', danger: true })) return;
  const previous = Cloud.activeStore?.id;
  try{
    await Cloud.deleteStore(store.id);
    if($('store-id').value === store.id) resetStoreForm();
    renderStoreSwitcher();
    renderStoresList();
    renderProductLocationInputs();
    if(previous !== Cloud.activeStore?.id){
      state.cart = []; state.customer = null; renderCustomerChip();
      await loadSettings();
      await Promise.all([refreshProducts(), refreshCustomers(), loadLatestSale()]);
      renderCart();
    }
    toast('Store deleted');
  }catch(error){ toast(`Could not delete store: ${UI.errorText(error)}`, { type: 'error' }); }
}
if($('store-form')){
  $('store-cancel').addEventListener('click', resetStoreForm);
  $('store-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.target);
    const id = form.get('id');
    try{
      if(id) await Cloud.updateStore(id, form.get('name'), form.get('address'));
      else await Cloud.createStore(form.get('name'), form.get('address'));
      resetStoreForm();
      renderStoreSwitcher();
      renderStoresList();
      renderProductLocationInputs();
      toast(id ? 'Store updated' : 'Store added');
    }catch(error){ toast(`Could not save store: ${UI.errorText(error)}`, { type: 'error' }); }
  });
}

// Premium plan and account requests (web only)
function renderPremiumUI(){
  if(!IS_CLOUD || !$('premium-card')) return;
  const premium = Cloud.premium;
  const badge = $('premium-status-badge');
  const text = $('premium-status-text');
  const requestBtn = $('premium-request-btn');
  const requestLabel = $('premium-request-label');
  const limitNote = $('store-limit-note');
  const storeForm = $('store-form');
  if(premium.active){
    badge.className = 'badge badge-success';
    badge.textContent = 'Premium active';
    const days = premium.daysRemaining;
    const until = premium.expiresAt ? new Date(premium.expiresAt).toLocaleDateString() : '';
    text.textContent = 'Your business can use multiple store locations. Add a store below.' + (days != null ? ' Premium ends in ' + days + ' day' + (days === 1 ? '' : 's') + ' (on ' + until + ').' : '');
  }else if(premium.paused){
    badge.className = 'badge badge-warning';
    badge.textContent = premium.expired ? 'Expired' : 'Paused';
    text.textContent = premium.expired
      ? 'Your 365-day Premium period has ended. Only your main store is available. Other locations keep their data and unlock when the developer enables Premium again.'
      : 'Premium is paused. Only your main store is available. Other locations keep their data and unlock when the developer enables Premium again.';
  }else if(premium.requestedAt){
    badge.className = 'badge badge-accent';
    badge.textContent = 'Request sent';
    text.textContent = 'Your Premium request was received. The developer will enable Premium for this business after checking the donation.';
  }else{
    badge.className = 'badge';
    badge.textContent = 'Free plan';
    text.textContent = 'The free plan includes one store location. Donate 3,500 BDT or more, then request Premium to add more.';
  }
  const pending = !premium.active && Boolean(premium.requestedAt);
  requestBtn.hidden = premium.active || pending;
  requestLabel.textContent = premium.paused ? 'Request Premium again' : 'I donated — request Premium';
  if(limitNote){
    limitNote.hidden = premium.active;
    limitNote.textContent = premium.paused
      ? 'Premium is paused, so no new stores can be added. Only your main store is available.'
      : 'Multi-store locations need Premium. The free plan includes one store location.';
  }
  if(storeForm) storeForm.hidden = !premium.active;
  const deletionBtn = $('deletion-request-btn');
  const deletionStatus = $('deletion-status-text');
  if(deletionBtn && deletionStatus){
    if(premium.deletionRequestedAt){
      deletionBtn.hidden = true;
      deletionStatus.textContent = 'Your deletion request was sent. The developer will delete the account and its data.';
    }else{
      deletionBtn.hidden = false;
      deletionStatus.textContent = 'The request appears in the developer\'s dashboard. OpenPOS does not send email.';
    }
  }
}
if(IS_CLOUD && $('premium-request-btn')){
  $('premium-request-btn').addEventListener('click', async () => {
    const values = await UI.openDialog({
      title: 'Request Premium',
      message: 'Tell the developer about your donation (date, amount or reference). Send the request, then the developer checks the donation and enables Premium for this business.',
      fields: [{ name: 'message', label: 'Donation details (optional)', placeholder: 'e.g. 3,500 BDT on 28 Dec, reference 1234' }],
      confirmLabel: 'Send request'
    });
    if(!values) return;
    try{
      await Cloud.requestPremium(values.message);
      renderStoreSwitcher();
      renderStoresList();
      renderPremiumUI();
      toast('Premium request sent');
    }catch(error){ toast(UI.errorText(error), { type: 'error' }); }
  });
}
if(IS_CLOUD && $('deletion-request-btn')){
  $('deletion-request-btn').addEventListener('click', async () => {
    if(!await UI.confirm('The developer will delete your account and all business data, including stores, products, sales and team members. This cannot be undone.', { title: 'Request account deletion?', confirmLabel: 'Request deletion', danger: true })) return;
    try{
      await Cloud.requestDeletion();
      renderPremiumUI();
      toast('Deletion request sent');
    }catch(error){ toast(UI.errorText(error), { type: 'error' }); }
  });
}

// ---------------------------------------------------------------------------
// Products
const SWATCHES = ['#2563eb','#7c3aed','#db2777','#ea580c','#16a34a','#0891b2','#ca8a04','#4f46e5','#dc2626','#0d9488'];
function swatchFor(text){
  let hash = 0;
  for(const char of String(text || '?')) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return SWATCHES[hash % SWATCHES.length];
}
function isTracked(product){ return product.stock !== undefined && product.stock !== null && product.stock !== '' && Number.isFinite(Number(product.stock)); }
function stockBadge(product){
  if(!isTracked(product)) return el('span', { className: 'badge', text: 'Not tracked' });
  const stock = Number(product.stock);
  if(stock <= 0) return el('span', { className: 'badge badge-danger', text: 'Out of stock' });
  if(stock <= 5) return el('span', { className: 'badge badge-warning', text: `${stock} left` });
  return el('span', { className: 'badge badge-success', text: `${stock} in stock` });
}
function sortByName(items){ return items.slice().sort((a,b) => String(a.name||'').localeCompare(String(b.name||''), undefined, { sensitivity: 'base' })); }

async function refreshProducts(){
  state.products = sortByName(await DB.getAll('products'));
  renderCategoryChips();
  renderCatalog();
  renderProductTable();
  $('category-options').replaceChildren(...categories().map(name => el('option', { value: name })));
}
function categories(){
  return [...new Set(state.products.map(product => String(product.category || '').trim()).filter(Boolean))].sort((a,b) => a.localeCompare(b));
}

function renderCategoryChips(){
  const names = categories();
  if(state.category !== 'all' && !names.includes(state.category)) state.category = 'all';
  const chip = (value, label) => el('button', { type: 'button', className: 'chip', 'aria-pressed': String(state.category === value), text: label, onClick: () => { state.category = value; renderCategoryChips(); renderCatalog(); } });
  $('category-chips').replaceChildren(chip('all','All products'), ...names.map(name => chip(name, name)));
  $('category-chips').hidden = names.length === 0;
}

function searchMatches(product, query){
  if(!query) return true;
  const q = query.toLowerCase();
  return [product.name, product.code, product.category].some(value => String(value || '').toLowerCase().includes(q));
}
function catalogResults(){
  const query = $('product-search').value.trim();
  return state.products.filter(product => (state.category === 'all' || String(product.category||'').trim() === state.category) && searchMatches(product, query));
}
function renderCatalog(){
  const results = catalogResults();
  const query = $('product-search').value.trim().toLowerCase();
  const inCart = new Map(state.cart.map(item => [String(item.id), item.qty]));
  const grid = $('product-grid');
  grid.replaceChildren(...results.map(product => {
    const out = isTracked(product) && Number(product.stock) <= 0;
    const qty = inCart.get(String(product.id));
    const tile = el('button', { type: 'button', className: `product-tile${query && String(product.code||'').toLowerCase() === query ? ' is-match' : ''}`, disabled: out, title: product.code ? `${product.name} · ${product.code}` : product.name, onClick: () => addToCart(product) },
      el('span', { className: 'tile-swatch', text: String(product.name || '?').trim().slice(0,2).toUpperCase() }),
      el('span', { className: 'tile-name', text: product.name || 'Unnamed product' }),
      el('span', { className: 'tile-meta' }, el('span', { className: 'tile-price', text: money(product.price) }), isTracked(product) ? el('span', { className: `tile-stock ${Number(product.stock) <= 5 ? 'badge badge-warning' : 'muted'}`, text: out ? 'Sold out' : `${product.stock} left` }) : null),
      qty ? el('span', { className: 'tile-qty', text: String(qty) }) : null);
    tile.querySelector('.tile-swatch').style.background = swatchFor(product.category || product.name);
    return tile;
  }));
  const empty = results.length === 0;
  $('product-grid-empty').hidden = !empty;
  if(empty){
    $('product-grid-empty').querySelector('strong').textContent = state.products.length ? 'No matching products' : 'No products yet';
    $('product-grid-empty-text').textContent = state.products.length ? 'Try another search or category.' : (isManager() ? 'Add products from the Products page to start selling.' : 'Ask a manager to add products.');
  }
}

function renderProductTable(){
  const query = $('products-filter').value.trim();
  const rows = state.products.filter(product => searchMatches(product, query));
  $('products-list').replaceChildren(...rows.map(product => el('tr', {},
    el('td', { className: 'cell-strong', text: product.name || '' }),
    el('td', { className: 'muted', text: product.code || '—' }),
    el('td', { text: product.category || '—' }),
    el('td', { className: 'num', text: money(product.price) }),
    el('td', { className: 'num' }, stockBadge(product)),
    el('td', { className: 'row-actions' },
      UI.button('', { variant: 'ghost', size: 'sm', iconName: 'edit', title: `Edit ${product.name}`, onClick: () => editProduct(product) }),
      UI.button('', { variant: 'danger-ghost', size: 'sm', iconName: 'trash', title: `Delete ${product.name}`, onClick: () => deleteProduct(product) }))
  )));
  $('products-empty').hidden = rows.length > 0;
  $('products-count').textContent = `${state.products.length} product${state.products.length === 1 ? '' : 's'}`;
}
$('products-filter').addEventListener('input', renderProductTable);

function renderProductLocationInputs(existingByStore = new Map()){
  if(!IS_CLOUD) return;
  $('product-stock-field').hidden = true;
  $('product-stock').required = false;
  const editing = Boolean($('product-id').value);
  $('product-location-options').replaceChildren(...Cloud.stores.map(store => {
    const existing = existingByStore.get(store.id);
    const available = el('input', { type: 'checkbox', className: 'location-available', value: store.id, 'aria-label': `Sell at ${store.name}` });
    available.checked = editing ? Boolean(existing) : store.id === Cloud.activeStore?.id;
    const stock = el('input', { type: 'number', min: '0', step: '1', className: 'location-stock', 'aria-label': `${store.name} stock`, value: String(existing?.stock ?? 0) });
    stock.disabled = !available.checked;
    available.addEventListener('change', () => { stock.disabled = !available.checked; });
    return el('label', { className: 'location-row' }, available, el('span', { text: store.name }), stock);
  }));
}

function resetProductForm(){
  $('product-form').reset();
  $('product-id').value = '';
  $('product-form-title').textContent = 'Add product';
  $('product-cancel').hidden = true;
  state.editingProductStores = new Map();
  renderProductLocationInputs();
}
$('product-cancel').addEventListener('click', resetProductForm);

async function editProduct(product){
  const form = $('product-form');
  $('product-id').value = product.id;
  form.elements.name.value = product.name || '';
  form.elements.code.value = product.code || '';
  form.elements.category.value = product.category || '';
  form.elements.price.value = product.price ?? 0;
  $('product-stock').value = String(product.stock ?? 0);
  $('product-form-title').textContent = 'Edit product';
  $('product-cancel').hidden = false;
  if(IS_CLOUD){
    const existingByStore = new Map();
    await Promise.all(Cloud.stores.map(async store => {
      const record = await DB.getById('products', product.id, { storeId: store.id });
      if(record) existingByStore.set(store.id, record);
    }));
    state.editingProductStores = existingByStore;
    renderProductLocationInputs(existingByStore);
  }
  showPage('products');
  form.elements.name.focus();
}

async function deleteProduct(product){
  const scope = IS_CLOUD && Cloud.stores.length > 1 ? ' It will be removed from every location.' : '';
  if(!await UI.confirm(`${product.name} will be deleted.${scope} Past sales are not affected.`, { title: 'Delete product?', confirmLabel: 'Delete', danger: true })) return;
  try{
    if(IS_CLOUD) await Promise.all(Cloud.stores.map(store => DB.del('products', product.id, { storeId: store.id })));
    else await DB.del('products', product.id);
    state.cart = state.cart.filter(item => String(item.id) !== String(product.id));
    if(String($('product-id').value) === String(product.id)) resetProductForm();
    await refreshProducts();
    renderCart();
    toast('Product deleted');
  }catch(error){ toast(`Delete failed: ${UI.errorText(error)}`, { type: 'error' }); }
}

$('product-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = new FormData(event.target);
  const id = String(form.get('id') || '');
  const name = String(form.get('name') || '').trim();
  const code = String(form.get('code') || '').trim();
  const category = String(form.get('category') || '').trim();
  const price = UI.roundMoney(Number.parseFloat(form.get('price')));
  const now = new Date().toISOString();
  try{
    if(!name || !Number.isFinite(Number.parseFloat(form.get('price'))) || price < 0) throw new Error('Enter a product name and a valid price');
    if(code){
      const duplicate = state.products.find(product => String(product.code||'').toLowerCase() === code.toLowerCase() && String(product.id) !== id);
      if(duplicate) throw new Error(`SKU ${code} is already used by ${duplicate.name}`);
    }
    if(IS_CLOUD){
      const rows = [...$('product-location-options').querySelectorAll('.location-row')].filter(row => row.querySelector('.location-available').checked);
      if(!rows.length) throw new Error('Select at least one location for this product');
      const productId = id || crypto.randomUUID();
      const selected = new Set();
      const writes = rows.map(row => {
        const storeId = row.querySelector('.location-available').value;
        const stock = Number(row.querySelector('.location-stock').value);
        if(!Number.isInteger(stock) || stock < 0) throw new Error('Stock must be a whole number of 0 or more');
        selected.add(storeId);
        const existing = state.editingProductStores.get(storeId);
        return DB.put('products', { ...(existing || {}), id: productId, name, code, category, price, stock, createdAt: existing?.createdAt || now, updatedAt: now }, { storeId });
      });
      const removals = id ? Cloud.stores.filter(store => !selected.has(store.id) && state.editingProductStores.has(store.id)).map(store => DB.del('products', productId, { storeId: store.id })) : [];
      await Promise.all([...writes, ...removals]);
    }else{
      const stock = Number(form.get('stock'));
      if(!Number.isInteger(stock) || stock < 0) throw new Error('Stock must be a whole number of 0 or more');
      const existing = id ? state.products.find(product => String(product.id) === id) : null;
      if(existing) await DB.put('products', { ...existing, name, code, category, price, stock, updatedAt: now });
      else await DB.add('products', { name, code, category, price, stock, createdAt: now });
    }
    resetProductForm();
    await refreshProducts();
    toast(id ? 'Product updated' : 'Product added');
    event.target.elements.name.focus();
  }catch(error){ toast(UI.errorText(error), { type: 'error' }); }
});

$('import-products-csv').addEventListener('click', async () => {
  const file = await UI.readFile('.csv,text/csv');
  if(!file) return;
  try{
    const rows = UI.csvToObjects(await file.text());
    if(!rows.length || !('name' in rows[0]) || !('price' in rows[0])) throw new Error('The CSV needs a header row with at least "name" and "price" columns');
    let imported = 0; const skipped = [];
    const now = new Date().toISOString();
    for(const [index, row] of rows.entries()){
      const price = Number.parseFloat(row.price);
      const stock = row.stock === '' || row.stock === undefined ? undefined : Number(row.stock);
      if(!row.name || !Number.isFinite(price) || price < 0 || (stock !== undefined && (!Number.isInteger(stock) || stock < 0))){ skipped.push(index + 2); continue; }
      await DB.add('products', { name: row.name, code: row.code || '', category: row.category || '', price: UI.roundMoney(price), ...(stock !== undefined ? { stock } : {}), createdAt: now });
      imported++;
    }
    await refreshProducts();
    const where = IS_CLOUD ? ` into ${Cloud.activeStore?.name}` : '';
    await UI.alert(`${imported} product${imported === 1 ? '' : 's'} imported${where}.${skipped.length ? `\n\nSkipped rows with a missing name or invalid price/stock: ${skipped.slice(0,20).join(', ')}${skipped.length > 20 ? '…' : ''}` : ''}`, { title: 'Import finished' });
  }catch(error){ await UI.alert(UI.errorText(error), { title: 'Import failed' }); }
});
$('export-products-csv').addEventListener('click', () => {
  const rows = [['name','code','category','price','stock'], ...state.products.map(p => [p.name, p.code, p.category, p.price, isTracked(p) ? p.stock : ''])];
  UI.download('products-export.csv', '﻿' + UI.toCsv(rows), 'text/csv;charset=utf-8');
});

// ---------------------------------------------------------------------------
// Customers
async function refreshCustomers(){
  state.customers = sortByName(await DB.getAll('customers'));
  renderCustomerTable();
}
function renderCustomerTable(){
  const query = $('customers-filter').value.trim().toLowerCase();
  const rows = state.customers.filter(customer => !query || [customer.name, customer.phone].some(value => String(value || '').toLowerCase().includes(query)));
  const manage = isManager();
  $('customers-list').replaceChildren(...rows.map(customer => el('tr', {},
    el('td', { className: 'cell-strong', text: customer.name || '' }),
    el('td', { text: customer.phone || '—' }),
    el('td', { className: 'muted', text: formatDate(customer.createdAt) || '—' }),
    el('td', { className: 'row-actions' }, manage ? [
      UI.button('', { variant: 'ghost', size: 'sm', iconName: 'edit', title: `Edit ${customer.name}`, onClick: () => editCustomer(customer) }),
      UI.button('', { variant: 'danger-ghost', size: 'sm', iconName: 'trash', title: `Delete ${customer.name}`, onClick: () => deleteCustomer(customer) })
    ] : [])
  )));
  $('customers-empty').hidden = rows.length > 0;
  $('customers-count').textContent = `${state.customers.length} customer${state.customers.length === 1 ? '' : 's'}`;
}
$('customers-filter').addEventListener('input', renderCustomerTable);
function resetCustomerForm(){
  $('customer-form').reset();
  $('customer-id').value = '';
  $('customer-form-title').textContent = 'Add customer';
  $('customer-cancel').hidden = true;
}
$('customer-cancel').addEventListener('click', resetCustomerForm);
function editCustomer(customer){
  const form = $('customer-form');
  $('customer-id').value = customer.id;
  form.elements.name.value = customer.name || '';
  form.elements.phone.value = customer.phone || '';
  $('customer-form-title').textContent = 'Edit customer';
  $('customer-cancel').hidden = false;
  form.elements.name.focus();
}
async function deleteCustomer(customer){
  if(!await UI.confirm(`${customer.name} will be deleted. Past sales keep the name on their receipts.`, { title: 'Delete customer?', confirmLabel: 'Delete', danger: true })) return;
  try{
    await DB.del('customers', customer.id);
    if(state.customer && String(state.customer.id) === String(customer.id)){ state.customer = null; renderCustomerChip(); }
    await refreshCustomers();
    toast('Customer deleted');
  }catch(error){ toast(`Delete failed: ${UI.errorText(error)}`, { type: 'error' }); }
}
async function createCustomer(name, phone){
  const customer = { name: String(name).trim(), phone: String(phone || '').trim(), createdAt: new Date().toISOString() };
  if(!customer.name) throw new Error('Enter a customer name');
  const id = await DB.add('customers', customer);
  customer.id = id;
  await refreshCustomers();
  return customer;
}
$('customer-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = new FormData(event.target);
  const id = String(form.get('id') || '');
  try{
    if(id){
      const existing = state.customers.find(customer => String(customer.id) === id);
      if(!existing) throw new Error('That customer no longer exists');
      const name = String(form.get('name') || '').trim();
      if(!name) throw new Error('Enter a customer name');
      await DB.put('customers', { ...existing, name, phone: String(form.get('phone') || '').trim(), updatedAt: new Date().toISOString() });
      await refreshCustomers();
    }else{
      await createCustomer(form.get('name'), form.get('phone'));
    }
    resetCustomerForm();
    toast(id ? 'Customer updated' : 'Customer added');
  }catch(error){ toast(UI.errorText(error), { type: 'error' }); }
});
$('import-customers-csv').addEventListener('click', async () => {
  const file = await UI.readFile('.csv,text/csv');
  if(!file) return;
  try{
    const rows = UI.csvToObjects(await file.text());
    if(!rows.length || !('name' in rows[0])) throw new Error('The CSV needs a header row with a "name" column');
    let imported = 0;
    const now = new Date().toISOString();
    for(const row of rows){
      if(!row.name) continue;
      await DB.add('customers', { name: row.name, phone: row.phone || '', createdAt: now });
      imported++;
    }
    await refreshCustomers();
    toast(`${imported} customer${imported === 1 ? '' : 's'} imported`);
  }catch(error){ await UI.alert(UI.errorText(error), { title: 'Import failed' }); }
});
$('export-customers-csv').addEventListener('click', () => {
  const rows = [['name','phone'], ...state.customers.map(c => [c.name, c.phone])];
  UI.download('customers-export.csv', '﻿' + UI.toCsv(rows), 'text/csv;charset=utf-8');
});

// ---------------------------------------------------------------------------
// Cart & checkout
function cartTotals(){ return UI.computeTotals(state.cart, $('cart-discount').value, taxRate()); }

function addToCart(product, quantity = 1){
  const existing = state.cart.find(item => String(item.id) === String(product.id));
  const wanted = (existing?.qty || 0) + quantity;
  if(isTracked(product) && wanted > Number(product.stock)){
    toast(Number(product.stock) <= 0 ? `${product.name} is out of stock` : `Only ${product.stock} ${product.name} in stock`, { type: 'error' });
    return false;
  }
  if(existing) existing.qty = wanted;
  else state.cart.push({ id: product.id, name: product.name, code: product.code || '', price: Number(product.price) || 0, qty: quantity, storeId: IS_CLOUD ? Cloud.activeStore?.id : undefined });
  renderCart();
  return true;
}
function changeQty(item, delta){
  const product = state.products.find(p => String(p.id) === String(item.id));
  const next = item.qty + delta;
  if(next <= 0){ state.cart = state.cart.filter(entry => entry !== item); renderCart(); return; }
  if(delta > 0 && product && isTracked(product) && next > Number(product.stock)){ toast(`Only ${product.stock} ${item.name} in stock`, { type: 'error' }); return; }
  item.qty = next;
  renderCart();
}

function renderCart(){
  const list = $('cart-list');
  list.replaceChildren(...state.cart.map(item => el('li', { className: 'cart-item' },
    el('div', {}, el('div', { className: 'cart-item-name', text: item.name }), el('div', { className: 'cart-item-unit', text: `${money(item.price)} each` })),
    el('div', { className: 'cart-item-total', text: money(item.price * item.qty) }),
    el('div', { className: 'cart-item-controls' },
      el('div', { className: 'qty-stepper' },
        el('button', { type: 'button', 'aria-label': `Remove one ${item.name}`, onClick: () => changeQty(item, -1) }, icon('minus', 14)),
        el('span', { text: String(item.qty) }),
        el('button', { type: 'button', 'aria-label': `Add one ${item.name}`, onClick: () => changeQty(item, 1) }, icon('plus', 14)))),
    el('div', { className: 'cart-item-controls' },
      UI.button('', { variant: 'ghost', size: 'sm', iconName: 'x', title: `Remove ${item.name}`, onClick: () => { state.cart = state.cart.filter(entry => entry !== item); renderCart(); } }))
  )));
  const totals = cartTotals();
  const count = state.cart.reduce((sum, item) => sum + item.qty, 0);
  $('cart-empty').hidden = state.cart.length > 0;
  $('cart-count').textContent = count ? `${count} item${count === 1 ? '' : 's'}` : 'No items';
  $('cart-subtotal').textContent = money(totals.subtotal);
  $('cart-discount-amount').textContent = totals.discountAmount ? `−${money(totals.discountAmount)}` : money(0);
  $('cart-tax-rate').textContent = totals.taxRate ? `(${totals.taxRate}%)` : '';
  $('cart-tax').textContent = money(totals.taxAmount);
  $('cart-total').textContent = money(totals.total);
  $('complete-sale').disabled = state.cart.length === 0;
  $('clear-cart').disabled = state.cart.length === 0;
  $('print-receipt-btn').disabled = !state.lastSale;
  renderCatalog();
}
$('cart-discount').addEventListener('input', () => renderCart());
$('cart-discount').addEventListener('change', event => { event.target.value = String(UI.clampNumber(event.target.value, 0, 100, 0)); renderCart(); });
$('clear-cart').addEventListener('click', async () => {
  if(!state.cart.length) return;
  if(!await UI.confirm('Remove every item from the current sale?', { title: 'Clear sale', confirmLabel: 'Clear', danger: true })) return;
  state.cart = []; state.customer = null; $('cart-discount').value = '0';
  renderCustomerChip(); renderCart();
});

const productSearch = $('product-search');
productSearch.addEventListener('input', () => renderCatalog());
productSearch.addEventListener('keydown', event => {
  if(event.key === 'Escape'){ productSearch.value = ''; renderCatalog(); return; }
  if(event.key !== 'Enter') return;
  event.preventDefault();
  const query = productSearch.value.trim();
  if(!query) return;
  // Barcode scanners type the code followed by Enter: an exact SKU match wins.
  const exact = state.products.find(product => String(product.code || '').toLowerCase() === query.toLowerCase());
  const results = catalogResults();
  const target = exact || (results.length === 1 ? results[0] : null);
  if(target){ if(addToCart(target)){ productSearch.value = ''; renderCatalog(); } }
  else if(!results.length) toast(`No product matches “${query}”`, { type: 'error' });
});

function renderCustomerChip(){
  $('selected-customer').textContent = state.customer ? state.customer.name : 'Walk-in customer';
  $('select-customer').classList.toggle('has-customer', Boolean(state.customer));
}
async function pickCustomer(){
  const search = el('input', { type: 'search', placeholder: 'Search by name or phone', 'aria-label': 'Search customers' });
  const list = el('ul', { className: 'picker-list' });
  const addName = el('input', { placeholder: 'Name', 'aria-label': 'New customer name' });
  const addPhone = el('input', { type: 'tel', placeholder: 'Phone (optional)', 'aria-label': 'New customer phone' });
  let controller;
  const choose = customer => controller.close({ customer });
  const render = () => {
    const query = search.value.trim().toLowerCase();
    const matches = state.customers.filter(c => !query || [c.name, c.phone].some(value => String(value || '').toLowerCase().includes(query))).slice(0, 100);
    list.replaceChildren(
      el('li', {}, el('button', { type: 'button', onClick: () => choose(null) }, el('strong', { text: 'Walk-in customer' }), el('span', { className: 'muted', text: 'No customer' }))),
      ...matches.map(c => el('li', {}, el('button', { type: 'button', onClick: () => choose(c) }, el('span', { text: c.name }), el('span', { className: 'muted', text: c.phone || '' })))));
  };
  search.addEventListener('input', () => { render(); addName.value = search.value; });
  const addButton = UI.button('Add & select', { variant: 'secondary', iconName: 'plus', onClick: async () => {
    try{ choose(await createCustomer(addName.value, addPhone.value)); }
    catch(error){ toast(UI.errorText(error), { type: 'error' }); }
  }});
  render();
  search.addEventListener('keydown', event => {
    if(event.key !== 'Enter') return;
    const buttons = list.querySelectorAll('button');
    if(buttons.length === 2) buttons[1].click(); // exactly one customer matches
  });
  for(const input of [addName, addPhone]) input.addEventListener('keydown', event => { if(event.key === 'Enter') addButton.click(); });
  const content = el('div', { className: 'stack-form' }, search, list,
    el('div', { className: 'field' }, el('span', { className: 'field-label', text: 'New customer' }), el('div', { className: 'inline-form' }, addName, addPhone, addButton)));
  const result = await UI.openDialog({ title: 'Choose customer', content, confirmLabel: null, cancelLabel: 'Close', onMount: c => { controller = c; setTimeout(() => search.focus(), 0); } });
  if(result && 'customer' in result){
    state.customer = result.customer ? { id: result.customer.id, name: result.customer.name, phone: result.customer.phone || '' } : null;
    renderCustomerChip();
  }
}
$('select-customer').addEventListener('click', pickCustomer);

let saleInProgress = false;
async function completeSale(){
  if(saleInProgress || !state.cart.length) return;
  saleInProgress = true;
  const button = $('complete-sale');
  button.disabled = true;
  let sale;
  let inventoryUpdates = [];
  try{
    // Re-read stock so two tills cannot oversell the same item.
    inventoryUpdates = (await Promise.all(state.cart.map(async item => {
      const current = await DB.getById('products', item.id, { storeId: item.storeId });
      if(!current) throw new Error(`${item.name} is no longer available${IS_CLOUD ? ' at this location' : ''}`);
      if(!isTracked(current)) return null;
      const stock = Number(current.stock);
      if(stock < item.qty) throw new Error(`Not enough stock for ${item.name}: only ${stock} left`);
      return { ...current, stock: stock - item.qty, updatedAt: new Date().toISOString(), storeId: item.storeId };
    }))).filter(Boolean);
    const totals = cartTotals();
    const user = Auth.currentUser();
    sale = {
      items: state.cart.map(item => ({ id: item.id, name: item.name, code: item.code, price: item.price, qty: item.qty, storeId: item.storeId })),
      customer: state.customer,
      ...totals,
      cashier: user?.username || null,
      at: new Date().toISOString()
    };
    if(IS_CLOUD) sale.id = crypto.randomUUID();
    sale = await DB.addSale(sale, { invoicePrefix: invoicePrefixSetting() });
  }catch(error){
    saleInProgress = false;
    button.disabled = false;
    await UI.alert(UI.errorText(error), { title: 'Sale not saved' });
    await refreshProducts().catch(() => {});
    return;
  }
  let inventoryWarning = '';
  try{ await Promise.all(inventoryUpdates.map(({ storeId, ...update }) => DB.put('products', update, { storeId }))); }
  catch(error){ inventoryWarning = `The sale was saved, but stock could not be updated: ${UI.errorText(error)}`; }
  state.lastSale = sale;
  state.cart = [];
  state.customer = null;
  $('cart-discount').value = '0';
  renderCustomerChip();
  await refreshProducts().catch(error => console.error(error));
  renderCart();
  saleInProgress = false;
  await showSaleComplete(sale, inventoryWarning);
  productSearch.focus();
}
$('complete-sale').addEventListener('click', completeSale);

async function showSaleComplete(sale, warning){
  const tendered = el('input', { type: 'number', min: '0', step: '0.01', inputmode: 'decimal', placeholder: 'Optional' });
  const change = el('div', { className: 'change-line' }, el('span', { text: 'Change due' }), el('span', { text: money(0) }));
  change.hidden = true;
  tendered.addEventListener('input', () => {
    const value = Number.parseFloat(tendered.value);
    change.hidden = !Number.isFinite(value);
    change.lastChild.textContent = money(Math.max(0, UI.roundMoney(value - sale.total)));
  });
  const content = el('div', { className: 'sale-done' },
    el('div', { className: 'sale-done-invoice', text: `Invoice ${invoiceLabel(sale)}` }),
    el('div', { className: 'sale-done-total', text: money(sale.total) }),
    warning ? el('p', { className: 'banner banner-error', text: warning }) : null,
    el('label', { className: 'field' }, el('span', { className: 'field-label', text: 'Cash received' }), tendered),
    change);
  const print = await UI.openDialog({ title: 'Sale complete', content, confirmLabel: 'Print receipt', cancelLabel: 'New sale' });
  if(print) await printSale(sale);
}

async function loadLatestSale(){
  const sales = await DB.getAll('sales');
  state.lastSale = sales.reduce((latest, sale) => !latest || Date.parse(sale.at) > Date.parse(latest.at) ? sale : latest, null);
  $('print-receipt-btn').disabled = !state.lastSale;
}
$('print-receipt-btn').addEventListener('click', () => { if(state.lastSale) printSale(state.lastSale); });

function receiptHtml(sale){
  const esc = UI.escapeHtml;
  const biz = { name: setting('biz.name',''), email: setting('biz.email',''), phone: setting('biz.phone',''), address: setting('biz.address',''), logo: setting('biz.logo','') };
  const location = IS_CLOUD && Cloud.activeStore ? Cloud.activeStore.name : '';
  const items = sale.items || [];
  const totals = sale.total !== undefined ? sale : UI.computeTotals(items, sale.discountPercent, sale.taxRate);
  const logo = /^data:image\/(png|jpeg|gif|webp);base64,/.test(biz.logo) ? `<img src="${esc(biz.logo)}" alt="">` : '';
  const rows = items.map(item => `<tr><td>${esc(item.name)}<div class="sub">${esc(item.qty)} × ${esc(money(item.price))}</div></td><td class="num">${esc(money(item.price * item.qty))}</td></tr>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Receipt</title><style>
  @page{margin:8mm}body{margin:0;padding:12px;font:13px/1.45 system-ui,Segoe UI,Arial,sans-serif;color:#111;max-width:340px}
  header{text-align:center;margin-bottom:10px}header img{max-width:90px;max-height:90px;margin-bottom:6px}h1{font-size:17px;margin:0}
  .meta{color:#444;font-size:11.5px}table{width:100%;border-collapse:collapse;margin-top:8px}td{padding:5px 0;border-bottom:1px dashed #bbb;vertical-align:top}
  .num{text-align:right;white-space:nowrap}.sub{color:#555;font-size:11.5px}.totals td{border:0;padding:2px 0}.grand td{font-size:16px;font-weight:700;padding-top:6px;border-top:1px solid #111}
  .invoice{font-weight:700;font-size:13.5px;margin-bottom:2px}footer{margin-top:14px;text-align:center;color:#555;font-size:11.5px}</style></head><body>
  <header>${logo}<h1>${esc(biz.name || 'OpenPOS')}</h1>${location ? `<div class="meta">${esc(location)}</div>` : ''}
  ${biz.address ? `<div class="meta">${esc(biz.address)}</div>` : ''}<div class="meta">${esc([biz.phone, biz.email].filter(Boolean).join(' · '))}</div></header>
  ${sale.id !== undefined ? `<div class="invoice">Invoice ${esc(invoiceLabel(sale))}</div>` : ''}<div class="meta">${esc(formatDateTime(sale.at || new Date()))}</div>
  ${sale.customer?.name ? `<div class="meta">Customer: ${esc(sale.customer.name)}</div>` : ''}${sale.cashier ? `<div class="meta">Served by: ${esc(sale.cashier)}</div>` : ''}
  <table>${rows}</table><table class="totals">
  <tr><td>Subtotal</td><td class="num">${esc(money(totals.subtotal ?? 0))}</td></tr>
  ${Number(totals.discountAmount) ? `<tr><td>Discount (${esc(totals.discountPercent)}%)</td><td class="num">−${esc(money(totals.discountAmount))}</td></tr>` : ''}
  ${Number(totals.taxAmount) ? `<tr><td>Tax (${esc(totals.taxRate)}%)</td><td class="num">${esc(money(totals.taxAmount))}</td></tr>` : ''}
  <tr class="grand"><td>Total</td><td class="num">${esc(money(totals.total ?? 0))}</td></tr></table>
  <footer>Thank you for your purchase!</footer></body></html>`;
}
async function printSale(sale){
  const ok = await UI.printHtml(receiptHtml(sale));
  if(!ok) toast('Printing is not available', { type: 'error' });
}

// ---------------------------------------------------------------------------
// Barcode scanning (camera). USB scanners work through the search box.
async function scanBarcode(){
  const supported = 'BarcodeDetector' in window;
  const options = el('div', { className: 'stack-form' },
    el('p', { text: 'USB and Bluetooth barcode scanners work without any setup: click the search box and scan.' }),
    supported ? null : el('p', { className: 'muted', text: 'Camera scanning is not supported on this system.' }));
  if(!supported){ await UI.openDialog({ title: 'Scan a barcode', content: options, hideCancel: true, confirmLabel: 'OK' }); productSearch.focus(); return; }
  let controller;
  const choice = await UI.openDialog({ title: 'Scan a barcode', content: el('div', { className: 'stack-form' }, options,
    el('div', { className: 'button-row' },
      UI.button('Use camera', { variant: 'primary', iconName: 'scan', onClick: () => controller.close('camera') }),
      UI.button('Scan an image', { variant: 'secondary', iconName: 'upload', onClick: () => controller.close('image') }))),
    confirmLabel: null, cancelLabel: 'Cancel', onMount: c => { controller = c; } });
  if(choice === 'camera') await liveScan();
  else if(choice === 'image') await imageScan();
}
function handleScannedCode(code){
  const product = state.products.find(p => String(p.code || '') === code);
  if(product){ if(addToCart(product)) toast(`Added ${product.name}`); }
  else toast(`No product with code ${code}`, { type: 'error' });
}
async function liveScan(){
  let stream = null; let timer = null; let controller;
  const video = el('video', { className: 'scan-video', autoplay: true, playsinline: true, muted: true });
  const stop = () => { if(timer) clearInterval(timer); if(stream) stream.getTracks().forEach(track => track.stop()); };
  const dialog = UI.openDialog({ title: 'Point the camera at a barcode', content: video, confirmLabel: null, cancelLabel: 'Stop', onMount: c => { controller = c; } });
  try{
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    video.srcObject = stream;
    await video.play();
    const detector = new BarcodeDetector();
    timer = setInterval(async () => {
      try{
        if(!video.videoWidth) return;
        const results = await detector.detect(video);
        if(results.length){ stop(); controller.close(results[0].rawValue); }
      }catch{ /* keep scanning */ }
    }, 350);
  }catch(error){
    stop();
    controller?.close(null);
    toast('Camera access was denied or is unavailable', { type: 'error' });
  }
  const code = await dialog;
  stop();
  if(typeof code === 'string') handleScannedCode(code);
}
async function imageScan(){
  const file = await UI.readFile('image/*');
  if(!file) return;
  try{
    const results = await new BarcodeDetector().detect(await createImageBitmap(file));
    if(results.length) handleScannedCode(results[0].rawValue);
    else toast('No barcode found in that image', { type: 'error' });
  }catch(error){ toast(`Barcode detection failed: ${UI.errorText(error)}`, { type: 'error' }); }
}
$('scan-barcode-btn').addEventListener('click', scanBarcode);

// ---------------------------------------------------------------------------
// Users / team
async function renderUsers(){
  if(!isAdmin()) return;
  const tbody = $('users-list');
  const current = Auth.currentUser();
  if(IS_CLOUD){
    const members = await Auth.listUsers();
    const isOwner = Cloud.membership?.role === 'owner';
    tbody.replaceChildren(...members.map(member => {
      const editable = member.role !== 'owner' && member.user_id !== current?.id && (isOwner || member.role !== 'admin');
      let roleCell;
      if(editable){
        const select = el('select', { 'aria-label': `Role for ${member.email}` },
          (isOwner ? ['admin','manager','cashier'] : ['manager','cashier']).map(value => el('option', { value, text: value[0].toUpperCase() + value.slice(1), selected: value === member.role })));
        select.addEventListener('change', async () => {
          try{ await Auth.updateUser(member.user_id, { role: select.value }); toast('Role updated'); }
          catch(error){ toast(`Role update failed: ${UI.errorText(error)}`, { type: 'error' }); select.value = member.role; }
        });
        roleCell = select;
      }else roleCell = el('span', { className: `badge${member.role === 'owner' ? ' badge-accent' : ''}`, text: member.role });
      return el('tr', {},
        el('td', { className: 'cell-strong' }, member.email, member.user_id === current?.id ? el('span', { className: 'cell-sub', text: 'You' }) : null),
        el('td', {}, roleCell),
        el('td', { className: 'muted', text: formatDate(member.created_at) }),
        el('td', { className: 'row-actions' }, editable ? UI.button('Remove', { variant: 'danger-ghost', size: 'sm', onClick: async () => {
          if(!await UI.confirm(`${member.email} will lose access to this business.`, { title: 'Remove team member?', confirmLabel: 'Remove', danger: true })) return;
          try{ await Auth.deleteUser(member.user_id); await renderUsers(); toast('Team member removed'); }
          catch(error){ toast(UI.errorText(error), { type: 'error' }); }
        }}) : null));
    }));
    return;
  }
  const users = sortByName((await Auth.listUsers()).map(u => ({ ...u, name: u.username })));
  tbody.replaceChildren(...users.map(user => {
    const select = el('select', { 'aria-label': `Role for ${user.username}` }, Auth.ROLES.map(value => el('option', { value, text: value[0].toUpperCase() + value.slice(1), selected: value === user.role })));
    select.addEventListener('change', async () => {
      try{ await Auth.updateUser(user.id, { role: select.value }); toast('Role updated'); if(user.id === current?.id){ updateUserChip(); applyRoleVisibility(); if(!canOpen('users')) showPage('pos'); } }
      catch(error){ toast(UI.errorText(error), { type: 'error' }); select.value = user.role; }
    });
    return el('tr', {},
      el('td', { className: 'cell-strong' }, user.username, user.id === current?.id ? el('span', { className: 'cell-sub', text: 'You' }) : null),
      el('td', {}, select),
      el('td', { className: 'muted', text: formatDate(user.createdAt) }),
      el('td', { className: 'row-actions' },
        UI.button('Set password', { variant: 'ghost', size: 'sm', iconName: 'key', onClick: async () => {
          const password = await UI.prompt('New password', { title: `Set password for ${user.username}`, type: 'password', required: true, minLength: Auth.MIN_LOCAL_PASSWORD, confirmLabel: 'Set password' });
          if(!password) return;
          try{ await Auth.updateUser(user.id, { password }); toast('Password updated'); }
          catch(error){ toast(UI.errorText(error), { type: 'error' }); }
        }}),
        user.id === current?.id ? null : UI.button('', { variant: 'danger-ghost', size: 'sm', iconName: 'trash', title: `Delete ${user.username}`, onClick: async () => {
          if(!await UI.confirm(`${user.username} will no longer be able to sign in. This cannot be undone.`, { title: 'Delete user?', confirmLabel: 'Delete', danger: true })) return;
          try{ await Auth.deleteUser(user.id); await renderUsers(); toast('User deleted'); }
          catch(error){ toast(UI.errorText(error), { type: 'error' }); }
        }}))
    );
  }));
}

$('user-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = new FormData(event.target);
  try{
    if(IS_CLOUD){
      const link = await Cloud.createInvite(String(form.get('email')), form.get('role'));
      const result = $('invite-result');
      const copy = UI.button('Copy link', { variant: 'primary', size: 'sm', iconName: 'copy', onClick: async () => {
        try{ await navigator.clipboard.writeText(link); copy.lastChild.textContent = 'Copied'; }
        catch{ copy.lastChild.textContent = 'Select the link to copy'; }
      }});
      result.replaceChildren(el('strong', { text: `Invitation for ${form.get('email')}` }), el('span', { text: 'Share this link yourself. It works once and expires in 7 days.' }), el('code', { text: link }), el('div', {}, copy));
      result.hidden = false;
    }else{
      await Auth.createUser(form.get('username'), form.get('password'), form.get('role'), []);
      toast(`User ${String(form.get('username')).trim()} created`);
    }
    event.target.reset();
    await renderUsers();
  }catch(error){ toast(UI.errorText(error), { type: 'error' }); }
});

// ---------------------------------------------------------------------------
// Reports
function setRange(range){
  const today = new Date();
  const from = new Date(today);
  if(range === 'all'){ $('report-from').value = ''; $('report-to').value = ''; }
  else{
    if(range !== 'today') from.setDate(today.getDate() - (Number(range) - 1));
    $('report-from').value = UI.localDateInputValue(from);
    $('report-to').value = UI.localDateInputValue(today);
  }
  document.querySelectorAll('[data-range]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.range === range)));
}
document.querySelectorAll('[data-range]').forEach(button => button.addEventListener('click', () => { setRange(button.dataset.range); generateReport(); }));
for(const id of ['report-from','report-to']) $(id).addEventListener('change', () => document.querySelectorAll('[data-range]').forEach(button => button.setAttribute('aria-pressed','false')));
setRange('30');

async function generateReport(){
  const from = UI.parseLocalDate($('report-from').value);
  const to = UI.parseLocalDate($('report-to').value, true);
  const sales = await DB.getAll('sales');
  const rows = sales.filter(sale => {
    const at = new Date(sale.at);
    if(Number.isNaN(at.getTime())) return false;
    return (!from || at >= from) && (!to || at <= to);
  }).sort((a,b) => Date.parse(b.at) - Date.parse(a.at));
  state.reportRows = rows;
  const revenue = UI.roundMoney(rows.reduce((sum, sale) => sum + (Number(sale.total) || 0), 0));
  const items = rows.reduce((sum, sale) => sum + (sale.items || []).reduce((n, item) => n + (Number(item.qty) || 0), 0), 0);
  $('kpi-revenue').textContent = money(revenue);
  $('kpi-count').textContent = String(rows.length);
  $('kpi-average').textContent = rows.length ? money(revenue / rows.length) : '—';
  $('kpi-items').textContent = String(items);
  $('report-rows').replaceChildren(...rows.slice(0, 1000).map(sale => el('tr', {},
    el('td', { className: 'cell-strong nowrap', text: invoiceLabel(sale) }),
    el('td', { className: 'nowrap', text: formatDateTime(sale.at) }),
    el('td', { text: (sale.items || []).map(item => `${item.name} ×${item.qty}`).join(', ') }),
    el('td', { className: 'muted', text: sale.customer?.name || '—' }),
    el('td', { className: 'num cell-strong', text: money(sale.total) }),
    el('td', { className: 'row-actions' }, UI.button('', { variant: 'ghost', size: 'sm', iconName: 'printer', title: 'Print receipt', onClick: () => printSale(sale) })))));
  $('report-empty').hidden = rows.length > 0;
  return { rows, total: revenue };
}
$('generate-report').addEventListener('click', () => generateReport());
$('export-report-csv').addEventListener('click', async () => {
  const { rows } = await generateReport();
  const csv = [['invoice','date','sale_id','customer','items','subtotal','discount','tax','total'],
    ...rows.map(sale => [invoiceLabel(sale), new Date(sale.at).toISOString(), sale.id ?? '', sale.customer?.name || '', (sale.items || []).map(item => `${item.name} x${item.qty}`).join('; '), sale.subtotal ?? '', sale.discountAmount ?? 0, sale.taxAmount ?? 0, sale.total])];
  UI.download('sales-report.csv', '﻿' + UI.toCsv(csv), 'text/csv;charset=utf-8');
});
$('export-report-pdf').addEventListener('click', async () => {
  const { rows, total } = await generateReport();
  const esc = UI.escapeHtml;
  const range = [$('report-from').value, $('report-to').value].filter(Boolean).join(' – ') || 'All time';
  const body = rows.map(sale => `<tr><td>${esc(invoiceLabel(sale))}</td><td>${esc(formatDateTime(sale.at))}</td><td>${esc((sale.items || []).map(item => `${item.name} ×${item.qty}`).join(', '))}</td><td>${esc(sale.customer?.name || '')}</td><td class="num">${esc(money(sale.total))}</td></tr>`).join('');
  await UI.printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>Sales report</title><style>body{font:12px/1.45 system-ui,Segoe UI,Arial,sans-serif;color:#111;padding:16px}h1{font-size:18px;margin:0 0 4px}p{margin:0 0 12px;color:#555}table{width:100%;border-collapse:collapse}th,td{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left;vertical-align:top}th{background:#f3f4f6}.num{text-align:right;white-space:nowrap}tfoot td{font-weight:700;border-top:2px solid #111}</style></head><body>
  <h1>${esc(setting('biz.name') || 'OpenPOS')} — Sales report</h1><p>${esc(range)}${IS_CLOUD && Cloud.activeStore ? ` · ${esc(Cloud.activeStore.name)}` : ''} · ${rows.length} sales</p>
  <table><thead><tr><th>Invoice</th><th>Date</th><th>Items</th><th>Customer</th><th class="num">Total</th></tr></thead><tbody>${body}</tbody><tfoot><tr><td colspan="4">Grand total</td><td class="num">${esc(money(total))}</td></tr></tfoot></table></body></html>`);
});

// ---------------------------------------------------------------------------
// Settings
async function saveSelect(select, key){
  const previous = select.dataset.savedValue || select.value;
  try{ await saveSetting(key, select.value); select.dataset.savedValue = select.value; return true; }
  catch(error){ select.value = previous; toast(`Could not save setting: ${UI.errorText(error)}`, { type: 'error' }); return false; }
}
function refreshMoneyViews(){ buildMoneyFormatter(); renderCatalog(); renderProductTable(); renderCart(); if(state.page === 'reports') generateReport(); }
$('theme-select').addEventListener('change', async event => { if(await saveSelect(event.target, 'theme')) applyTheme(event.target.value); });
$('lang-select').addEventListener('change', async event => { if(await saveSelect(event.target, 'language')){ applyLanguage(event.target.value); refreshMoneyViews(); } });
$('currency-select').addEventListener('change', async event => {
  if(event.target.value === 'CUSTOM'){ $('custom-currency-form').hidden = false; $('custom-currency-code').focus(); return; }
  if(await saveSelect(event.target, 'currency')){ $('custom-currency-form').hidden = true; refreshMoneyViews(); }
});
$('custom-currency-form').addEventListener('submit', async event => {
  event.preventDefault();
  const code = $('custom-currency-code').value.trim();
  const symbol = $('custom-currency-symbol').value.trim();
  if(!code || !symbol || /[\u0000-\u001f\u007f]/.test(code + symbol)){ toast('Enter a currency name and symbol', { type: 'error' }); return; }
  try{
    await saveSetting('currency.customCode', code);
    await saveSetting('currency.customSymbol', symbol);
    await saveSetting('currency', 'CUSTOM');
    applySettingsToUI();
    refreshMoneyViews();
    toast('Currency saved');
  }catch(error){ toast(`Could not save currency: ${UI.errorText(error)}`, { type: 'error' }); }
});
$('tax-rate').addEventListener('change', async event => {
  const value = UI.clampNumber(event.target.value, 0, 100, 0);
  event.target.value = String(value);
  try{ await saveSetting('tax.rate', String(value)); renderCart(); toast('Tax rate saved'); }
  catch(error){ toast(`Could not save tax rate: ${UI.errorText(error)}`, { type: 'error' }); }
});
$('business-form').addEventListener('submit', async event => {
  event.preventDefault();
  try{
    await saveSetting('biz.name', $('biz-name').value.trim());
    await saveSetting('biz.email', $('biz-email').value.trim());
    await saveSetting('biz.phone', $('biz-phone').value.trim());
    await saveSetting('biz.address', $('biz-address').value.trim());
    const prefix = cleanInvoicePrefix($('invoice-prefix').value.trim());
    await saveSetting('invoice.prefix', prefix);
    $('invoice-prefix').value = invoicePrefixSetting();
    applySettingsToUI();
    toast('Business details saved');
  }catch(error){ toast(`Could not save: ${UI.errorText(error)}`, { type: 'error' }); }
});
function renderLogoPreview(){
  const logo = setting('biz.logo','');
  const preview = $('biz-logo-preview');
  if(/^data:image\//.test(logo)) preview.replaceChildren(el('img', { src: logo, alt: 'Business logo' }));
  else preview.replaceChildren(el('span', { text: 'No logo' }));
  $('biz-logo-remove').hidden = !logo;
}
$('biz-logo-choose').addEventListener('click', async () => {
  const file = await UI.readFile('image/*');
  if(!file) return;
  try{ await saveSetting('biz.logo', await UI.imageFileToDataUrl(file)); renderLogoPreview(); toast('Logo saved'); }
  catch(error){ toast(`Could not save logo: ${UI.errorText(error)}`, { type: 'error' }); }
});
$('biz-logo-remove').addEventListener('click', async () => {
  try{ await saveSetting('biz.logo', ''); renderLogoPreview(); }
  catch(error){ toast(UI.errorText(error), { type: 'error' }); }
});

$('export-backup').addEventListener('click', async () => {
  const values = await UI.openDialog({
    title: 'Export backup',
    message: IS_DESKTOP ? 'The backup includes products, customers, sales, settings and user accounts. Protect it with a password if it will leave this computer.' : `The backup includes ${Cloud?.activeStore?.name ? `${Cloud.activeStore.name}'s` : 'this store’s'} products, customers, sales and settings.`,
    fields: [
      { name: 'password', label: 'Password (optional)', type: 'password', autocomplete: 'new-password', hint: 'Leave blank for an unencrypted backup. A lost password cannot be recovered.' },
      { name: 'confirm', label: 'Confirm password', type: 'password', autocomplete: 'new-password' }
    ],
    confirmLabel: 'Download backup'
  });
  if(!values) return;
  try{
    if(values.password !== values.confirm) throw new Error('The passwords do not match');
    await DB.exportBackup({ encrypt: Boolean(values.password), password: values.password });
    toast('Backup downloaded');
  }catch(error){ toast(`Backup failed: ${UI.errorText(error)}`, { type: 'error' }); }
});
$('import-backup').addEventListener('click', async () => {
  const where = IS_CLOUD ? `all products, customers, sales and settings in ${Cloud.activeStore?.name || 'this store'}` : 'all data on this computer, including user accounts';
  if(!await UI.confirm(`Restoring a backup replaces ${where}. Export a backup first if you might need the current data.`, { title: 'Restore backup?', confirmLabel: 'Choose file', danger: true })) return;
  const file = await UI.readFile('application/json,.json');
  if(!file) return;
  try{
    await DB.importBackupFile(file, { getPassword: () => UI.prompt('Backup password', { title: 'Encrypted backup', type: 'password', required: true }) });
    await loadSettings();
    await Promise.all([refreshProducts(), refreshCustomers(), loadLatestSale()]);
    state.cart = []; state.customer = null; renderCustomerChip(); renderCart();
    if(IS_DESKTOP){
      const session = await Auth.restoreSession();
      if(!session){ await UI.alert('The restored data does not include your account. Sign in with an account from the backup.', { title: 'Backup restored' }); resetSessionState(); showPublic('auth-gate'); return; }
      updateUserChip(); applyRoleVisibility();
    }
    toast('Backup restored');
  }catch(error){ await UI.alert(UI.errorText(error), { title: 'Restore failed' }); }
});

// ---------------------------------------------------------------------------
// Keyboard shortcuts
document.addEventListener('keydown', event => {
  if($('app-view').hidden || document.querySelector('dialog[open]')) return;
  if(event.key === 'F2'){ event.preventDefault(); showPage('pos'); productSearch.focus(); productSearch.select(); }
  else if(event.key === 'F4'){ event.preventDefault(); showPage('pos'); pickCustomer(); }
  else if(event.key === 'F9'){ event.preventDefault(); if(state.page === 'pos') completeSale(); }
});

// ---------------------------------------------------------------------------
// Web install prompt & service worker
let deferredInstall = null;
function installApp(){
  if(!deferredInstall) return;
  deferredInstall.prompt();
  deferredInstall.userChoice.finally(() => { deferredInstall = null; userMenu.querySelector('[data-action="install"]').hidden = true; });
}
if(!IS_DESKTOP){
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferredInstall = event;
    const item = userMenu.querySelector('[data-action="install"]');
    if(item) item.hidden = false;
  });
  if('serviceWorker' in navigator && location.protocol === 'https:'){
    navigator.serviceWorker.register('service-worker.js', { updateViaCache: 'none' }).catch(error => console.error('Service worker registration failed:', error));
  }
}

// ---------------------------------------------------------------------------
// Startup
UI.hydrateIcons();
renderCustomerChip();
try{
  if(IS_DESKTOP){
    await DB.openDB();
    await loadSettings();
    const user = await Auth.restoreSession();
    if(user) await enterApp();
    else showPublic(await Auth.hasLocalUsers() ? 'auth-gate' : 'first-run');
  }else{
    await Cloud.initialize();
    if(Cloud.getError()){
      showPublic('auth-gate');
      $('auth-error').textContent = `Could not reach OpenPOS: ${UI.errorText(Cloud.getError())}`;
    }else if(Cloud.currentUser()){
      try{ await enterApp(); }
      catch(error){
        console.error('Could not open cloud workspace:', error);
        showPublic('auth-gate');
        $('auth-error').textContent = UI.errorText(error);
      }
    }else{
      if(new URLSearchParams(location.search).get('invite')){
        setSignUpMode(false);
        $('auth-subtitle').textContent = 'Sign in or create an account with the invited email address to join the team.';
      }
      showPublic('auth-gate');
    }
  }
}finally{
  document.body.classList.remove('app-loading');
}
})();
