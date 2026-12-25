/* 只用來在 Android 上顯示通知，不快取任何內容 */
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(l=>l[0]?l[0].focus():clients.openWindow('./')));});
