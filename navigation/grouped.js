'use strict';
(()=>{
 const groups={stocks:['korea','global','etf'],market:['market','supply'],live:['flow-integrated','program-live','investor-live','cvd-live']};
 const key='dashboard-menu-groups-v1',remembered={stocks:'korea',market:'market',live:'flow-integrated'};
 try{const saved=JSON.parse(localStorage.getItem(key)||'{}');for(const [group,tabs] of Object.entries(groups))if(tabs.includes(saved?.[group]))remembered[group]=saved[group];}catch{}
 const buttons=[...document.querySelectorAll('[data-nav-group]')],menus=[...document.querySelectorAll('[data-nav-submenu]')];
 if(buttons.length!==3||menus.length!==3)return;
 function sync(tab){
  const group=Object.keys(groups).find(name=>groups[name].includes(tab));
  for(const button of buttons){const active=button.dataset.navGroup===group;button.classList.toggle('active',active);button.setAttribute('aria-expanded',String(active));}
  for(const menu of menus)menu.hidden=menu.dataset.navSubmenu!==group;
  document.querySelectorAll('.tab-btn').forEach(button=>button.setAttribute('aria-pressed',String(button.classList.contains('active'))));
  if(group){remembered[group]=tab;try{localStorage.setItem(key,JSON.stringify(remembered));}catch{}}
  const active=group?buttons.find(button=>button.dataset.navGroup===group):document.querySelector('.dashboard-nav-top .tab-btn.active');
  const row=document.querySelector('.dashboard-nav-top');
  if(active&&row&&row.scrollWidth>row.clientWidth){const a=active.getBoundingClientRect(),b=row.getBoundingClientRect();if(a.left<b.left)row.scrollLeft-=b.left-a.left;else if(a.right>b.right)row.scrollLeft+=a.right-b.right;}
 }
 for(const button of buttons){
  button.addEventListener('click',()=>showDashboardTab(remembered[button.dataset.navGroup]));
  button.addEventListener('keydown',event=>{if(event.key!=='ArrowDown')return;event.preventDefault();button.click();document.querySelector(`#${button.getAttribute('aria-controls')} .tab-btn.active`)?.focus();});
 }
 for(const menu of menus)menu.addEventListener('keydown',event=>{
  const items=[...menu.querySelectorAll('.tab-btn')],index=items.indexOf(event.target);if(index<0)return;
  if(event.key==='Escape'){event.preventDefault();buttons.find(button=>button.dataset.navGroup===menu.dataset.navSubmenu)?.focus();return;}
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();
  const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowRight'?1:-1)+items.length)%items.length;items[next].focus();
 });
 window.DashboardNavigation=Object.freeze({sync});
 sync(document.querySelector('.tab-btn.active')?.dataset.tab||'all');
})();
