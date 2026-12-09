// Shared-browser privacy guard. Signals prompt a fresh server check; they are
// not authority. Records, IDs, tokens and session fingerprints are never broadcast.
const CHANNEL='az-employee-device-v1';
const STORAGE_KEY='az.employee.device.signal.v1';
const OVERLAY_ID='employee-device-access-guard';
const isBrowser=typeof window!=='undefined'&&typeof document!=='undefined';
const customerMode=isBrowser&&location.pathname==='/employee-signing.html';
const signInEntry=isBrowser&&location.pathname==='/employee.html';
let channel=null,lastSignal=null,expectedIdentity=null,checking=null,activeAbort=null;
let generation=0,permanentlyLocked=false,retired=false,started=false,startupFailed=false,everVerified=false;
let overlay=null,overlayTitle=null,overlayMessage=null,retryButton=null,originalTitle='Employee workspace',lockMessage='';
let shopRole = '';
export function verifiedShopRole(){
 return !customerMode && !permanentlyLocked && !retired && !startupFailed ? shopRole : '';
}
const nativeFetch=isBrowser?window.fetch.bind(window):null;

export function employeeDeviceSignalAllowed(value){
 return !!value&&typeof value==='object'&&value.version===1&&['lock','auth'].includes(value.kind)&&typeof value.epoch==='string'&&value.epoch.length>0&&value.epoch.length<120&&Object.keys(value).every(key=>['version','kind','epoch'].includes(key));
}
function publish(kind){
 if(!isBrowser)return;
 const signal={version:1,kind,epoch:Date.now()+':'+crypto.randomUUID()};
 lastSignal=signal.epoch;
 try{channel?.postMessage(signal);}catch{}
 try{localStorage.setItem(STORAGE_KEY,JSON.stringify(signal));}catch{}
}
// Only call after the server accepts a real handoff or password authentication.
export function announceEmployeeDeviceLock(){publish('lock');}
export function announceEmployeeAuthChange(){publish('auth');}

function ensureOverlay(){
 if(overlay?.isConnected)return;
 if(!document.getElementById('employee-device-access-style')){
  const style=document.createElement('style');style.id='employee-device-access-style';
  style.textContent='html[data-employee-access-covered] body>:not(#'+OVERLAY_ID+'){display:none!important}#'+OVERLAY_ID+'{position:fixed!important;inset:0!important;z-index:2147483647!important;display:flex!important;align-items:center!important;justify-content:center!important;background:#0b1018!important;color:#eef4ff!important;padding:24px!important;font:16px/1.5 system-ui,sans-serif!important;overflow:auto!important}#'+OVERLAY_ID+'[hidden]{display:none!important}#'+OVERLAY_ID+' .guard-card{max-width:520px;width:100%;background:#121a26;border:1px solid #33465e;border-radius:16px;padding:28px}#'+OVERLAY_ID+' h1{font-size:24px;line-height:1.25;margin:0 0 16px}#'+OVERLAY_ID+' p{margin:0 0 18px}#'+OVERLAY_ID+' a,#'+OVERLAY_ID+' button{display:inline-block;box-sizing:border-box;min-height:46px;margin:6px 8px 0 0;padding:11px 16px;border:1px solid #79f28d;border-radius:9px;background:#79f28d;color:#07140b;text-decoration:none;font:700 15px/1.4 system-ui,sans-serif;cursor:pointer}#'+OVERLAY_ID+' button[hidden]{display:none!important}';
  document.head.append(style);
 }
 overlay=document.createElement('section');overlay.id=OVERLAY_ID;overlay.hidden=true;overlay.setAttribute('role','alertdialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-labelledby','employee-device-access-title');
 const card=document.createElement('div');card.className='guard-card';
 overlayTitle=document.createElement('h1');overlayTitle.id='employee-device-access-title';
 overlayMessage=document.createElement('p');overlayMessage.setAttribute('role','status');
 const recovery=document.createElement('p');recovery.textContent='Pending drafts and queued photos remain on this device for the same employee. Changes need server confirmation.';
 const signin=document.createElement('a');signin.href='/employee.html';signin.textContent='Employee password sign-in';
 retryButton=document.createElement('button');retryButton.type='button';
 card.append(overlayTitle,overlayMessage,recovery,signin,retryButton);overlay.append(card);document.body.append(overlay);
}
function cover(message='Checking the current employee session…',state='checking'){
 ensureOverlay();
 if(retired){state='retired';message='This page was closed securely. Reload or open employee sign-in to continue.';}
 else if(permanentlyLocked){state='locked';message=lockMessage;}
 else if(startupFailed){state='unavailable';message='The interface could not finish loading. Keep the server window open and reload this page. Saved records and device drafts have not been reset.';}
 document.documentElement.setAttribute('data-employee-access-covered','');
 document.documentElement.setAttribute('data-employee-access-state',state);
 overlay.hidden=false;
 overlayTitle.textContent=state==='checking'?'Checking employee access':state==='locked'?'Employee password sign-in required':state==='retired'?'Reopening employee workspace':'Employee access needs attention';
 overlayMessage.textContent=message;
 retryButton.hidden=permanentlyLocked||retired;
 retryButton.textContent=startupFailed?'Reload page':'Retry access check';
 retryButton.onclick=startupFailed?()=>location.reload():()=>verifyAccess({restart:true});
 document.title='Employee workspace';
}
function uncover(){
 if(permanentlyLocked||retired||startupFailed)return;
 if(document.visibilityState==='hidden'){cover('Staff view hidden. Access will be checked when this tab returns.');return;}
 document.documentElement.removeAttribute('data-employee-access-covered');
 document.documentElement.setAttribute('data-employee-access-state','verified');everVerified=true;
 if(overlay)overlay.hidden=true;
 document.title=originalTitle;
}
function invalidateCheck(){
 generation++;activeAbort?.abort();activeAbort=null;checking=null;
}
function scrub(){
 for(const child of [...document.body.children])if(child!==overlay)child.remove();
 document.dispatchEvent(new CustomEvent('employee-device-locked'));
}
function lock(message){
 if(retired)return;
 lockMessage=message||'This device entered private customer signing. Employee password sign-in is required to return.';
 permanentlyLocked=true;invalidateCheck();cover();scrub();document.title='Employee access locked';
}
function identity(data){
 const user=data.user;
 if(!Number.isSafeInteger(Number(user?.id))||Number(user.id)<=0)return null;
 const marker=data.employeeAccess?.sessionFingerprint;
 if(data.employeeApp===true&&(!data.employeeAccess||typeof marker!=='string'||!/^[a-f0-9]{64}$/.test(marker)))throw Error('Restart the updated shop server, then retry access.');
 return Number(user.id)+':'+String(user.role||'')+':'+(marker||'legacy-session');
}
// An authenticated app response may have been sent before a handoff or a
// concurrent password change. Record its continuity identity and cover before
// the app builds staff DOM; only a fresh server verification can uncover it.
export function acceptEmployeeBootstrapAccess(data){
 if(!isBrowser)return true;
 if(customerMode||permanentlyLocked||retired||startupFailed)return false;
 let current;
 try{current=identity(data);}catch{cover('Restart the updated shop server, then retry access.','unavailable');return false;}
 if(!current||data.employeeAccess?.kioskLocked)return false;
 if(expectedIdentity&&expectedIdentity!==current){lock('The employee session changed. Sign in with your password before viewing staff records.');return false;}
 expectedIdentity=current;
 verifyAccess({restart:true});
 return true;
}
async function verifyAccess({restart=false}={}){
 if(customerMode||permanentlyLocked||retired||startupFailed)return;
 cover();
 if(restart)invalidateCheck();
 if(checking)return checking;
 const check=++generation,controller=new AbortController();activeAbort=controller;
 checking=(async()=>{
  const timer=setTimeout(()=>controller.abort(),8000);
  try{
   const response=await nativeFetch('/api/me',{credentials:'same-origin',cache:'no-store',signal:controller.signal});
   if(!response.ok)throw Error('The access check did not succeed.');
   const data=await response.json();
   if(check!==generation||permanentlyLocked||retired||startupFailed)return;
   const current=identity(data),kiosk=data.employeeAccess?.kioskLocked===true;
   // A fresh canonical sign-in page has no staff DOM to restore. It must remain
   // usable while kiosk is set, so the employee can enter a password.
   if(kiosk&&!(signInEntry&&expectedIdentity===null&&!current)){
    lock();return;
   }
   if(expectedIdentity&&current!==expectedIdentity){
    lock('The employee session changed or ended. Sign in with your password before viewing staff records.');return;
   }
   expectedIdentity=current;
   shopRole=current && !kiosk ? String(data.user.role) : '';
   const launcherIdentity=document.getElementById('shop-desktop-identity');
   if(launcherIdentity){
    const name=shopRole ? String(data.user.displayName||data.user.username||'').trim() : '';
    launcherIdentity.textContent=name ? 'Signed in as '+name : '';
    launcherIdentity.hidden=!name;
   }
   document.dispatchEvent(new Event('employee-shop-role'));
   uncover();
  }catch(error){
   if(check===generation&&!permanentlyLocked&&!retired&&!startupFailed){
    cover(error.message==='Restart the updated shop server, then retry access.'?error.message:'Cannot verify employee access. Keep the shop server window open, reconnect and retry. Pending drafts have not been deleted.','unavailable');
   }
  }finally{
   clearTimeout(timer);
   if(check===generation){checking=null;activeAbort=null;}
  }
 })();
 return checking;
}
function receive(signal){
 if(!employeeDeviceSignalAllowed(signal)||signal.epoch===lastSignal)return;lastSignal=signal.epoch;
 if(customerMode){window.dispatchEvent(new CustomEvent('employee-device-session-ended'));return;}
 if(retired||permanentlyLocked)return;
 // A restored/expired signing tab or delayed auth event must not delete a
 // currently authorized staff page. Cover now; ask the server before deciding.
 verifyAccess({restart:true});
}
function start(){
 if(started||!isBrowser)return;started=true;
 try{channel=new BroadcastChannel(CHANNEL);channel.onmessage=event=>receive(event.data);}catch{}
 window.addEventListener('storage',event=>{if(event.key!==STORAGE_KEY||!event.newValue)return;try{receive(JSON.parse(event.newValue));}catch{}});
 // Loading a signing URL is not a new handoff. The server checks its capability.
 // The accepted handoff already published the signal before navigating here.
 if(customerMode)return;
 originalTitle=document.title||originalTitle;
 cover();verifyAccess();
 document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden'){cover('Staff view hidden. Access will be checked when this tab returns.');return;}
  verifyAccess();
 });
 window.addEventListener('focus',()=>{if(permanentlyLocked||retired)cover();else verifyAccess();});
 window.addEventListener('online',()=>verifyAccess({restart:true}));
 window.addEventListener('pagehide',()=>{
  retired=true;invalidateCheck();cover();scrub();
 });
 window.addEventListener('pageshow',event=>{
  if(event.persisted||retired){retired=true;invalidateCheck();cover();location.reload();}
 });
 document.addEventListener('employee-page-startup-failed',event=>{
  if(retired||permanentlyLocked||(everVerified&&!event.detail?.scriptFailure))return;
  startupFailed=true;invalidateCheck();cover();
 });
 window.fetch=async(input,options={})=>{
  const response=await nativeFetch(input,options);
  try{
   const url=new URL(typeof input==='string'||input instanceof URL?String(input):input.url,location.href);
   const method=String(options.method||input?.method||'GET').toUpperCase();
   if(url.origin===location.origin&&method==='POST'&&['/api/login','/api/logout'].includes(url.pathname)&&response.ok){
    announceEmployeeAuthChange();
    if(!retired){
     if(url.pathname==='/api/logout'){
      lock('Signed out. Pending drafts remain private to the same employee.');
      document.dispatchEvent(new CustomEvent('employee-device-auth-ended'));location.replace('/employee.html');
     }else if(permanentlyLocked){location.replace('/employee.html');}
     else{expectedIdentity=null;verifyAccess({restart:true});}
    }
   }
  }catch{}
  return response;
 };
}
if(isBrowser)start();

