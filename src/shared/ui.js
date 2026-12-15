// Shared UI helpers: in-app dialogs (window.prompt is not available in Electron),
// toasts, icons, CSV, printing, and small formatting utilities.
(function () {
  const ICON_PATHS = {
    pos: 'M3 4h18v12H3zM8 20h8M12 16v4',
    cart: 'M3 3h2l2.4 12.2a2 2 0 0 0 2 1.6h8.8a2 2 0 0 0 2-1.6L22 7H6M10 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM18 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
    products: 'M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8',
    customers: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
    users: 'M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7zM9 12l2 2 4-4',
    reports: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
    settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01',
    about: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01',
    search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35',
    scan: 'M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 8v8M11 8v8M15 8v8M18 8v8',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6',
    edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z',
    printer: 'M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z',
    download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
    upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
    logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
    key: 'M21 2l-2 2M15.5 7.5l3 3L22 7l-3-3M11.4 12.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zM11.4 12.6 19 5',
    user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
    store: 'M3 9l1.5-5h15L21 9M3 9v11h18V9M3 9h18M9 20v-6h6v6',
    x: 'M18 6 6 18M6 6l12 12',
    check: 'M20 6 9 17l-5-5',
    offline: 'M2 12h4l3-9 6 18 3-9h4',
    menu: 'M3 6h18M3 12h18M3 18h18',
    copy: 'M9 9h11v11H9zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
    link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'
  };

  function icon(name, size = 18) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'icon');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', ICON_PATHS[name] || ICON_PATHS.about);
    svg.appendChild(path);
    return svg;
  }

  // Replace <i data-icon="name"></i> placeholders with inline SVG icons.
  function hydrateIcons(root = document) {
    root.querySelectorAll('[data-icon]').forEach(node => {
      if (node.dataset.iconReady) return;
      node.dataset.iconReady = 'true';
      node.replaceChildren(icon(node.dataset.icon, Number(node.dataset.iconSize) || 18));
    });
  }

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'className') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
      else if (value === true) node.setAttribute(key, '');
      else node.setAttribute(key, String(value));
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function button(label, { variant = 'secondary', iconName, type = 'button', onClick, title, size } = {}) {
    const node = el('button', {
      type,
      className: `btn btn-${variant}${size ? ` btn-${size}` : ''}`,
      title,
      'aria-label': !label && title ? title : undefined
    });
    if (iconName) node.append(icon(iconName, 16));
    if (label) node.append(el('span', { text: label }));
    if (onClick) node.addEventListener('click', onClick);
    return node;
  }

  // ---- Dialogs -----------------------------------------------------------
  function openDialog({
    title,
    message,
    content,
    fields = [],
    confirmLabel = 'OK',
    cancelLabel = 'Cancel',
    danger = false,
    hideCancel = false,
    wide = false,
    onMount
  } = {}) {
    return new Promise(resolve => {
      const dialog = el('dialog', { className: `dialog${wide ? ' dialog-wide' : ''}` });
      const form = el('form', { method: 'dialog', className: 'dialog-form', novalidate: false });
      const header = el('header', { className: 'dialog-header' }, el('h2', { text: title || '' }));
      const body = el('div', { className: 'dialog-body' });
      if (message) {
        String(message).split('\n\n').forEach(paragraph => body.append(el('p', { text: paragraph })));
      }
      if (content) body.append(content);
      const inputs = [];
      for (const field of fields) {
        let input;
        if (field.type === 'select') {
          input = el('select', { name: field.name, required: field.required });
          for (const option of field.options || []) {
            const value = typeof option === 'string' ? option : option.value;
            const label = typeof option === 'string' ? option : option.label;
            input.append(el('option', { value, text: label, selected: String(value) === String(field.value) }));
          }
        } else if (field.type === 'checkbox') {
          input = el('input', { type: 'checkbox', name: field.name, checked: Boolean(field.value) });
        } else {
          input = el('input', {
            type: field.type || 'text',
            name: field.name,
            value: field.value ?? '',
            placeholder: field.placeholder,
            required: field.required,
            minlength: field.minLength,
            maxlength: field.maxLength,
            min: field.min,
            max: field.max,
            step: field.step,
            autocomplete: field.autocomplete || 'off'
          });
        }
        inputs.push(input);
        const label = el('label', { className: field.type === 'checkbox' ? 'field field-inline' : 'field' });
        if (field.type === 'checkbox') label.append(input, el('span', { text: field.label }));
        else label.append(el('span', { className: 'field-label', text: field.label }), input);
        if (field.hint) label.append(el('small', { className: 'field-hint', text: field.hint }));
        body.append(label);
      }
      // The confirm button comes first in the DOM so Enter submits it (implicit
      // submission uses the first submit button); CSS shows it on the right.
      const footer = el('footer', { className: 'dialog-footer' });
      if (confirmLabel) {
        footer.append(el('button', { type: 'submit', value: 'ok', className: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, text: confirmLabel }));
      }
      if (!hideCancel) {
        footer.append(el('button', { type: 'submit', value: 'cancel', formnovalidate: true, className: 'btn btn-secondary', text: cancelLabel }));
      }
      // Dialogs without a confirm button must not close when Enter is pressed in an input.
      if (!confirmLabel) {
        form.addEventListener('keydown', event => {
          if (event.key === 'Enter' && event.target.tagName === 'INPUT') event.preventDefault();
        });
      }
      form.append(header, body, footer);
      dialog.append(form);
      document.body.append(dialog);

      let settled = false;
      let customValue;
      const finish = value => {
        if (settled) return;
        settled = true;
        if (dialog.open) dialog.close();
        dialog.remove();
        resolve(value);
      };
      const controller = {
        dialog,
        body,
        close(value) { customValue = value; finish(value); }
      };
      dialog.addEventListener('cancel', event => { event.preventDefault(); finish(null); });
      form.addEventListener('submit', event => {
        const submitter = event.submitter;
        if (submitter && submitter.value === 'cancel') { event.preventDefault(); finish(null); return; }
        event.preventDefault();
        if (!form.reportValidity()) return;
        if (!fields.length) { finish(customValue !== undefined ? customValue : true); return; }
        const values = {};
        fields.forEach((field, index) => {
          const input = inputs[index];
          values[field.name] = field.type === 'checkbox' ? input.checked : input.value;
        });
        finish(values);
      });
      dialog.showModal();
      if (onMount) onMount(controller);
      const focusTarget = inputs[0] || body.querySelector('input,select,button') || form.querySelector('.btn-primary');
      if (focusTarget) setTimeout(() => focusTarget.focus(), 0);
    });
  }

  async function alertDialog(message, { title = 'OpenPOS' } = {}) {
    await openDialog({ title, message, hideCancel: true, confirmLabel: 'OK' });
  }

  async function confirmDialog(message, { title = 'Please confirm', confirmLabel = 'Confirm', danger = false } = {}) {
    return (await openDialog({ title, message, confirmLabel, danger })) === true;
  }

  async function promptDialog(label, { title, type = 'text', value = '', placeholder, required = false, minLength, message, confirmLabel = 'OK' } = {}) {
    const result = await openDialog({
      title: title || label,
      message,
      confirmLabel,
      fields: [{ name: 'value', label, type, value, placeholder, required, minLength }]
    });
    return result ? result.value : null;
  }

  // ---- Toasts ------------------------------------------------------------
  function toast(message, { type = 'success', timeout = 3600 } = {}) {
    let region = document.getElementById('toast-region');
    if (!region) {
      region = el('div', { id: 'toast-region', className: 'toast-region', role: 'status', 'aria-live': 'polite' });
      document.body.append(region);
    }
    const node = el('div', { className: `toast toast-${type}` },
      icon(type === 'error' ? 'x' : type === 'info' ? 'about' : 'check', 16),
      el('span', { text: message }));
    region.append(node);
    while (region.children.length > 3) region.firstElementChild.remove();
    setTimeout(() => {
      node.classList.add('toast-leaving');
      setTimeout(() => node.remove(), 250);
    }, timeout);
  }

  // ---- CSV ---------------------------------------------------------------
  function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    const source = String(text || '').replace(/^﻿/, '');
    for (let index = 0; index < source.length; index++) {
      const char = source[index];
      if (quoted) {
        if (char === '"') {
          if (source[index + 1] === '"') { field += '"'; index++; }
          else quoted = false;
        } else field += char;
        continue;
      }
      if (char === '"') quoted = true;
      else if (char === ',') { row.push(field); field = ''; }
      else if (char === '\n' || char === '\r') {
        if (char === '\r' && source[index + 1] === '\n') index++;
        row.push(field); field = '';
        if (row.some(value => value.trim() !== '')) rows.push(row);
        row = [];
      } else field += char;
    }
    row.push(field);
    if (row.some(value => value.trim() !== '')) rows.push(row);
    return rows;
  }

  function csvToObjects(text) {
    const [header, ...rows] = parseCsv(text);
    if (!header) return [];
    const keys = header.map(name => name.trim().toLowerCase());
    return rows.map(values => Object.fromEntries(keys.map((key, index) => [key, (values[index] ?? '').trim()])));
  }

  function csvCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    // Prevent spreadsheet formula injection from user-entered text.
    if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function toCsv(rows) {
    return rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  }

  function download(filename, content, type = 'application/octet-stream') {
    const blob = content instanceof Blob ? content : new Blob([content], { type });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }

  // Print an HTML document through a hidden frame. Works in browsers (no popup
  // blocker) and in Electron (which has no usable window.open for this).
  function printHtml(html) {
    return new Promise(resolve => {
      const frame = el('iframe', { className: 'print-frame', title: 'Print preview', 'aria-hidden': 'true' });
      frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
      document.body.append(frame);
      const cleanup = () => setTimeout(() => frame.remove(), 1000);
      frame.addEventListener('load', () => {
        try {
          const target = frame.contentWindow;
          target.addEventListener('afterprint', cleanup, { once: true });
          setTimeout(() => {
            target.focus();
            target.print();
            resolve(true);
            setTimeout(cleanup, 60000);
          }, 150);
        } catch (error) {
          console.error('Printing failed', error);
          cleanup();
          resolve(false);
        }
      }, { once: true });
      frame.srcdoc = html;
    });
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }

  // "2026-12-15" from <input type=date> -> local midnight (new Date() would use UTC).
  function parseLocalDate(value, endOfDay = false) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
    if (!match) return null;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (endOfDay) date.setHours(23, 59, 59, 999);
    return date;
  }

  function localDateInputValue(date = new Date()) {
    const pad = number => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function roundMoney(value) {
    const number = Number(value) || 0;
    return Math.round((number + Number.EPSILON) * 100) / 100;
  }

  function clampNumber(value, min, max, fallback = min) {
    const number = Number.parseFloat(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, number));
  }

  // Compute cart totals the same way for the live cart, previews, and saved sales.
  function computeTotals(items, discountPercent, taxRate) {
    const subtotal = roundMoney(items.reduce((sum, item) => sum + Number(item.price) * Number(item.qty), 0));
    const discount = clampNumber(discountPercent, 0, 100, 0);
    const tax = clampNumber(taxRate, 0, 100, 0);
    const discountAmount = roundMoney(subtotal * discount / 100);
    const taxable = Math.max(0, roundMoney(subtotal - discountAmount));
    const taxAmount = roundMoney(taxable * tax / 100);
    return { subtotal, discountPercent: discount, discountAmount, taxRate: tax, taxAmount, total: roundMoney(taxable + taxAmount) };
  }

  // Downscale an image file to a small data URL so receipts stay light and the
  // cloud record size limit is not exceeded.
  function imageFileToDataUrl(file, maxSize = 320) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => reject(new Error('That file is not a supported image'));
        image.onload = () => {
          const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/png'));
        };
        image.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function readFile(accept) {
    return new Promise(resolve => {
      const input = el('input', { type: 'file', accept });
      input.style.display = 'none';
      document.body.append(input);
      input.addEventListener('change', () => { resolve(input.files[0] || null); input.remove(); }, { once: true });
      input.addEventListener('cancel', () => { resolve(null); input.remove(); }, { once: true });
      input.click();
    });
  }

  function errorText(error) {
    if (!error) return 'Unknown error';
    if (typeof error === 'string') return error;
    return error.message || String(error);
  }

  window.OpenPOSUI = {
    icon,
    hydrateIcons,
    el,
    button,
    openDialog,
    alert: alertDialog,
    confirm: confirmDialog,
    prompt: promptDialog,
    toast,
    parseCsv,
    csvToObjects,
    toCsv,
    download,
    printHtml,
    escapeHtml,
    parseLocalDate,
    localDateInputValue,
    roundMoney,
    clampNumber,
    computeTotals,
    imageFileToDataUrl,
    readFile,
    errorText
  };
})();
