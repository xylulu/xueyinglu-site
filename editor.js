/* Page editor for the group website.

   Open the site with ?edit at the end of its address (or click "Edit page" where that button
   shows). Click any text to change it; point at an item to add, move or delete it; point at a
   photo to replace it; then Publish. Publish saves the page to the GitHub repository with a
   token kept only in this browser; Download saves the page to upload by hand.

   Visitors never load this file: the short script at the end of index.html loads it only with
   ?edit, on a computer where publishing has been set up, or away from the live address. */
(() => {
  'use strict';
  if (window.siteEditor) return;

  const KEY = 'site-editor';                                   // publishing settings, this browser only
  const UI = 'data-ed-ui';                                     // marks what the editor adds; never saved
  const TEXT = 'h1,h2,h3,p,li,figcaption,.brand,.btn';         // text that can be edited
  const ITEMS = '.hero p,main p,main li,footer p,footer li,.areas>article'; // can be added, moved, deleted
  const ONE_LINE = 'h1,h2,h3,figcaption,.brand,.btn,nav li';   // Enter does nothing in these
  const INLINE = new Set(['a', 'b', 'i', 'em', 'strong', 'span', 'br', 'sub', 'sup']);
  const API = 'https://api.github.com';
  const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new?name=' + encodeURIComponent('Website editor (xueyinglu.org)') +
    '&description=' + encodeURIComponent('Lets the page editor publish changes to the group website.') + '&expires_in=366&contents=write';
  const preview = !!window.claude || /claude|anthropic/i.test(location.hostname);
  const local = location.protocol === 'file:';                 // a copy opened from the computer's own disk
  const cvLink = document.querySelector('a[href*="CV_Lu.pdf"]');
  const cvPath = (cvLink ? cvLink.getAttribute('href') : 'files/CV_Lu.pdf').split('?')[0];

  let editing = false, dirty = false, busy = false, baseText = null, src = null, memory = null;
  let bar, toastEl, itemBar, imgBar, linkBar, linkInput, current = null, currentImg = null, currentLink = null, timer = 0;
  const staged = new Map();                                    // repository path -> new photo or CV to publish
  const undoStack = [];

  /* ---------- small helpers ---------- */
  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    e.setAttribute(UI, '');
    for (const [k, v] of Object.entries(props)) {
      if (k === 'text') e.textContent = v;
      else if (typeof v === 'function') e.addEventListener(k, v);
      else if (v != null) e.setAttribute(k, v);
    }
    e.append(...kids);
    return e;
  }
  const btn = (label, title, fn, cls) => el('button', {type: 'button', class: cls, title, 'aria-label': title, text: label,
    mousedown: e => e.preventDefault(), click: fn});        // keeps the text selection where it is
  const para = text => el('p', {text});
  const field = (label, input) => el('label', {}, el('span', {text: label}), input);
  const elOf = n => (n && n.nodeType === 1 ? n : n && n.parentElement) || null;
  const inUI = n => !!(n && n.closest && n.closest('[' + UI + ']'));
  const space = n => { const w = n.previousSibling; return w && w.nodeType === 3 && !w.data.trim() ? w : null; };
  const unwrap = n => n.replaceWith(...n.childNodes);
  const lastChild = b => { let n = b.lastChild; while (n && n.nodeType === 3 && !n.data.trim()) n = n.previousSibling; return n; };
  const sig = e => e.localName + '#' + e.id + '.' + [...e.classList].sort().join('.');

  function toast(msg, ms = 4500) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    if (bar) toastEl.style.bottom = bar.offsetHeight + 24 + 'px';   // above the bar, also when it wraps on a phone
    toastEl.classList.toggle('on', !!msg);
    clearTimeout(timer);
    if (msg) timer = setTimeout(() => toastEl.classList.remove('on'), ms);
  }

  /* An in-page dialog (the preview inside Claude blocks alert, confirm and prompt). */
  function modal(title, body, buttons, stack) {
    return new Promise(done => {
      const d = el('dialog', {class: 'ed-dialog', 'aria-label': title});
      const row = el('div', {class: stack ? 'ed-row ed-stack' : 'ed-row'});
      let primary = null;
      const finish = v => { if (d.open) d.close(); d.remove(); done(v); };
      for (const b of buttons) {
        const x = el('button', {type: 'button', class: b.primary ? 'ed-primary' : null, text: b.label, click: async () => {
          if (b.act) b.act();
          if (b.check) { x.disabled = true; const ok = await b.check(); x.disabled = false; if (!ok) return; }
          finish(b.value);
        }});
        if (b.primary) primary = x;
        row.append(x);
      }
      d.append(el('h2', {text: title}), ...body, row);
      d.addEventListener('cancel', e => { e.preventDefault(); finish(null); });
      d.addEventListener('keydown', e => {
        if (e.key === 'Enter' && e.target.localName === 'input' && e.target.type !== 'checkbox' && primary) { e.preventDefault(); primary.click(); }
      });
      document.body.append(d);
      d.showModal();
    });
  }

  function settings() {
    if (memory) return memory;
    try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); return s && s.owner && s.repo && s.token ? s : null; }
    catch (e) { return null; }
  }

  /* ---------- start editing ---------- */
  function start() {
    if (editing) return;
    editing = true;
    const pill = document.querySelector('.ed-pill');
    if (pill) pill.remove();
    for (const h of document.querySelectorAll(TEXT)) {
      if (!h.closest('svg,[' + UI + ']') && !h.parentElement.closest(TEXT)) h.setAttribute('contenteditable', 'true');
    }
    bar = el('div', {class: 'ed-bar', role: 'toolbar', 'aria-label': 'Page editor'},
      btn('B', 'Bold', () => document.execCommand('bold'), 'ed-b'),
      btn('I', 'Italic', () => document.execCommand('italic'), 'ed-i'),
      btn('Link', 'Link the selected words', linkSelection),
      el('span', {class: 'ed-sep'}),
      btn('Undo', 'Undo the last add, move, delete or replacement', undo),
      btn('Replace CV', 'Choose a new CV (PDF)', pickCV),
      el('span', {class: 'ed-sep'}),
      btn('Publish', 'Put your changes online', publish, 'ed-primary'),
      btn('More', 'Download, copy, publishing settings and help', more),
      btn('Done', 'Leave the editor', leave));
    toastEl = el('div', {class: 'ed-toast', role: 'status', 'aria-live': 'polite'});
    itemBar = el('div', {class: 'ed-float', role: 'toolbar', 'aria-label': 'Item', hidden: ''},
      btn('+', 'Add a copy below', () => act(addBelow)),
      btn('↑', 'Move up', () => act(n => move(n, -1))),
      btn('↓', 'Move down', () => act(n => move(n, 1))),
      btn('×', 'Delete', () => act(del)));
    imgBar = el('div', {class: 'ed-float', role: 'toolbar', 'aria-label': 'Photo', hidden: ''},
      btn('Replace photo', 'Replace this photo', () => currentImg && replaceImage(currentImg)),
      btn('Description', 'Describe this photo for screen readers', () => currentImg && describe(currentImg)));
    linkInput = el('input', {type: 'text', 'aria-label': 'Link address', spellcheck: 'false', autocomplete: 'off',
      keydown: e => { if (e.key === 'Enter') { e.preventDefault(); applyLink(); } }});
    linkBar = el('div', {class: 'ed-float ed-link', role: 'toolbar', 'aria-label': 'Link', hidden: ''}, linkInput,
      el('button', {type: 'button', text: 'Apply', click: applyLink}),
      btn('Remove', 'Remove the link and keep the words', removeLink),
      btn('Open', 'Open the link in a new tab', () => currentLink && window.open(currentLink.href, '_blank', 'noopener')));
    document.body.append(bar, toastEl, itemBar, imgBar, linkBar);
    const roomForBar = () => { document.body.style.paddingBottom = bar.offsetHeight + 40 + 'px'; };
    roomForBar();
    addEventListener('resize', roomForBar);

    document.addEventListener('mouseover', onPoint);
    document.addEventListener('focusin', onPoint);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('paste', onPaste, true);
    document.addEventListener('input', e => { if (!inUI(e.target)) changed(); }, true);
    document.addEventListener('click', e => {                 // edit links instead of following them
      if (!inUI(e.target) && e.target.closest && e.target.closest('a')) e.preventDefault();
    }, true);
    document.addEventListener('selectionchange', onSelection);
    addEventListener('resize', () => { for (const f of [itemBar, imgBar, linkBar]) f.hidden = true; });
    addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
    toast(preview ? 'This is a preview: try editing here. Publishing works on your own site.'
        : local ? 'You are editing a copy on your computer. When you are done, use More, then Download the page.'
        : 'Click any text to change it. Point at an item or a photo for more.', local ? 9000 : 6000);
  }

  function changed() { dirty = true; if (bar) bar.classList.add('ed-dirty'); }
  function record(op) { undoStack.push(op); if (undoStack.length > 200) undoStack.shift(); }
  function act(fn) { if (current && current.isConnected) fn(current); }

  /* Put a floating bar above, below or inside an element of the page. */
  function place(f, target, where) {
    f.hidden = false;
    const r = target.getBoundingClientRect();
    let top, left;
    if (where === 'inside') { top = r.top + 8; left = r.left + 8; }
    else if (where === 'below') { top = r.bottom + 6; left = r.left; }
    else { top = r.top - f.offsetHeight - 4; left = r.right - f.offsetWidth; }
    const maxLeft = scrollX + document.documentElement.clientWidth - f.offsetWidth - 4;
    f.style.top = Math.max(0, top + scrollY) + 'px';
    f.style.left = Math.max(scrollX + 4, Math.min(left + scrollX, maxLeft)) + 'px';
  }

  function onPoint(e) {
    const t = e.target;
    if (!(t instanceof Element) || inUI(t)) return;
    const img = t.closest('img');
    if (img) { currentImg = img; place(imgBar, img, 'inside'); return; }
    const item = t.closest(ITEMS);
    if (item && (item !== current || itemBar.hidden)) { current = item; place(itemBar, item, 'above'); }
  }

  /* ---------- typing ---------- */
  function onKey(e) {
    const t = e.target;
    if (!(t instanceof Element) || inUI(t)) return;
    const host = t.closest('[contenteditable]');
    if (!host) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); linkSelection(); return; }
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;   // 229: an input method is composing
    e.preventDefault();
    if (host.matches(ONE_LINE)) return;
    if (e.shiftKey) { if (!document.execCommand('insertLineBreak')) document.execCommand('insertHTML', false, '<br>'); }
    else if (host.localName === 'li') addBelow(host);
    else if (host.localName === 'p') split(host);
  }

  function onPaste(e) {                                       // paste words only, never outside formatting
    const h = document.activeElement;
    if (!h || inUI(h) || !h.hasAttribute('contenteditable')) return;
    e.preventDefault();
    const text = (e.clipboardData ? e.clipboardData.getData('text/plain') : '').replace(/\s+/g, ' ');
    if (text) document.execCommand('insertText', false, text);
  }

  function caretAtStart(n) {
    n.focus({preventScroll: true});
    const r = document.createRange(); r.setStart(n, 0); r.collapse(true);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }

  function selectFirst(node) {                                // select the first words, ready to be typed over
    const w = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      const host = t.parentElement && t.parentElement.closest('[contenteditable]');
      if (!host || !t.data.trim()) continue;
      host.focus({preventScroll: true});
      const r = document.createRange();
      r.setStart(t, t.data.search(/\S/)); r.setEnd(t, t.data.trimEnd().length);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      return;
    }
  }

  /* Enter in a paragraph: the words after the cursor move to a new paragraph below. */
  function split(p) {
    const s = getSelection();
    if (!s.rangeCount) return;
    const r = s.getRangeAt(0);
    if (!p.contains(r.startContainer) || !p.contains(r.endContainer)) return;
    r.deleteContents();
    const tail = document.createRange();
    tail.setStart(r.startContainer, r.startOffset); tail.setEnd(p, p.childNodes.length);
    const np = p.cloneNode(false);
    np.append(tail.extractContents());
    if (!np.textContent.trim()) np.replaceChildren(document.createElement('br'));
    if (!p.textContent.trim()) p.replaceChildren(document.createElement('br'));
    const ws = space(p), nodes = ws ? [ws.cloneNode(), np] : [np];
    p.after(...nodes);
    record({t: 'split', p, nodes});
    changed(); current = np; place(itemBar, np, 'above'); caretAtStart(np);
  }

  /* ---------- items: add, move, delete ---------- */
  function addBelow(item) {
    const copy = item.cloneNode(true), ws = space(item), nodes = ws ? [ws.cloneNode(), copy] : [copy];
    item.after(...nodes);
    record({t: 'add', nodes});
    changed(); current = copy; place(itemBar, copy, 'above'); selectFirst(copy.querySelector('h1,h2,h3') || copy);
    toast('Added a copy below. Type to replace the selected words.');
  }

  function move(item, dir) {
    const sib = dir < 0 ? item.previousElementSibling : item.nextElementSibling;
    if (!sib || sib.localName !== item.localName || inUI(sib)) return toast(dir < 0 ? 'This is already the first one.' : 'This is already the last one.');
    const ws = space(item), nodes = ws ? [ws, item] : [item];
    record({t: 'move', nodes, parent: item.parentNode, next: item.nextSibling});
    if (dir < 0) (space(sib) || sib).before(...nodes); else sib.after(...nodes);
    changed(); item.scrollIntoView({block: 'nearest'}); place(itemBar, item, 'above');
  }

  function del(item) {
    const ws = space(item), nodes = ws ? [ws, item] : [item];
    record({t: 'del', nodes, parent: item.parentNode, next: item.nextSibling});
    nodes.forEach(n => n.remove());
    current = null; itemBar.hidden = true; changed(); toast('Deleted. Undo brings it back.');
  }

  function undo() {
    const op = undoStack.pop();
    if (!op) return toast('Nothing to undo here. To undo typing, press Ctrl+Z (⌘Z on a Mac).');
    if (op.t === 'add') op.nodes.forEach(n => n.remove());
    else if (op.t === 'del' || op.t === 'move') op.nodes.forEach(n => op.parent.insertBefore(n, op.next));
    else if (op.t === 'split') {
      const np = op.nodes[op.nodes.length - 1], only = c => c.childNodes.length === 1 && c.firstChild.nodeName === 'BR';
      if (only(op.p)) op.p.firstChild.remove();
      op.p.append(...(only(np) ? [] : [...np.childNodes]));
      op.nodes.forEach(n => n.remove());
    }
    else if (op.t === 'href') op.a.setAttribute('href', op.old);
    else if (op.t === 'unlink') {
      if (op.nodes.length && op.nodes[0].parentNode === op.parent) { op.nodes[0].before(op.a); op.a.append(...op.nodes); }
      else op.parent.insertBefore(op.a, op.next);
    }
    else if (op.t === 'img') {
      for (const [k, v] of op.attrs) { if (v == null) op.img.removeAttribute(k); else op.img.setAttribute(k, v); }
      if (op.prev) staged.set(op.path, op.prev); else staged.delete(op.path);
    }
    else if (op.t === 'alt') op.img.setAttribute('alt', op.old);
    else if (op.t === 'cv') { if (op.prev) staged.set(cvPath, op.prev); else staged.delete(cvPath); }
    current = null; itemBar.hidden = true; linkBar.hidden = true; changed(); toast('Undone.');
  }

  /* ---------- links ---------- */
  function onSelection() {
    if (!linkBar || linkBar.contains(document.activeElement)) return;
    const s = getSelection(), n = s && s.rangeCount ? elOf(s.anchorNode) : null;
    const a = n && !inUI(n) ? n.closest('a') : null;
    if (a && a.closest('[contenteditable]')) {
      if (a !== currentLink || linkBar.hidden) { currentLink = a; linkInput.value = a.getAttribute('href') || ''; place(linkBar, a, 'below'); }
    } else { currentLink = null; linkBar.hidden = true; }
  }

  function applyLink() {
    const a = currentLink, url = linkInput.value.trim();
    if (!a) return;
    if (!url) return removeLink();
    if (/^javascript:/i.test(url)) return toast('That address cannot be used for a link.');
    if (url === a.getAttribute('href')) return;
    record({t: 'href', a, old: a.getAttribute('href')});
    a.setAttribute('href', url); changed(); toast('Link changed.');
  }

  function removeLink() {
    const a = currentLink;
    if (!a) return;
    if (a.hasAttribute('contenteditable')) return toast('This one is a button: change its address instead of removing it.');
    const nodes = [...a.childNodes];
    record({t: 'unlink', a, nodes, parent: a.parentNode, next: a.nextSibling});
    a.replaceWith(...nodes);
    currentLink = null; linkBar.hidden = true; changed(); toast('Link removed.');
  }

  async function linkSelection() {
    const s = getSelection(), n = s && s.rangeCount ? elOf(s.anchorNode) : null;
    const host = n && !inUI(n) ? n.closest('[contenteditable]') : null;
    if (!host || s.isCollapsed) return toast('Select the words you want to link first.');
    const range = s.getRangeAt(0).cloneRange();
    const input = el('input', {type: 'text', value: 'https://', spellcheck: 'false', autocomplete: 'off'});
    const ok = await modal('Link the selected words', [field('Web address', input)],
      [{label: 'Cancel', value: false}, {label: 'Link', value: true, primary: true}]);
    const url = input.value.trim();
    if (ok !== true || !url || url === 'https://' || /^javascript:/i.test(url)) return;
    host.focus({preventScroll: true});
    s.removeAllRanges(); s.addRange(range);
    document.execCommand('createLink', false, url);
    changed();
  }

  /* ---------- photos and the CV ---------- */
  function pick(accept) {
    return new Promise(done => {
      const i = el('input', {type: 'file', accept, hidden: ''});
      i.addEventListener('change', () => { done((i.files && i.files[0]) || null); i.remove(); });
      i.addEventListener('cancel', () => { done(null); i.remove(); });
      document.body.append(i);
      i.click();
    });
  }

  /* Resize a photo in the browser: a portrait is cropped to its frame (keeping the upper part,
     where faces are); any other photo keeps its shape, at most 2000 px on the long side. */
  async function shrink(file, spec) {
    const bmp = await createImageBitmap(file);
    let sx = 0, sy = 0, sw = bmp.width, sh = bmp.height, w, h;
    if (spec.w) {
      const r = spec.w / spec.h;
      if (sw / sh > r) { const nw = sh * r; sx = (sw - nw) / 2; sw = nw; }
      else { const nh = sw / r; sy = (sh - nh) * 0.25; sh = nh; }
      const k = Math.min(1, spec.w / sw); w = Math.round(sw * k); h = Math.round(sh * k);
    } else {
      const k = Math.min(1, spec.max / Math.max(sw, sh)); w = Math.round(sw * k); h = Math.round(sh * k);
    }
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.86));
    if (!blob) throw new Error('The photo could not be saved.');
    return {blob, w, h};
  }

  async function replaceImage(img) {
    const file = await pick('image/*');
    if (!file) return;
    let out;
    try { out = await shrink(file, img.closest('.pi') ? {w: 800, h: 1000} : {max: 2000}); }
    catch (e) { return toast('This photo could not be read here. Save it as a JPEG or PNG and try again.', 7000); }
    const fileOf = i => (i.getAttribute('data-ed-src') || i.getAttribute('data-ed-fixed') || i.getAttribute('src') || '').split('?')[0];
    let path = fileOf(img);
    if (!/\.jpe?g$/i.test(path)) path = path.replace(/\.[^./]*$/, '') + '.jpg';
    const taken = new Set([...document.querySelectorAll('img')].filter(i => i !== img && !inUI(i)).map(fileOf));
    if (taken.has(path)) {                                     // a copied item shares its photo's file: this one gets its own
      const base = path.replace(/\.jpe?g$/i, '');
      let n = 2;
      while (taken.has(base + '-' + n + '.jpg') || staged.has(base + '-' + n + '.jpg')) n++;
      path = base + '-' + n + '.jpg';
    }
    record({t: 'img', img, path, prev: staged.get(path),
      attrs: ['src', 'width', 'height', 'data-ed-src', 'data-ed-fixed'].map(k => [k, img.getAttribute(k)])});
    staged.set(path, out.blob);
    img.removeAttribute('data-ed-fixed');
    img.setAttribute('data-ed-src', path);
    img.setAttribute('width', out.w); img.setAttribute('height', out.h);
    img.setAttribute('src', URL.createObjectURL(out.blob));
    changed(); toast('New photo in place. It goes online when you publish.');
  }

  async function describe(img) {
    const input = el('input', {type: 'text', value: img.getAttribute('alt') || '', spellcheck: 'true', autocomplete: 'off'});
    const ok = await modal('Describe this photo', [para('People who use screen readers hear this description. Say who or what the photo shows.'),
      field('Description', input)], [{label: 'Cancel', value: false}, {label: 'Save', value: true, primary: true}]);
    if (ok !== true) return;
    record({t: 'alt', img, old: img.getAttribute('alt') || ''});
    img.setAttribute('alt', input.value.trim()); changed();
  }

  async function pickCV() {
    const f = await pick('application/pdf,.pdf');
    if (!f) return;
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') return toast('Please choose a PDF file.');
    record({t: 'cv', prev: staged.get(cvPath)});
    staged.set(cvPath, f); changed();
    toast('New CV ready: ' + f.name + '. It goes online when you publish.', 6000);
  }

  /* ---------- the page as a file ---------- */
  function learn(text) {                                      // what the page's own source contains
    const d = new DOMParser().parseFromString(text, 'text/html');
    const s = {tags: new Set(), attrs: new Set(), classes: new Set(), top: new Set()};
    for (const e of d.body.querySelectorAll('*')) {
      s.tags.add(e.localName);
      for (const a of e.attributes) s.attrs.add(a.name);
      for (const c of e.classList) s.classes.add(c);
    }
    for (const e of d.body.children) s.top.add(sig(e));
    return s;
  }

  /* Clean up what typing leaves behind. */
  function tidy(root) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) if (t.data.includes('\u00a0')) t.data = t.data.replace(/\u00a0/g, ' ');
    for (const n of [...root.querySelectorAll('font,span[style]:not([class])')]) unwrap(n);
    for (const n of [...root.querySelectorAll('a,b,i,em,strong,span,sub,sup')].reverse()) {
      if (!n.textContent.trim() && !n.querySelector('img,svg')) { if (n.textContent) unwrap(n); else n.remove(); }
    }
    for (const b of root.querySelectorAll('h1,h2,h3,p,li,figcaption,a')) {
      for (let n = lastChild(b); n && n.nodeName === 'BR'; n = lastChild(b)) n.remove();
    }
    for (const n of [...root.querySelectorAll('p,li,h3,figcaption,article')]) {
      if (n.isConnected !== false && root.contains(n) && !n.textContent.trim() && !n.querySelector('img,svg')) {
        const ws = space(n); if (ws) ws.remove(); n.remove();
      }
    }
  }

  /* Keep only what belongs to the page: browser extensions (spell checkers, translators, dark
     modes) add their own elements and attributes, and none of that may be published. */
  function clean(root) {
    for (const n of [...root.querySelectorAll('*')]) {
      if (!root.contains(n)) continue;
      const tag = n.localName;
      if (tag.includes('-') || /^(style|link|meta|iframe|object|embed|template)$/.test(tag) ||
          (tag === 'script' && n.id !== 'site-editor-loader')) { n.remove(); continue; }
      if (src && !src.tags.has(tag) && !INLINE.has(tag)) { unwrap(n); continue; }
      for (const a of [...n.attributes]) {
        if (a.name === 'style' || (src ? !src.attrs.has(a.name) : /^(contenteditable|spellcheck|data-ed)/.test(a.name))) n.removeAttribute(a.name);
      }
      if (src && n.hasAttribute('class')) {
        for (const c of [...n.classList]) if (!src.classes.has(c)) n.classList.remove(c);
        if (!n.classList.length) n.removeAttribute('class');
      }
    }
    if (src) for (const n of [...root.children]) if (!src.top.has(sig(n))) n.remove();
  }

  function fallbackHead() {
    const h = document.head.cloneNode(true);
    for (const n of h.querySelectorAll('[' + UI + '],script,style')) n.remove();
    return '<!DOCTYPE html>\n<html lang="' + (document.documentElement.lang || 'en') + '">\n' + h.outerHTML + '\n';
  }

  /* The edited page as index.html: the head exactly as it is in the source, then the body. */
  function pageHTML(stamp = Date.now().toString(36)) {
    const body = document.body.cloneNode(true);
    for (const n of body.querySelectorAll('[' + UI + ']')) n.remove();
    for (const n of body.querySelectorAll('[contenteditable]')) n.removeAttribute('contenteditable');
    for (const img of body.querySelectorAll('img[data-ed-src],img[data-ed-fixed]')) {
      const p = img.getAttribute('data-ed-src');
      img.setAttribute('src', p ? p + '?v=' + stamp : img.getAttribute('data-ed-fixed'));
      img.removeAttribute('data-ed-src'); img.removeAttribute('data-ed-fixed');
    }
    if (staged.has(cvPath)) {
      for (const a of body.querySelectorAll('a[href]')) if (a.getAttribute('href').split('?')[0] === cvPath) a.setAttribute('href', cvPath + '?v=' + stamp);
    }
    tidy(body);
    clean(body);
    const head = baseText ? baseText.slice(0, baseText.search(/<body[\s>]/i)) : fallbackHead();
    return head + '<body>' + body.innerHTML.replace(/\s+$/, '') + '\n</body>\n</html>\n';
  }

  /* ---------- saving ---------- */
  function save(blob, name) {
    const a = el('a', {href: URL.createObjectURL(blob), download: name});
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  function download() {
    if (preview) {
      modal('Downloads are off in this preview', [para('Claude blocks downloads in this preview. Use “Copy the page HTML” here, or open your own site with ?edit at the end of its address, where Download and Publish work.')],
        [{label: 'OK', value: null, primary: true}]);
      return;
    }
    save(new Blob([pageHTML()], {type: 'text/html'}), 'index.html');
    for (const [path, blob] of staged) save(blob, path.split('/').pop());
    const names = ['index.html', ...[...staged.keys()].map(p => p.split('/').pop())].join(', ');
    toast(local ? 'Downloaded ' + names + ' to your Downloads folder. Send ' + (staged.size ? 'them' : 'it') + ' to Claude, or upload ' + (staged.size ? 'them' : 'it') + ' to GitHub.'
        : staged.size ? 'Downloaded ' + names + '. On GitHub, upload index.html to the top folder, a photo to images and the CV to files, keeping their names.'
        : 'Downloaded index.html. Upload it to your GitHub repository to put it online.', 10000);
  }

  function copyHTML() {
    const html = pageHTML();
    if (!navigator.clipboard) return toast('Copying is not available here. Use Download instead.');
    navigator.clipboard.writeText(html).then(() => toast('Copied the page HTML.'), () => toast('Copying was blocked here. Use Download instead.'));
  }

  const auth = c => ({Authorization: 'Bearer ' + c.token, Accept: 'application/vnd.github+json'});
  const contentsURL = (c, path) => API + '/repos/' + encodeURIComponent(c.owner) + '/' + encodeURIComponent(c.repo) +
    '/contents/' + path.split('/').map(encodeURIComponent).join('/');

  function explain(status, body, c) {
    let m = '';
    try { m = JSON.parse(body).message || ''; } catch (e) { /* not JSON */ }
    if (status === 401) return 'GitHub did not accept the token. It may be mistyped or expired: create a new one and paste it in Publishing settings.';
    if (status === 403) return 'The token is not allowed to do this. Give it access to ' + c.repo + ' with the permission Contents: Read and write.' + (m ? ' (GitHub: ' + m + ')' : '');
    if (status === 404) return 'GitHub could not find index.html in ' + c.owner + '/' + c.repo + ' on the branch ' + c.branch + '. Check the names, and that the token has access to this repository.';
    if (status === 409 || status === 422) return 'GitHub refused the change because the file changed at the same moment. Reload the page and publish again.' + (m ? ' (GitHub: ' + m + ')' : '');
    return 'GitHub answered ' + status + (m ? ': ' + m : '.');
  }

  async function gh(c, method, path, body) {
    let r;
    try {
      r = await fetch(contentsURL(c, path) + (method === 'GET' ? '?ref=' + encodeURIComponent(c.branch) : ''), {
        method, cache: 'no-store',
        headers: body ? Object.assign(auth(c), {'Content-Type': 'application/json'}) : auth(c),
        body: body ? JSON.stringify(body) : undefined});
    } catch (e) { throw new Error('Could not reach GitHub. Check the internet connection and try again.'); }
    if (method === 'GET' && r.status === 404) return null;
    if (!r.ok) throw new Error(explain(r.status, await r.text(), c));
    return r.json();
  }

  const b64 = blob => new Promise((ok, no) => {
    const f = new FileReader();
    f.onload = () => ok(String(f.result).split(',')[1] || '');
    f.onerror = () => no(f.error);
    f.readAsDataURL(blob);
  });
  const unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), ch => ch.charCodeAt(0)));

  async function setup() {
    const s = settings() || {};
    const input = (value, type = 'text') => el('input', {type, value: value || '', autocomplete: 'off', spellcheck: 'false'});
    const f = {owner: input(s.owner), repo: input(s.repo), branch: input(s.branch || 'main'), token: input('', 'password')};
    f.token.setAttribute('placeholder', s.token ? 'Saved: leave empty to keep it' : 'github_pat_…');
    (s.owner ? f.token : f.owner).setAttribute('autofocus', '');   // the dialog starts in the first box to fill
    const keep = el('input', {type: 'checkbox'});
    keep.checked = !memory;
    const msg = el('p', {class: 'ed-msg', role: 'alert'});
    const v = await modal('Publishing settings', [
      el('p', {}, 'Publish saves this page straight to your GitHub repository, with a token that can change only that repository. ',
        el('a', {href: TOKEN_URL, target: '_blank', rel: 'noopener', text: 'Create the token on GitHub'}),
        ' (the link fills in its name, a one-year expiry and the permission Contents: Read and write). Under Repository access, choose Only select repositories and pick the site’s repository, press Generate token, and paste the token here.'),
      field('GitHub user name', f.owner), field('Repository', f.repo), field('Branch', f.branch), field('Token', f.token),
      el('label', {class: 'ed-check'}, keep, el('span', {text: 'Remember on this computer'})),
      para('The token stays in this browser and is sent only to GitHub.'), msg],
      [{label: 'Forget this computer', value: 'forget'}, {label: 'Cancel', value: null},
       {label: 'Check and save', value: 'saved', primary: true, check: async () => {
         const c = {owner: f.owner.value.trim(), repo: f.repo.value.trim(), branch: f.branch.value.trim() || 'main', token: f.token.value.trim() || s.token || ''};
         if (!c.owner || !c.repo || !c.token) { msg.textContent = 'Fill in the user name, the repository and the token.'; return false; }
         msg.textContent = 'Checking with GitHub…';
         try { if (!(await gh(c, 'GET', 'index.html'))) throw new Error(explain(404, '', c)); }
         catch (e) { msg.textContent = e.message; return false; }
         memory = keep.checked ? null : c;
         try { if (keep.checked) localStorage.setItem(KEY, JSON.stringify(c)); else localStorage.removeItem(KEY); }
         catch (e) { memory = c; }
         return true;
       }}]);
    if (v === 'forget') { memory = null; try { localStorage.removeItem(KEY); } catch (e) { /* nothing saved */ } toast('Publishing settings removed from this browser.'); }
    else if (v === 'saved') toast('Saved. Publish is ready.');
    return v === 'saved';
  }

  async function publish() {
    if (preview) {
      modal('Publishing is off in this preview', [para('This preview inside Claude cannot reach GitHub. Editing works here so you can try it. To publish, open your own site with ?edit at the end of its address.')],
        [{label: 'OK', value: null, primary: true}]);
      return;
    }
    if (local) {
      modal('This copy can’t publish', [para('You are editing a copy of the site on your computer. When you are done, use More, then Download the page, and send the downloaded index.html to Claude or upload it to your GitHub repository.')],
        [{label: 'OK', value: null, primary: true}]);
      return;
    }
    if (busy) return;
    let c = settings();
    if (!c) { if (!(await setup())) return; c = settings(); if (!c) return; }
    busy = true; bar.classList.add('ed-busy'); toast('Publishing…', 120000);
    try {
      const cur = await gh(c, 'GET', 'index.html');
      if (!cur) throw new Error(explain(404, '', c));
      const remote = cur.content ? unb64(cur.content) : null;
      if (remote !== baseText) {
        toast('');
        const go = await modal('The page on GitHub has changed', [
          para(baseText == null ? 'This page could not read its own source, so it cannot tell whether the page on GitHub changed after you opened it.'
                                : 'The page on GitHub is not the one you started editing. That happens when an earlier publish has not gone live yet (wait a minute, then reload this page), or when the page was changed on github.com.'),
          para('Publishing now replaces the page on GitHub with this one.')],
          [{label: 'Cancel', value: false}, {label: 'Publish anyway', value: true, primary: true}]);
        if (go !== true) return;
        toast('Publishing…', 120000);
      }
      const stamp = Date.now().toString(36);
      const html = pageHTML(stamp);
      for (const [path, blob] of staged) {
        const old = await gh(c, 'GET', path);
        const body = {message: 'Update ' + path + ' from the page editor', content: await b64(blob), branch: c.branch};
        if (old) body.sha = old.sha;
        await gh(c, 'PUT', path, body);
      }
      await gh(c, 'PUT', 'index.html', {message: 'Update the page from the page editor', content: await b64(new Blob([html])), sha: cur.sha, branch: c.branch});
      // the page in front of you now matches what was published
      for (const img of document.querySelectorAll('img[data-ed-src]')) { img.setAttribute('data-ed-fixed', img.getAttribute('data-ed-src') + '?v=' + stamp); img.removeAttribute('data-ed-src'); }
      if (staged.has(cvPath)) for (const a of document.querySelectorAll('a[href]')) if (!inUI(a) && a.getAttribute('href').split('?')[0] === cvPath) a.setAttribute('href', cvPath + '?v=' + stamp);
      baseText = html; staged.clear(); undoStack.length = 0; dirty = false; bar.classList.remove('ed-dirty');
      toast('Published. Your site shows the changes within a minute or two.', 9000);
    } catch (e) {
      toast('');
      modal('Not published', [para(e.message || String(e))], [{label: 'OK', value: null, primary: true}]);
    } finally { busy = false; bar.classList.remove('ed-busy'); }
  }

  function help() {
    const ul = el('ul', {}, ...[
      'Click any text and type. Enter starts a new paragraph; in a list it adds a copy of the item below for you to change. Shift+Enter makes a line break.',
      'Point at an item (a person, a paper, a paragraph) for buttons that add a copy below, move it, or delete it. For a whole research area, point at its title.',
      'To move someone to Alumni, add a copy of an alumni line, type their details, then delete them from People.',
      'Point at a photo to replace it. A new portrait is cropped to fit its frame; the group photo keeps its shape.',
      'Select words and press Link (Ctrl+K, or ⌘K on a Mac) to link them. Click a link to change or remove it.',
      'Undo reverses adds, moves, deletes and replacements. Ctrl+Z (⌘Z) undoes typing.',
      'Publish puts your changes online. The site shows them within a minute or two; wait that long before editing again.'
    ].map(t => el('li', {text: t})));
    modal('How editing works', [ul], [{label: 'OK', value: null, primary: true}]);
  }

  async function more() {
    const v = await modal('More', [], [
      {label: 'Download the page', value: null, act: download},
      {label: 'Copy the page HTML', value: null, act: copyHTML},
      {label: 'Publishing settings', value: 'settings'},
      {label: 'How editing works', value: 'help'},
      {label: 'Close', value: null, primary: true}], true);
    if (v === 'settings') setup();
    else if (v === 'help') help();
  }

  async function leave() {
    if (dirty && await modal('Leave without publishing?', [para('Your changes on this page have not been published and will be lost.')],
      [{label: 'Keep editing', value: false}, {label: 'Leave', value: true, primary: true}]) !== true) return;
    dirty = false;
    if (preview) location.reload(); else location.replace(location.pathname);
  }

  /* ---------- look of the editor (the site's own styles are untouched) ---------- */
  const css = `
[data-ed-ui][hidden]{display:none!important}
[contenteditable]{cursor:text;border-radius:3px;outline:2px dashed transparent;outline-offset:3px}
[contenteditable]:hover{outline-color:color-mix(in srgb,currentColor 30%,transparent)}
[contenteditable]:focus{outline:2px solid color-mix(in srgb,currentColor 65%,transparent)}
.ed-bar,.ed-float,.ed-toast,.ed-pill{font:500 14px/1.2 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#fff;background:#16181d;box-shadow:0 6px 24px rgba(0,0,0,.28)}
.ed-bar{position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:1000;display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:2px;width:max-content;max-width:calc(100vw - 20px);padding:5px;border-radius:14px}
.ed-bar button,.ed-float button,.ed-pill{font:inherit;color:inherit;background:none;border:0;border-radius:9px;min-height:40px;min-width:40px;padding:0 12px;cursor:pointer}
.ed-bar button:hover,.ed-float button:hover{background:rgba(255,255,255,.14)}
.ed-bar button:focus-visible,.ed-float button:focus-visible,.ed-pill:focus-visible,.ed-dialog button:focus-visible{outline:3px solid #8fb0ff;outline-offset:1px}
.ed-bar .ed-b{font-weight:800}.ed-bar .ed-i{font-style:italic;font-family:Georgia,serif}
.ed-bar .ed-primary{background:#fff;color:#16181d;font-weight:650}
.ed-bar .ed-primary:hover{background:#e6e7eb}
.ed-dirty .ed-primary::after{content:"";display:inline-block;width:7px;height:7px;margin-left:7px;border-radius:50%;background:#e4572e;vertical-align:middle}
.ed-busy{opacity:.7;pointer-events:none}
.ed-sep{width:1px;align-self:stretch;margin:7px 4px;background:rgba(255,255,255,.22)}
.ed-float{position:absolute;z-index:999;display:flex;align-items:center;gap:2px;padding:3px;border-radius:10px}
.ed-float button{min-height:34px;min-width:34px;padding:0 9px}
.ed-link input{font:15px system-ui,sans-serif;width:min(300px,55vw);min-height:34px;padding:0 8px;border:0;border-radius:7px;color:#16181d;background:#fff}
.ed-toast{position:fixed;left:50%;bottom:78px;transform:translateX(-50%);z-index:1001;width:max-content;max-width:min(560px,calc(100vw - 24px));padding:10px 14px;border-radius:10px;line-height:1.4;opacity:0;pointer-events:none;transition:opacity .2s}
.ed-toast.on{opacity:1}
.ed-pill{position:fixed;right:16px;bottom:16px;z-index:1000;border-radius:999px;padding:0 18px}
.ed-dialog{border:0;border-radius:14px;padding:22px 22px 18px;width:min(480px,calc(100vw - 28px));color:#16181d;background:#fff;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.ed-dialog::backdrop{background:rgba(10,11,14,.5)}
.ed-dialog h2{font:650 19px/1.3 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:0 0 10px;color:#16181d}
.ed-dialog p{margin:0 0 10px}
.ed-dialog a{color:#1b5bd4}
.ed-dialog ul{margin:0 0 6px;padding-left:1.2em}
.ed-dialog li{margin:5px 0}
.ed-dialog label{display:block;margin:12px 0 0;font-weight:600;font-size:14px}
.ed-dialog label span{display:block;margin-bottom:4px}
.ed-dialog .ed-check{display:flex;gap:8px;align-items:center;font-weight:500}
.ed-dialog .ed-check span{display:inline;margin:0}
.ed-dialog input[type=text],.ed-dialog input[type=password]{display:block;width:100%;font:16px system-ui,sans-serif;padding:9px 10px;border:1px solid #c4c7cf;border-radius:8px;color:#16181d;background:#fff}
.ed-dialog .ed-msg{color:#b3261e;font-weight:500;margin-top:10px}
.ed-dialog .ed-msg:empty{display:none}
.ed-row{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:18px}
.ed-row.ed-stack{flex-direction:column;align-items:stretch}
.ed-dialog button{font:600 15px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;min-height:42px;padding:0 16px;border-radius:9px;border:1px solid #c4c7cf;background:#fff;color:#16181d;cursor:pointer}
.ed-dialog .ed-primary{background:#16181d;border-color:#16181d;color:#fff}
.ed-dialog button:disabled{opacity:.6;cursor:wait}
@media (prefers-reduced-motion:reduce){.ed-toast{transition:none}}`;

  /* ---------- go ---------- */
  document.head.append(el('style', {text: css}));
  const ready = fetch(location.pathname, {cache: 'no-store'})
    .then(r => (r.ok ? r.text() : null))
    .then(t => { if (t && t.includes('site-editor-loader')) { baseText = t; src = learn(t); } })
    .catch(() => { /* no source: saving still works, without the change check */ });
  window.siteEditor = {start, html: stamp => pageHTML(stamp), ready, get dirty() { return dirty; }};
  if (/[?&#]edit\b/.test(location.search + location.hash)) start();
  else document.body.append(el('button', {type: 'button', class: 'ed-pill', text: 'Edit page', click: start}));
})();
