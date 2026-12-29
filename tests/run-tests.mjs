/**
 * Local regression tests for the DSH 0.3 compatibility fix.
 *
 * Self-contained: only Node built-ins, no browser, no DSH installation/profile, no network.
 * Run: node tests/run-tests.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'lib/client.js'), 'utf8');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL  ${name}\n      ${String(error && error.stack ? error.stack : error).split('\n').slice(0, 4).join('\n      ')}`);
  }
}

// ---------------------------------------------------------------- static checks
test('legacy grid/drawer CSS is gated by data-pa-native-drawer', () => {
  assert.match(source, /html:not\(\[data-pa-native-drawer\]\) \[data-pa-frame\] \{\s*grid-template-columns:/);
  assert.match(source, /html:not\(\[data-pa-native-drawer\]\) \[data-pa-frame\]\[data-pa-right-open\] \{\s*grid-template-columns:/);
  assert.match(source, /html:not\(\[data-pa-native-drawer\]\) \[data-pa-frame\] > \[class\*="sidebarCol"\] \{/);
  assert.match(source, /html:not\(\[data-pa-native-drawer\]\) \[data-pa-frame\]\[data-pa-drawer\] > \[class\*="sidebarCol"\] \{ transform: none; \}/);
  assert.match(source, /html:not\(\[data-pa-native-drawer\]\) \[data-pa-frame\]\[data-pa-drawer\] > \[class\*="sidebarCol"\] button\[aria-label="收起侧边栏"\]/);
  // no ungated copy of the grid override may remain
  assert.doesNotMatch(source, /(^|\n)\s*\[data-pa-frame\]\s*\{\s*\n\s*grid-template-columns:/);
  assert.doesNotMatch(source, /(^|\n)\s*\[data-pa-frame\]\[data-pa-right-open\]\s*\{\s*\n\s*grid-template-columns:/);
});

test('generic message action bar touch rule is inside the phone media block and does not resize icons', () => {
  const media = source.indexOf('@media (max-width: 767px) {');
  const rule = source.indexOf('[data-clock] {');
  const inputSafety = source.indexOf('/* --- 输入区贴合安全区 --- */');
  assert.ok(media >= 0 && rule > media, 'touch rule starts inside the phone media block');
  assert.ok(inputSafety > rule, 'touch rule sits before the last rule of the phone media block');
  assert.match(source, /\[data-clock\] > button,\s*\[data-clock\] \[data-slot\] > button,\s*\[data-clock\] \[class\*="endInfo"\] button \{\s*min-width: 40px !important;\s*min-height: 40px !important;/);
  assert.doesNotMatch(source, /\[data-clock\][^{]*svg\s*\{/, 'must not resize action icons');
});

test('generic touch CSS only matches direct row/slot controls and never icons', () => {
  assert.match(source, /\[data-clock\] \[data-slot\] > button,/);
  assert.doesNotMatch(source, /\[data-clock\] \[data-slot\] button\s*\{/, 'nested slot buttons (overlays/capsules) must not be matched');
  assert.doesNotMatch(source, /\[data-clock\][^{]*svg\s*\{/, 'must not resize icons');
});

test('desktop Enter guard and defaultPrevented guard exist before the Enter handling body', () => {
  const m = source.match(/const onComposerKeyDown = \(event\) => \{([\s\S]*?)if \(event\.key !== "Enter"\) return;/);
  assert.ok(m, 'Enter handler found');
  const head = m[1];
  assert.match(head, /if \(!phoneQuery\.matches\) return;/);
  assert.match(head, /if \(event\.__paSynthetic === true\) return;/);
  assert.match(head, /if \(event\.defaultPrevented\) return;/);
  assert.ok(head.indexOf('!phoneQuery.matches') < head.indexOf('__paSynthetic'));
  assert.ok(head.indexOf('__paSynthetic') < head.indexOf('defaultPrevented'));
});

test('native drawer + modal helper + font compat hooks are present', () => {
  assert.match(source, /function hasNativeDrawer\(frame\) \{\s*return frame !== null && \(frame\.hasAttribute\("data-sidebar-drawer"\)\s*\+?\s*|| frame\.querySelector\("\[data-sidebar-toggle\], \[data-sidebar-opener\], \[data-shell-bottom\], \[data-shell-overlay\]"\) !== null\);/);
  assert.match(source, /function findBlockingModal\(\) \{[\s\S]*?closest\('\[data-shortcut-modal="sidebar"\]'\) !== null\) continue;/);
  assert.ok((source.match(/findBlockingModal\(\)/g) || []).length >= 4, 'helper used by closeTopModal / onModalChange / onTouchStart');
  assert.doesNotMatch(source, /document\.querySelector\("\[aria-modal\]"\)/);
  assert.match(source, /document\.documentElement\.toggleAttribute\("data-pa-native-drawer", nativeDrawer\)/);
  assert.match(source, /html\.removeAttribute\("data-pa-native-drawer"\)/);
  assert.match(source, /snapshot\?\.fontSizes\?\.text \?\? snapshot\?\.fontSize/);
  assert.match(source, /ctx\.get\("theme"\)/);
  assert.match(source, /--dsh-content-font-size/);
  assert.match(source, /getComputedStyle\?\.\(document\.body\)/);
});

// ---------------------------------------------------------------- behavior harness
function makeStyle() {
  const map = new Map();
  return {
    gridTemplateColumns: '',
    getPropertyValue: (name) => (map.has(name) ? map.get(name) : ''),
    setProperty: (name, value) => { map.set(name, String(value)); },
    removeProperty: (name) => { map.delete(name); },
  };
}

function createHarness({ phone = true, nativeDrawer = false, theme = { fontSizes: { text: 18 } }, modals = [], themeFails = false, bodyContentFont = null, computedContentFont = null } = {}) {
  class Element {}
  class HTMLElement extends Element {
    constructor(tag = 'div') {
      super();
      this.tagName = String(tag).toUpperCase();
      this.style = makeStyle();
      this.id = '';
      this.textContent = '';
      this.children = [];
      this.parentElement = null;
      this._attrs = new Map();
      this._listeners = new Map();
      this.isContentEditable = false;
      this.isConnected = true;
      this.dispatched = [];
    }
    setAttribute(name, value) { this._attrs.set(name, String(value)); }
    getAttribute(name) { return this._attrs.has(name) ? this._attrs.get(name) : null; }
    hasAttribute(name) { return this._attrs.has(name); }
    removeAttribute(name) { this._attrs.delete(name); }
    toggleAttribute(name, force) {
      const on = force === undefined ? !this._attrs.has(name) : force === true;
      if (on) this._attrs.set(name, '');
      else this._attrs.delete(name);
      return on;
    }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    remove() {
      if (this.parentElement !== null) {
        this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
        this.parentElement = null;
      }
    }
    addEventListener(type, fn) {
      const list = this._listeners.get(type) ?? [];
      list.push(fn);
      this._listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type) ?? [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
    dispatchEvent(event) { this.dispatched.push(event); return true; }
    closest() { return null; }
    matches() { return false; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    getBoundingClientRect() { return { width: 0, height: 0, x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0 }; }
  }

  let currentTheme = theme;
  const themeListeners = [];

  const frame = new HTMLElement('div');
  frame.style.gridTemplateColumns = '1fr 0 0';
  frame.matches = () => false;
  const toggleButton = new HTMLElement('button');
  const sidebar = new HTMLElement('div');
  sidebar.querySelector = () => null;
  frame.querySelector = (selector) => {
    if (selector.includes('[data-sidebar-toggle]')) return nativeDrawer ? toggleButton : null;
    if (selector.includes('sidebarCol')) return sidebar;
    if (selector.includes('logoRow')) return null;
    return null;
  };

  const document = {
    documentElement: new HTMLElement('html'),
    body: new HTMLElement('body'),
    head: new HTMLElement('head'),
    _listeners: new Map(),
    createElement: (tag) => new HTMLElement(tag),
    getElementById(id) {
      const scan = (parent) => {
        for (const child of parent.children) {
          if (child.id === id) return child;
          const hit = scan(child);
          if (hit !== null) return hit;
        }
        return null;
      };
      return scan(this.head) ?? scan(this.body) ?? null;
    },
    querySelector(selector) {
      if (selector === '[data-pa-frame]') return frame;
      if (selector === '[data-sidebar-collapsed]') return frame.hasAttribute('data-sidebar-collapsed') ? frame : null;
      if (selector === "[class*='sidebarCol']") return sidebar;
      if (selector === '[aria-modal]') return null;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === '[aria-modal]') return modals;
      if (selector === '[data-pa-actions]') return [];
      return [];
    },
    addEventListener(type, fn) {
      const list = this._listeners.get(type) ?? [];
      list.push(fn);
      this._listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = this._listeners.get(type) ?? [];
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  const window = {
    matchMedia: () => ({
      matches: phone,
      addEventListener() {},
      removeEventListener() {},
    }),
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    performance: { now: () => 0 },
    history: { pushState() {}, back() {} },
    location: { href: 'http://localhost/' },
    innerWidth: 390,
    innerHeight: 844,
    visualViewport: undefined,
    setTimeout: () => 1,
    clearTimeout() {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    addEventListener() {},
    removeEventListener() {},
    getSelection: () => null,
    getComputedStyle: () => ({ display: 'block', flexDirection: 'row', overflowX: 'visible' }),
  };
  let registration = null;
  window.__ModuleLoader__ = { load(reg) { registration = reg; } };

  class MutationObserverStub {
    constructor(callback) { this.callback = callback; }
    observe() {}
    disconnect() {}
  }
  class KeyboardEventStub {
    constructor(type, init = {}) {
      this.type = type;
      Object.assign(this, init);
      this.defaultPrevented = false;
    }
    preventDefault() { this.defaultPrevented = true; }
  }
  const silentConsole = { log() {}, warn() {}, error() {} };
  if (bodyContentFont !== null) document.body.style.setProperty('--dsh-content-font-size', bodyContentFont);
  const windowWithStyle = window;
  windowWithStyle.getComputedStyle = (element) => ({
    display: 'block', flexDirection: 'row', overflowX: 'visible',
    getPropertyValue: (name) => {
      // only the body --dsh-content-font-size fallback is read through here in tests
      if (element === document.body && name === '--dsh-content-font-size') {
        return computedContentFont !== null ? computedContentFont : document.body.style.getPropertyValue(name);
      }
      return '';
    },
  });
  const sandbox = {
    window,
    document,
    Element,
    HTMLElement,
    MutationObserver: MutationObserverStub,
    KeyboardEvent: KeyboardEventStub,
    console: silentConsole,
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'lib/client.js' });
  assert.ok(registration !== null, 'module registers through __ModuleLoader__.load');
  const api = registration.factory();

  const toggled = { count: 0 };
  const ctx = {
    layout: { toggleSidebar() { toggled.count += 1; } },
    get(name) {
      if (name === 'theme') {
        if (themeFails) throw new Error('theme service not injected');
        return {
          getTheme: () => currentTheme,
        };
      }
      return undefined;
    },
    on(event, callback) {
      if (event === 'theme/change') themeListeners.push(callback);
      return () => {};
    },
  };
  api.apply(ctx);

  function makeComposerTarget() {
    const target = new HTMLElement('div');
    target.isContentEditable = true;
    target.closest = (selector) => {
      if (selector === '[data-composer-seat]') return target;
      if (selector === '[data-composer-input]') return target;
      return null;
    };
    return target;
  }
  function keydown(overrides = {}) {
    const target = makeComposerTarget();
    const event = {
      type: 'keydown', key: 'Enter', shiftKey: false, ctrlKey: false, metaKey: false, altKey: false,
      isComposing: false, keyCode: 13, target, defaultPrevented: false, prevented: false, stopped: false,
      preventDefault() { this.prevented = true; this.defaultPrevented = true; },
      stopPropagation() { this.stopped = true; },
      ...overrides,
    };
    if (overrides.target !== undefined) event.target = overrides.target;
    for (const fn of document._listeners.get('keydown') ?? []) fn(event);
    return { event, target };
  }

  return {
    api, window, document, frame, sidebar, ctx, toggled, keydown, makeComposerTarget, Element, HTMLElement, modals,
    setTheme(next) { currentTheme = next; for (const fn of themeListeners) fn(); },
    touch(type, props) {
      const event = { type, touches: [], changedTouches: [], timeStamp: 0, cancelable: true, target: new HTMLElement('div'), preventDefault() {}, ...props };
      for (const fn of document._listeners.get(type) ?? []) fn(event);
    },
  };
}

test('Enter: desktop width is not intercepted', () => {
  const h = createHarness({ phone: false });
  const { event, target } = h.keydown();
  assert.equal(event.prevented, false);
  assert.equal(event.stopped, false);
  assert.equal(target.dispatched.length, 0);
});

test('Enter: phone width intercepts plain Enter and dispatches synthetic Shift+Enter', () => {
  const h = createHarness({ phone: true });
  const { event, target } = h.keydown();
  assert.equal(event.prevented, true);
  assert.equal(event.stopped, true);
  assert.equal(target.dispatched.length, 1);
  const synthetic = target.dispatched[0];
  assert.equal(synthetic.type, 'keydown');
  assert.equal(synthetic.key, 'Enter');
  assert.equal(synthetic.shiftKey, true);
  assert.equal(synthetic.__paSynthetic, true);
});

test('Enter: event already handled by another layer is left alone', () => {
  const h = createHarness({ phone: true });
  const { event, target } = h.keydown({ defaultPrevented: true });
  assert.equal(event.prevented, false);
  assert.equal(target.dispatched.length, 0);
});

test('Enter: modifiers, IME composition and non-composer targets pass through on phone', () => {
  const h = createHarness({ phone: true });
  for (const [name, overrides] of [
    ['shift', { shiftKey: true }],
    ['ctrl', { ctrlKey: true }],
    ['composing', { isComposing: true }],
    ['keyCode229', { keyCode: 229 }],
    ['otherKey', { key: 'a' }],
  ]) {
    const { event, target } = h.keydown(overrides);
    assert.equal(event.prevented, false, name);
    assert.equal(target.dispatched.length, 0, name);
  }
});

test('fonts: 0.3 ThemeSnapshot.fontSizes.text is mirrored, with legacy fontSize fallback', () => {
  const h = createHarness({ phone: true, theme: { fontSizes: { text: 18 } } });
  const html = h.document.documentElement;
  assert.equal(html.style.getPropertyValue('--dsh-pa-content-base'), '18px');
  h.setTheme({ fontSizes: { text: 20 } });
  assert.equal(html.style.getPropertyValue('--dsh-pa-content-base'), '20px');
  h.setTheme({ fontSize: 16 });
  assert.equal(html.style.getPropertyValue('--dsh-pa-content-base'), '16px');
});

test('fonts: fallback to body --dsh-content-font-size when theme service is blocked', () => {
  const h = createHarness({ phone: true, themeFails: true, bodyContentFont: '17px' });
  assert.equal(h.document.documentElement.style.getPropertyValue('--dsh-pa-content-base'), '17px');
});

test('fonts: body inline --dsh-content-font-size wins over plugin-overridden computed value', () => {
  const h = createHarness({ phone: true, themeFails: true, bodyContentFont: '18px', computedContentFont: '15px' });
  assert.equal(h.document.documentElement.style.getPropertyValue('--dsh-pa-content-base'), '18px');
});

test('fonts: no theme service and no body variable keeps CSS fallback without throwing', () => {
  const h = createHarness({ phone: true, themeFails: true });
  assert.equal(h.document.documentElement.style.getPropertyValue('--dsh-pa-content-base'), '');
});

test('native drawer: 0.3 host is detected, legacy drawer CSS flag set, plugin scrim not installed', () => {
  const h = createHarness({ phone: true, nativeDrawer: true });
  const html = h.document.documentElement;
  assert.equal(html.hasAttribute('data-pa-native-drawer'), true);
  assert.equal(h.document.getElementById('dsh-mobile-adapt-scrim'), null);
  // legacy side controls are not installed on the native host
  assert.equal(h.document.getElementById('dsh-mobile-adapt-width'), null);
});

test('legacy host: no native drawer flag, plugin scrim still installed', () => {
  const h = createHarness({ phone: true, nativeDrawer: false });
  const html = h.document.documentElement;
  assert.equal(html.hasAttribute('data-pa-native-drawer'), false);
  assert.notEqual(h.document.getElementById('dsh-mobile-adapt-scrim'), null);
});

test('native drawer gesture calls official toggleSidebar without inline transform', () => {
  const h = createHarness({ phone: true, nativeDrawer: true });
  h.frame.setAttribute('data-sidebar-collapsed', '');
  const target = h.makeComposerTarget();
  target.closest = () => null;
  h.touch('touchstart', { touches: [{ clientX: 10, clientY: 300 }], target });
  h.touch('touchmove', { touches: [{ clientX: 100, clientY: 302 }] });
  assert.ok(!h.sidebar.style.transform, 'no inline transform on native drawer during move');
  h.touch('touchend', { touches: [], lastX: 100 });
  assert.equal(h.toggled.count, 1, 'toggleSidebar called after a qualifying swipe');
  assert.ok(!h.sidebar.style.transform, 'no inline transform left behind');
});

test('modal exclusion: sidebar aria-modal does not block the gesture, other dialogs still do', () => {
  function swipe(h) {
    h.frame.setAttribute('data-sidebar-collapsed', '');
    const target = h.makeComposerTarget();
    target.closest = () => null;
    h.touch('touchstart', { touches: [{ clientX: 10, clientY: 300 }], target });
    h.touch('touchmove', { touches: [{ clientX: 100, clientY: 302 }] });
    h.touch('touchend', { touches: [], lastX: 100 });
    return h.toggled.count;
  }
  const h1 = createHarness({ phone: true, nativeDrawer: true, modals: [] });
  const sidebarModal = new h1.Element();
  sidebarModal.closest = (selector) => (selector === '[data-shortcut-modal="sidebar"]' ? {} : null);
  h1.modals.push(sidebarModal);
  assert.equal(swipe(h1), 1, 'sidebar aria-modal is ignored by modal detection');

  const h2 = createHarness({ phone: true, nativeDrawer: true, modals: [] });
  const otherModal = new h2.Element();
  otherModal.closest = () => null;
  h2.modals.push(otherModal);
  assert.equal(swipe(h2), 0, 'a real dialog still blocks the gesture');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
