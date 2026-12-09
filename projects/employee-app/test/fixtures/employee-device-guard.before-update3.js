// Shared-browser privacy guard. Messages contain only an opaque event epoch.
// Drafts are left intact; records, names, IDs, tokens and cookies are never sent.
const CHANNEL='az-employee-device-v1';
const STORAGE_KEY='az.employee.device.signal.v1';
const OVERLAY_ID='employee-device-access-guard';
const isBrowser=typeof window!=='undefined'&&typeof document!=='undefined';
const customerMode=isBrowser&&location.pathname==='/employee-signing.html';
let channel=null,lastSignal=null,expectedIdentity=null,checking=null,permanentlyLocked=false,started=false;
let overlay=null,overlayMessage=null,retryButton=null,originalTitle='Employee workspace';
const nativeFetch=isBrowser?window.fetch.bind(window):null;

export function employeeDeviceSignalAllowed(value){
 return !!value&&typeof value==='object'&&value.version===1&&['lock','auth'].includes(value.kind)&&typeof value.epoch==='string'&&value.epoch.length>0&&value.epoch.length<120&&Object.keys(value).every(key=>['version','kind','epoch'].includes(key));
}
function publish(kind){
 if(!isBrowser)return;
 const signal={version:1,kind,epoch:`${Date.now()}:${crypto.randomUUID()}`};
 lastSignal=signal.epoch;
 try{channel?.postMessage(signal);}catch{}
 try{localStorage.setItem(STORAGE_KEY,JSON.stringify(signal));}catch{}
}
// Call after server acceptance, immediately before the customer navigation.
// The originating tab deliberately stays in control of its navigation.
export function announceEmployeeDeviceLock(){publish('lock');}
export function announceEmployeeAuthChange(){publish('auth');}

function ensureOverlay(){
 if(overlay?.isConnected)return;
 if(!document.getElementById('employee-device-access-style')){
  const style=document.createElement('style');style.id='employee-device-access-style';
  style.textContent=`html[data-employee-access-covered] body>:not(#${OVERLAY_ID}){display:none!important}#${OVERLAY_ID}{position:fixed!important;inset:0!important;z-index:2147483647!important;display:flex!important;align-items:center!important;justify-content:center!important;background:#0b1018!important;color:#eef4ff!important;padding:24px!important;font:16px/1.5 system-ui,sans-serif!important;overflow:auto!important}#${OVERLAY_ID}[hidden]{display:none!important}#${OVERLAY_ID} .guard-card{max-width:520px;width:100%;background:#121a26;border:1px solid #33465e;border-radius:16px;padding:28px}#${OVERLAY_ID} h1{font-size:24px;line-height:1.25;margin:0 0 16px}#${OVERLAY_ID} p{margin:0 0 18px}#${OVERLAY_ID} a,#${OVERLAY_ID} button{display:inline-block;box-sizing:border-box;min-height:46px;margin:6px 8px 0 0;padding:11px 16px;border:1px solid #79f28d;border-radius:9px;background:#79f28d;color:#07140b;text-decoration:none;font:700 15px/1.4 system-ui,sans-serif;cursor:pointer}#${OVERLAY_ID} button[hidden]{display:none!important}`;
  document.head.append(style);
 }
 overlay=document.createElement('section');overlay.id=OVERLAY_ID;overlay.hidden=true;overlay.setAttribute('role','alertdialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-labelledby','employee-device-access-title');
 const card=document.createElement('div');card.className='guard-card';
 const title=document.createElement('h1');title.id='employee-device-access-title';title.textContent='Employee access protected';
 overlayMessage=document.createElement('p');overlayMessage.setAttribute('role','status');
 const recovery=document.createElement('p');recovery.textContent='Pending drafts and queued photos remain on this device for the same employee. Signing, uploading and other changes need server confirmation.';
 const signin=document.createElement('a');signin.href='/employee.html';signin.textContent='Employee password sign-in';
 retryButton=document.createElement('button');retryButton.type='button';retryButton.textContent='Retry access check';retryButton.onclick=()=>verifyAccess();
 card.append(title,overlayMessage,recovery,signin,retryButton);overlay.append(card);document.body.append(overlay);
}
function cover(message='Checking the current employee session…'){
 ensureOverlay();document.documentElement.setAttribute('data-employee-access-covered','');overlay.hidden=false;overlayMessage.textContent=message;retryButton.hidden=permanentlyLocked;document.title='Employee workspace';
}
function uncover(){
 if(permanentlyLocked)return;
 document.documentElement.removeAttribute('data-employee-access-covered');if(overlay)overlay.hidden=true;document.title=originalTitle;
}
function lock(message='This device entered private customer signing. Employee password sign-in is required to return.'){
 permanentlyLocked=true;cover(message);document.title='Employee access locked';
 // Remove readable staff DOM, even if the original app has stopped responding.
 // The persistent CSS cover also hides any later asynchronous render.
 for(const child of [...document.body.children])if(child!==overlay)child.remove();
 document.dispatchEvent(new CustomEvent('employee-device-locked'));
}
function identity(user){return Number.isSafeInteger(Number(user?.id))&&Number(user.id)>0?`${Number(user.id)}:${String(user.role||'')}`:null;}
async function verifyAccess(){
 if(customerMode||permanentlyLocked)return;
 cover();if(checking)return checking;
 checking=(async()=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try{
   const response=await nativeFetch('/api/me',{credentials:'same-origin',cache:'no-store',signal:controller.signal});
   if(!response.ok)throw new Error('Access could not be verified.');
   const data=await response.json(),current=identity(data.user);
   if(permanentlyLocked)return;
   if(expectedIdentity&&current!==expectedIdentity){lock('The employee session changed or ended. Sign in with your password before viewing staff records.');return;}
   expectedIdentity=current;
   // An initially signed-out page can show its ordinary password form. It has
   // no staff identity to restore; previously authenticated views stay locked.
   if(document.visibilityState==='hidden'){cover('Staff view hidden. Access will be checked when this tab returns.');return;}
   uncover();
  }catch{
   if(!permanentlyLocked)cover('Cannot verify employee access. Reconnect to the shop server and retry. No pending draft has been deleted.');
  }finally{clearTimeout(timer);checking=null;}
 })();return checking;
}
function receive(signal){
 if(!employeeDeviceSignalAllowed(signal)||signal.epoch===lastSignal)return;lastSignal=signal.epoch;
 if(customerMode){window.dispatchEvent(new CustomEvent('employee-device-session-ended'));return;}
 if(signal.kind==='lock'){lock();return;}
 lock('The employee session changed in another tab. Reloading the employee sign-in screen…');
 location.replace('/employee.html');
}
function start(){
 if(started||!isBrowser)return;started=true;
 try{channel=new BroadcastChannel(CHANNEL);channel.onmessage=event=>receive(event.data);}catch{}
 window.addEventListener('storage',event=>{if(event.key!==STORAGE_KEY||!event.newValue)return;try{receive(JSON.parse(event.newValue));}catch{}});
 if(customerMode){announceEmployeeDeviceLock();return;}
 originalTitle=document.title||originalTitle;
 // Modules execute after parsing; cover before any authenticated result is used.
 cover();verifyAccess();
 document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='hidden'){cover(permanentlyLocked?'Employee password sign-in is required.':'Staff view hidden. Access will be checked when this tab returns.');return;}
  cover();verifyAccess();
 });
 window.addEventListener('focus',()=>{cover();verifyAccess();});
 window.addEventListener('pagehide',()=>{cover('Staff view closed. Reload to check current employee access.');for(const child of [...document.body.children])if(child!==overlay)child.remove();});
 window.addEventListener('pageshow',event=>{if(event.persisted){cover('Checking employee access after returning to this page…');location.reload();}});
 // Legacy staff pages also use fetch for authentication. Observe only the
 // successful route and method, without reading credentials or response data.
 window.fetch=async(input,options={})=>{
  const response=await nativeFetch(input,options);
  try{
   const url=new URL(typeof input==='string'||input instanceof URL?String(input):input.url,location.href);
   const method=String(options.method||input?.method||'GET').toUpperCase();
   if(url.origin===location.origin&&method==='POST'&&['/api/login','/api/logout'].includes(url.pathname)&&response.ok){
    announceEmployeeAuthChange();
    if(url.pathname==='/api/logout'){cover('Signed out. Pending drafts remain private to the same employee.');document.dispatchEvent(new CustomEvent('employee-device-auth-ended'));location.replace('/employee.html');}
    else{cover();Promise.resolve(checking).finally(()=>verifyAccess());}
   }
  }catch{}
  return response;
 };
}
if(isBrowser)start();

