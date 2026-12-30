'use strict';
(()=>{
 const open=document.getElementById('dashboardSetupOpen'),dialog=document.getElementById('dashboardSetupDialog');
 if(!open||!dialog)return;
 const tabs=[...dialog.querySelectorAll('[data-setup-browser]')],panels=[...dialog.querySelectorAll('[data-setup-panel]')];
 function select(browser){for(const tab of tabs){const selected=tab.dataset.setupBrowser===browser;tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;}for(const panel of panels)panel.hidden=panel.dataset.setupPanel!==browser;}
 const ua=navigator.userAgent;select(/iPhone|iPad|iPod/i.test(ua)?'safari':/SamsungBrowser/i.test(ua)?'samsung':/Android/i.test(ua)?'chrome':'samsung');
 for(const tab of tabs){
  tab.addEventListener('click',()=>select(tab.dataset.setupBrowser));
  tab.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const index=tabs.indexOf(tab),next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;select(tabs[next].dataset.setupBrowser);tabs[next].focus();});
 }
 open.addEventListener('click',()=>{if(dialog.open)return;dialog.showModal();document.documentElement.classList.add('dashboard-setup-open');});
 dialog.addEventListener('close',()=>{document.documentElement.classList.remove('dashboard-setup-open');open.focus({preventScroll:true});});
 dialog.addEventListener('click',event=>{if(event.target!==dialog)return;const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();});
})();
