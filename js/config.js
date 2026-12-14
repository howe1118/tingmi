// 網站設定
// sheetApi：Google 試算表後台的「網頁應用程式網址」（https://script.google.com/macros/s/……/exec）。
// 留空時，網站使用 site/data/products.js 的商品資料，訂單送到本機預覽伺服器（手機預覽.bat）。
window.TINGMI_CONFIG = {
  liveUrl: 'https://tingmi-tiktok.vercel.app/',
  // 專屬連結代號：tingmi.tw/?by=代號 → 試算表「負責人」欄要填的名字
  staff: { tingting: '庭庭', zz: 'ㄗㄗ' },
  // 直播區「回到直播間」：從誰的專屬連結進來就回誰的 TikTok 直播間（沒在直播時 TikTok 會停在主頁）
  staffLive: { tingting: 'https://www.tiktok.com/@tingmi__attract/live', zz: 'https://www.tiktok.com/@tingmi__tt/live' },
  sheetApi: 'https://script.google.com/macros/s/AKfycbyo0WOsGJ9LsiwN-aj2yLBGFOfctWJ24yPHJVpMZXEqPsAdka-61UCBEBR5XhI61SoP/exec'
};
