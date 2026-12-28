const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, 'build', ...parts), 'utf8');

test('web and desktop builds are separate and contain only their own code', () => {
  execFileSync(process.execPath, [path.join(root, 'scripts', 'build.mjs'), 'all'], { cwd: root, stdio: 'pipe' });
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;

  const web = read('web', 'index.html');
  assert.match(web, /data-edition="web"/);
  assert.match(web, /src="cloud\.js"/);
  assert.doesNotMatch(web, /cloud-stub\.js|first-run|@if|@include|\{\{VERSION\}\}/);
  assert.match(web, /id="page-pos"/, 'shared pages are inlined');
  assert.match(web, /id="stores-panel"/);
  assert.ok(web.includes(version));
  assert.ok(fs.existsSync(path.join(root, 'build', 'web', 'service-worker.js')));
  assert.ok(fs.existsSync(path.join(root, 'build', 'web', 'owner.html')), 'developer dashboard is built for web');
  assert.ok(fs.existsSync(path.join(root, 'build', 'web', 'owner.js')));
  assert.ok(!fs.existsSync(path.join(root, 'build', 'web', 'main.cjs')));
  assert.ok(!fs.existsSync(path.join(root, 'build', 'desktop', 'owner.html')));
  assert.match(read('web', 'service-worker.js'), new RegExp(`openpos-cache-${version.replace(/\./g, '\\.')}`));

  const desktop = read('desktop', 'index.html');
  assert.match(desktop, /data-edition="desktop"/);
  assert.match(desktop, /src="cloud-stub\.js"/);
  assert.match(desktop, /Content-Security-Policy/);
  assert.doesNotMatch(desktop, /src="cloud\.js"|stores-panel|owner\.js|premium-card|account-data-card|recovery code|@if|@include/);
  assert.ok(fs.existsSync(path.join(root, 'build', 'desktop', 'main.cjs')));
  assert.ok(!fs.existsSync(path.join(root, 'build', 'desktop', 'service-worker.js')));
});

test('every element id the app looks up exists in both editions', () => {
  const app = fs.readFileSync(path.join(root, 'src', 'shared', 'app.js'), 'utf8');
  const ids = new Set([...app.matchAll(/\$\('([\w-]+)'\)/g)].map(match => match[1]));
  const optional = {
    web: new Set(['sidebar-business', 'create-form', 'create-error', 'restore-first-run', 'change-password', 'first-run']),
    desktop: new Set(['store-switcher', 'active-store', 'stores-list', 'store-form', 'store-id', 'store-submit', 'store-cancel', 'stores-panel',
      'premium-card', 'premium-status-text', 'premium-status-badge', 'premium-request-btn', 'premium-request-label',
      'store-limit-note', 'account-data-card', 'deletion-request-btn', 'deletion-status-text',
      'product-location-options', 'user-menu-business', 'login-submit', 'auth-switch-text', 'show-create', 'forgot-row',
      'password-reset-form', 'password-reset-error', 'cancel-password-reset', 'workspace-form', 'workspace-error', 'workspace-signout'])
  };
  for (const edition of ['web', 'desktop']) {
    const html = read(edition, 'index.html');
    for (const id of ids) {
      if (optional[edition].has(id)) continue;
      assert.ok(html.includes(`id="${id}"`), `${edition} build is missing #${id}`);
    }
  }
});
