'use strict';
(() => {
  const token = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  try {
    if (!/^[\w-]{43}$/.test(token)) throw new Error();
    sessionStorage.setItem('swing.pending', token);
    location.replace('../#trades');
  } catch {
    document.querySelector('p').textContent = '연결하지 못했습니다. 브라우저의 사이트 저장 권한과 전용 바로가기를 확인해 주세요.';
  }
})();
