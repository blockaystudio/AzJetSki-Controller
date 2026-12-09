// Public shell only. Customer records, images, signatures and API responses are
// never put into Cache Storage. The employee app requires a live authenticated
// server for all reads and accepted writes.
const CACHE='employee-static-v3';
const STATIC=['/employee-app.js','/employee-device-guard.js','/shop-navigation.js','/shop-navigation.css','/camera-capture.js','/service-test-options.js','/evidence-queues.js','/employee-app.css','/styles.css','/brand-logo.png','/employee.webmanifest','/intake-ui.js','/shared-ui.js','/vehicle-fields.js'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(STATIC))));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('employee-static-')&&key!==CACHE).map(key=>caches.delete(key))))));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==self.location.origin||!STATIC.includes(url.pathname)||url.search)return;
  event.respondWith(fetch(event.request).catch(()=>caches.match(url.pathname).then(response=>response||Response.error())));
});

