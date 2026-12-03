// ==UserScript==
// @name         聖甲之心｜TZ 程式總控
// @namespace    scarabheart
// @version      0.4.0
// @updateURL    https://scarabheart2.onrender.com/ScarabHeart-TZ-iPhone.meta.js
// @downloadURL  https://scarabheart2.onrender.com/ScarabHeart-TZ-iPhone.user.js
// @description  在 TZ 頁面開啟聖甲之心的程式授權與開關面板
// @match        https://tz6868.com/*
// @match        https://*.tz6868.com/*
// @match        https://gsb.ofalive99.net/*
// @match        https://gsa.ofalive99.net/*
// @run-at       document-end
// @noframes
// ==/UserScript==

(() => {
  'use strict';
  if (window.top !== window || document.getElementById('scarab-tz-controller')) return;

  const origin = 'https://scarabheart2.onrender.com';
  const host = document.createElement('div');
  host.id = 'scarab-tz-controller';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    :host{position:fixed;inset:0;z-index:2147483647;pointer-events:none}
    button{pointer-events:auto;cursor:pointer;font:inherit}
    #toggle{position:absolute;right:16px;bottom:max(22px,env(safe-area-inset-bottom));
      width:58px;height:58px;border-radius:50%;border:1px solid #e8bf6f;background:#18140f;
      color:#f3d28e;touch-action:none;box-shadow:0 4px 22px #0009;font:bold 25px system-ui}
    section{position:absolute;right:16px;bottom:max(92px,calc(env(safe-area-inset-bottom) + 75px));
      width:min(360px,calc(100vw - 32px));height:min(430px,calc(100dvh - 110px));
      pointer-events:auto;background:#151d2b;border:1px solid #766342;border-radius:14px;
      overflow:hidden;box-shadow:0 12px 35px #0008}
    iframe{display:block;width:100%;height:100%;border:0}
    #status{position:absolute;left:12px;right:12px;top:9px;color:#f5eee0;font:14px system-ui;
      background:#151d2b;margin:0;padding:8px}
    [hidden]{display:none!important}
  `;
  const panel = document.createElement('section');
  panel.id = 'panel';
  panel.hidden = true;
  panel.setAttribute('aria-label', '聖甲之心程式總控');
  const status = document.createElement('p');
  status.id = 'status';
  status.setAttribute('role', 'status');
  panel.append(status);

  const button = document.createElement('button');
  button.id = 'toggle';
  button.type = 'button';
  button.textContent = '聖';
  button.setAttribute('aria-label', '聖甲之心程式總控');
  button.setAttribute('aria-controls', panel.id);
  button.setAttribute('aria-expanded', 'false');

  let frame;
  let timeout;
  function open(value) {
    panel.hidden = !value;
    button.setAttribute('aria-expanded', String(value));
    if (!value) {
      clearTimeout(timeout);
      frame?.remove();
      frame = undefined;
      return;
    }
    if (frame) return;
    status.hidden = false;
    status.textContent = '正在載入程式總控…';
    frame = document.createElement('iframe');
    frame.title = '聖甲之心程式總控';
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    const game = /^gs[ab]\.ofalive99\.net$/i.test(location.hostname);
    frame.src = origin + '/tz-floating-control-test.html?embed=1&site=' +
      (game ? 'mt' : 'tz') + '&loaded=' + Date.now();
    panel.prepend(frame);
    timeout = setTimeout(() => {
      status.textContent = '總控頁無法載入。請關閉再開啟重試。';
      frame.remove();
      frame = undefined;
    }, 12000);
  }

  window.addEventListener('message', event => {
    if (event.origin !== origin || event.source !== frame?.contentWindow) return;
    if (event.data?.type !== 'scarab-floating-ready') return;
    clearTimeout(timeout);
    status.hidden = true;
  });
  button.addEventListener('click', () => {
    if (!frame) status.hidden = false;
    open(panel.hidden);
  });
  const positionKey = 'scarab-tz-float-position-v1';
  let drag;
  let suppressClick = false;

  function place(top) {
    const max = Math.max(8, window.innerHeight - button.offsetHeight - 8);
    const y = Math.min(max, Math.max(8, top));
    button.style.top = y + 'px';
    button.style.bottom = 'auto';
  }
  function restorePosition() {
    try {
      const saved = localStorage.getItem(positionKey);
      if (saved !== null && Number.isFinite(Number(saved))) place(Number(saved));
    } catch {}
  }
  button.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    drag = {id:event.pointerId, start:event.clientY, top:button.getBoundingClientRect().top, moved:false};
    button.setPointerCapture(event.pointerId);
  });
  button.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const distance = event.clientY - drag.start;
    if (!drag.moved && Math.abs(distance) < 6) return;
    drag.moved = true;
    place(drag.top + distance);
  });
  function finishDrag(event) {
    if (drag?.id !== event.pointerId) return;
    if (drag.moved) {
      suppressClick = true;
      try { localStorage.setItem(positionKey, String(button.getBoundingClientRect().top)); } catch {}
    }
    drag = undefined;
  }
  button.addEventListener('pointerup', finishDrag);
  button.addEventListener('pointercancel', finishDrag);
  button.addEventListener('click', event => {
    if (!suppressClick || event.detail === 0) return;
    event.stopImmediatePropagation();
    suppressClick = false;
  }, true);
  window.addEventListener('resize', restorePosition);
  shadow.append(style, panel, button);
  (document.body || document.documentElement).append(host);
  restorePosition();
})();
