'use strict';
(() => {
  const nav = document.querySelector('.tab-menu');
  const row = nav.querySelector('.dashboard-nav-top');
  const side = document.getElementById('dashboardSidebar');
  const toggle = document.getElementById('sidebarToggle');
  const close = document.getElementById('sidebarClose');
  const small = matchMedia('(max-width: 960px)');
  const groups = [...side.querySelectorAll('[data-nav-submenu]')];
  const saved = 'dashboard-menu-groups-v1';
  const remembered = {};
  let previous;
  try { previous = JSON.parse(localStorage.getItem(saved)); } catch {}
  for (const menu of groups) {
    const key = menu.dataset.navSubmenu;
    const tabs = [...menu.querySelectorAll('[data-tab]')].map(button => button.dataset.tab);
    remembered[key] = tabs.includes(previous?.[key]) ? previous[key] : tabs[0];
  }

  // Keep the original controls and listeners. In "전체" they belong to their own panels.
  const sections = new Map();
  for (const items of document.querySelectorAll('.main .market-subtabs, .main .report-section-tabs')) {
    const key = items.closest('[data-tab-panel]').dataset.tabPanel;
    const slot = document.createComment('submenu ' + key);
    items.before(slot);
    sections.set(key, {items, slot});
    const parent = row.querySelector('[data-tab="' + key + '"]');
    if (parent) parent.setAttribute('aria-controls', side.id);
  }
  let parent, section;
  function dock(tab) {
    const next = sections.get(tab);
    if (section === next) return;
    if (section) {
      section.slot.after(section.items);
      section.items.removeAttribute('aria-orientation');
    }
    section = next;
    if (!section) return;
    if (tab === 'market') side.querySelector('[data-tab="market"]').after(section.items);
    else side.append(section.items);
    if (section.items.getAttribute('role') === 'tablist') section.items.setAttribute('aria-orientation', 'vertical');
  }
  function display(open) {
    const visible = !!parent && (!small.matches || open);
    side.hidden = !visible;
    nav.classList.toggle('sidebar-open', visible);
    toggle.setAttribute('aria-expanded', String(visible));
    toggle.setAttribute('aria-label', visible ? '하위 메뉴 닫기' : '하위 메뉴 열기');
    row.querySelectorAll('[aria-controls]').forEach(b => b.setAttribute('aria-expanded', String(b === parent && visible)));
  }
  function focusItem() {
    const items = [...side.querySelectorAll('button.active')];
    const selected = items.at(-1);
    selected?.focus({preventScroll: true});
    if (selected && side.scrollHeight > side.clientHeight) side.scrollTop = selected.offsetTop - 60;
  }
  function dismiss() {
    display(false);
    parent?.focus({preventScroll: true});
  }
  function sync(tab) {
    const child = side.querySelector('.tab-btn.active');
    const menu = child?.closest('[data-nav-submenu]');
    const group = menu?.dataset.navSubmenu;
    const current = group ? row.querySelector('[data-nav-group="' + group + '"]') : row.querySelector('.tab-btn.active');
    for (const button of row.querySelectorAll('[data-nav-group]')) button.classList.toggle('active', button === current);
    for (const item of groups) item.hidden = item !== menu;
    for (const button of nav.querySelectorAll('.tab-btn')) button.setAttribute('aria-pressed', String(button.classList.contains('active')));
    if (group) {
      remembered[group] = tab;
      try { localStorage.setItem(saved, JSON.stringify(remembered)); } catch {}
    }
    dock(tab);
    parent = menu || section ? current : null;
    nav.classList.toggle('has-sidebar', !!parent);
    document.getElementById('sidebarName').textContent = parent?.textContent.replace(/[\[\]]/g, '') || '';
    display(false);
    if (current && row.scrollWidth > row.clientWidth) {
      const a = current.getBoundingClientRect(), b = row.getBoundingClientRect();
      if (a.left < b.left) row.scrollLeft -= b.left - a.left;
      else if (a.right > b.right) row.scrollLeft += a.right - b.right;
    }
  }
  row.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.navGroup) showDashboardTab(remembered[button.dataset.navGroup]);
    if (button.classList.contains('active')) window.scrollTo(0, 0);
    if (button === parent) {
      display(true);
      if (small.matches) focusItem();
    }
  });
  row.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' || !event.target.hasAttribute('aria-controls')) return;
    event.preventDefault();
    event.target.click();
    if (event.target === parent) focusItem();
  });
  toggle.addEventListener('click', () => {
    if (!side.hidden) return dismiss();
    display(true);
    focusItem();
  });
  nav.querySelector('.sidebar-shade').addEventListener('click', dismiss);
  side.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button !== close) window.scrollTo(0, 0);
    if (button.hasAttribute('data-cta-market')) {
      // A hash-only change keeps the iframe's previous scroll position.
      document.getElementById('cta-trend-panel').contentDocument?.scrollingElement?.scrollTo(0, 0);
    }
    if (button.classList.contains('report-section-btn')) {
      section.items.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    }
    if (small.matches) dismiss();
  });
  side.addEventListener('keydown', event => {
    if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    const buttons = [...side.querySelectorAll('button')].filter(b => b !== close && b.getClientRects().length);
    if (!buttons.length) return;
    event.preventDefault();
    const step = ['ArrowRight','ArrowDown'].includes(event.key) ? 1 : -1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (buttons.indexOf(event.target) + step + buttons.length) % buttons.length;
    buttons[next].focus();
  });
  nav.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !side.hidden) { event.preventDefault(); dismiss(); }
  });
  document.addEventListener('focusin', event => {
    if (small.matches && !side.hidden && !nav.contains(event.target)) display(false);
  });
  small.addEventListener('change', () => {
    if (side.contains(document.activeElement)) parent?.focus({preventScroll: true});
    display(false);
  });
  // The top row wraps on tablets and after web fonts load.
  const header = document.querySelector('body > header');
  const measure = () => document.documentElement.style.setProperty('--dashboard-top', (header.offsetHeight + nav.offsetHeight) + 'px');
  const observer = new ResizeObserver(measure);
  observer.observe(nav);
  observer.observe(header);
  measure();
  window.DashboardNavigation = Object.freeze({sync});
  sync(nav.querySelector('.tab-btn.active')?.dataset.tab || 'all');
})();
