#!/usr/bin/env node
// Builds the two OpenPOS editions from src/ into separate folders:
//   build/web      static site served by Vercel (cloud accounts, /api)
//   build/desktop  offline Electron app (local accounts, IndexedDB)
// Usage: node scripts/build.mjs [web|desktop|all]
// No dependencies: files are copied, HTML partials are inlined, and
// <!-- @if web --> … <!-- @endif --> blocks are kept only for their edition.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const SHARED = ['base.css', 'theme-boot.js', 'i18n.js', 'ui.js', 'db.js', 'auth.js', 'app.js', 'products-sample.csv', 'customers-sample.csv'];
const TARGETS = {
  web: {
    files: ['index.html', 'web.css', 'cloud.js', 'service-worker.js', 'manifest.json', 'owner.html', 'owner.css', 'owner.js'],
    assets: ['icon.png']
  },
  desktop: {
    files: ['index.html', 'desktop.css', 'cloud-stub.js', 'main.cjs'],
    assets: ['icon.png']
  }
};
const TEXT = /\.(html|css|js|cjs|json|csv)$/;

function render(text, edition, seen = new Set()) {
  let output = text.replace(/<!--\s*@include\s+([\w./-]+)\s*-->/g, (_match, file) => {
    const path = join(src, file);
    if (seen.has(path)) throw new Error(`Circular include: ${file}`);
    return render(readFileSync(path, 'utf8'), edition, new Set([...seen, path]));
  });
  output = output.replace(/<!--\s*@if\s+(web|desktop)\s*-->([\s\S]*?)<!--\s*@endif\s*-->/g,
    (_match, target, body) => (target === edition ? body : ''));
  if (/@if\s|@endif|@include\s/.test(output)) throw new Error('Unbalanced @if/@endif or unresolved @include');
  return output.replaceAll('{{VERSION}}', version);
}

function build(edition) {
  const out = join(root, 'build', edition);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const files = [
    ...SHARED.map(name => [join(src, 'shared', name), name]),
    ...TARGETS[edition].files.map(name => [join(src, edition, name), name])
  ];
  for (const [from, name] of files) {
    if (!existsSync(from)) throw new Error(`Missing source file: ${from}`);
    const to = join(out, name);
    if (name.endsWith('.html')) writeFileSync(to, render(readFileSync(from, 'utf8'), edition));
    else if (TEXT.test(name)) writeFileSync(to, readFileSync(from, 'utf8').replaceAll('{{VERSION}}', version));
    else cpSync(from, to);
  }
  for (const asset of TARGETS[edition].assets) cpSync(join(root, 'assets', asset), join(out, asset));
  console.log(`Built ${edition} edition ${version} -> ${out}`);
}

const requested = process.argv[2] || 'all';
const editions = requested === 'all' ? Object.keys(TARGETS) : [requested];
for (const edition of editions) {
  if (!TARGETS[edition]) {
    console.error(`Unknown edition "${edition}". Use web, desktop, or all.`);
    process.exit(1);
  }
  build(edition);
}
