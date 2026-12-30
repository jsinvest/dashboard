// Use normal navigation controls; also supports older dashboards without groups.
module.exports=async function selectDashboardTab(page,tab){
 const button=page.locator(`.tab-btn[data-tab="${tab}"]`);
 if(!await button.isVisible()){
  const group=await button.evaluate(el=>el.closest('[data-nav-submenu]')?.dataset.navSubmenu);
  if(group)await page.locator(`[data-nav-group="${group}"]`).press('Enter');
 }
 await button.press('Enter');
};
