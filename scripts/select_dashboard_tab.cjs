// Use normal navigation controls; also supports older dashboards without groups.
module.exports=async function selectDashboardTab(page,tab){
 const button=page.locator(`.tab-btn[data-tab="${tab}"]`);
 if(!await button.isVisible()){
  const group=await button.evaluate(el=>el.closest('[data-nav-submenu]')?.dataset.navSubmenu);
  if(group)await page.locator(`[data-nav-group="${group}"]`).press('Enter');
 }
 await button.press('Enter');
 const close=page.locator('#sidebarClose');
 if(await close.isVisible())await close.press('Enter');
};

// Nested section tabs are docked in a dismissible sidebar on narrow screens.
module.exports.subtab=async function selectSubtab(page,selector){
 const button=page.locator(selector);
 if(!await button.isVisible() && await page.locator('#sidebarToggle').isVisible()){
  await page.locator('#sidebarToggle').press('Enter');
 }
 await button.click();
};
