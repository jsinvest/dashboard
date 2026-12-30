'use strict';
(() => {
  const row = document.querySelector('.dashboard-nav-top');
  const byId = id => document.getElementById('menuOrder' + id);
  const open = byId('Open'), dialog = byId('Dialog'), list = byId('List');
  const moves = byId('Moves'), status = byId('Status'), notice = byId('Notice');
  if (!row || !dialog || !open) return;

  const mobile = matchMedia('(max-width: 960px)');
  const key = 'dashboard-mobile-menu-order-v1';
  const idOf = b => b.dataset.navGroup || b.dataset.tab;
  const buttons = new Map([...row.children].map(b => [idOf(b), b]));
  const defaults = [...buttons.keys()];
  const label = id => buttons.get(id).textContent.replace(/[\[\]]/g, '').trim();
  let order = defaults.slice(), selected, storageOK = true, hideTimer;
  try {
    const stored = JSON.parse(localStorage.getItem(key) || '[]');
    // Ignore retired/duplicate keys and expose newly published entries too.
    if (Array.isArray(stored)) order = [...new Set([...stored.filter(id => buttons.has(id)), ...defaults])];
  } catch (error) {
    storageOK = error instanceof SyntaxError;
  }

  function arrange(ids) {
    // Preserve the dashboard's original nodes, listeners, locks and keyboard order.
    ids.forEach((id, i) => {
      const button = buttons.get(id);
      if (button !== row.children[i]) row.insertBefore(button, row.children[i]);
    });
  }
  function save(reset = false) {
    try {
      if (reset) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(order));
      storageOK = true;
    } catch { storageOK = false; }
  }
  function announce(text, duration = 0) {
    clearTimeout(hideTimer);
    notice.textContent = text;
    notice.hidden = !text;
    if (duration) hideTimer = setTimeout(() => { notice.hidden = true; }, duration);
  }
  const unavailable = '저장 공간을 사용할 수 없어 현재 화면에만 적용됩니다.';
  const choices = new Map(defaults.map(id => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label(id);
    b.addEventListener('click', () => { selected = id; render(); });
    return [id, b];
  }));
  function render(message = '') {
    order.forEach((id, index) => {
      const b = choices.get(id);
      if (list.children[index] !== b) list.insertBefore(b, list.children[index] || null);
      b.dataset.position = index + 1;
      b.setAttribute('aria-label', (index + 1) + '번째 ' + label(id));
      b.setAttribute('aria-pressed', String(id === selected));
    });
    const i = order.indexOf(selected);
    for (const b of moves.children) {
      b.disabled = ['first','prev'].includes(b.dataset.move) ? i === 0 : i === order.length - 1;
    }
    status.textContent = (message || label(selected) + ' · ' + (i + 1) + '번째') +
      (storageOK ? ' · 이 브라우저에 자동 저장됩니다.' : ' · ' + unavailable);
  }
  function edit(id) {
    selected = id;
    render();
    document.documentElement.classList.add('menu-order-open');
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  open.addEventListener('click', () => edit(idOf(row.querySelector('.active') || row.firstElementChild)));
  moves.addEventListener('click', e => {
    const action = e.target.dataset.move;
    if (!action) return;
    const from = order.indexOf(selected);
    const to = {first:0, prev:from - 1, next:from + 1, last:order.length - 1}[action];
    if (to < 0 || to >= order.length) return;
    order.splice(from, 1);
    order.splice(to, 0, selected);
    arrange(order);
    save();
    render();
    choices.get(selected).scrollIntoView({block:'nearest'});
  });
  byId('Reset').addEventListener('click', () => {
    order = defaults.slice();
    arrange(order);
    save(true);
    selected = order[0];
    render('기본 순서로 복원했습니다');
  });
  byId('Done').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    document.documentElement.classList.remove('menu-order-open');
    row.scrollLeft = 0;
    if (mobile.matches) open.focus({preventScroll:true});
  });

  // Leave normal swipes to the browser. Take over only after a stationary hold.
  let drag, blockClick = false;
  function start(point, button, mouse) {
    if (!mobile.matches || !button || drag || dialog.open) return;
    blockClick = false;
    const state = drag = {button, mouse, x:point.clientX, y:point.clientY, startScroll:row.scrollLeft};
    state.timer = setTimeout(() => {
      if (Math.abs(row.scrollLeft - state.startScroll) > 5) return cancel();
      const r = button.getBoundingClientRect();
      state.grab = state.x - r.left;
      state.active = true;
      blockClick = true;
      row.classList.add('reordering');
      button.classList.add('menu-lift');
      announce('좌우로 끌어서 이동 · 손을 떼면 순서 편집');
    }, 450);
  }
  function move(point, event) {
    if (!drag) return;
    const distance = Math.hypot(point.clientX - drag.x, point.clientY - drag.y);
    if (!drag.active) {
      if (distance > 8) cancel();
      return;
    }
    if (event.cancelable) event.preventDefault();
    if (!drag.moving && Math.abs(point.clientX - drag.x) < 5) return;
    drag.x = point.clientX;
    if (!drag.moving) {
      drag.moving = true;
      tick();
    }
  }
  function tick() {
    const {button, x, grab} = drag;
    const bounds = row.getBoundingClientRect();
    const edge = Math.min(36, bounds.width / 5);
    const speed = Math.max(-1, Math.min(1, x < bounds.left + edge ?
      (x - bounds.left - edge) / edge : Math.max(0, x - bounds.right + edge) / edge));
    if (speed) row.scrollLeft += speed * 10;
    const width = button.offsetWidth;
    const center = x - grab + width / 2;
    // Move only siblings while the finger is down so the touch target stays attached.
    const mid = b => b.getBoundingClientRect().left + b.offsetWidth / 2;
    while (button.previousElementSibling && center < mid(button.previousElementSibling))
      row.insertBefore(button.previousElementSibling, button.nextSibling);
    while (button.nextElementSibling && center > mid(button.nextElementSibling))
      row.insertBefore(button.nextElementSibling, button);
    const left = Math.max(bounds.left, Math.min(bounds.right - width, x - grab));
    button.style.transform = 'translateX(' + (left - bounds.left - button.offsetLeft + row.scrollLeft) + 'px)';
    const position = [...row.children].indexOf(button) + 1;
    if (position !== drag.position) {
      drag.position = position;
      announce(label(idOf(button)) + ' · ' + position + '번째');
    }
    drag.frame = requestAnimationFrame(tick);
  }
  function finish(cancelled, event) {
    if (!drag) return;
    const state = drag;
    drag = null;
    clearTimeout(state.timer);
    if (!state.active) return;
    if (event?.cancelable) event.preventDefault();
    cancelAnimationFrame(state.frame);
    const button = state.button;
    button.classList.remove('menu-lift');
    button.style.removeProperty('transform');
    row.classList.remove('reordering');
    announce('');
    if (cancelled) {
      arrange(order);
      row.scrollLeft = state.startScroll;
    } else if (state.moving) {
      order = [...row.children].map(idOf);
      button.scrollIntoView({block:'nearest', inline:'nearest'});
      save();
      announce(storageOK ? label(idOf(button)) + ' · ' + (order.indexOf(idOf(button)) + 1) + '번째로 저장했습니다.' : unavailable, 1800);
    } else {
      edit(idOf(button));
    }
  }
  function cancel() { finish(true); }
  row.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return cancel();
    start(e.touches[0], e.target.closest('button'), false);
  }, {passive:true});
  row.addEventListener('touchmove', e => {
    if (e.touches.length !== 1) return cancel();
    if (!drag?.mouse) move(e.touches[0], e);
  }, {passive:false});
  row.addEventListener('touchend', e => { if (!drag?.mouse) finish(false, e); }, {passive:false});
  row.addEventListener('touchcancel', cancel);
  row.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button === 0) start(e, e.target.closest('button'), true);
  });
  window.addEventListener('pointermove', e => { if (drag?.mouse) move(e, e); });
  window.addEventListener('pointerup', e => { if (drag?.mouse) finish(false, e); });
  window.addEventListener('pointercancel', () => { if (drag?.mouse) cancel(); });
  row.addEventListener('contextmenu', e => { if (mobile.matches && (drag || blockClick)) e.preventDefault(); });
  row.addEventListener('click', e => {
    if (blockClick && e.detail) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  window.addEventListener('blur', cancel);
  window.addEventListener('pagehide', cancel);
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && drag) cancel(); });
  function resize() {
    cancel();
    if (dialog.open) dialog.close();
    open.hidden = !mobile.matches;
    arrange(mobile.matches ? order : defaults);
    row.scrollLeft = 0;
    if (location.hash) row.querySelector('.active')?.scrollIntoView({block:'nearest', inline:'nearest'});
  }
  mobile.addEventListener('change', resize);
  resize();
})();
