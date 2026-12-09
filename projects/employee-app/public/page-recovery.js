// Shared recovery for every staff HTML entry point. No customer data is logged.
(()=>{
 let shown=false;
 function show(event){
  if(shown)return;shown=true;document.dispatchEvent(new CustomEvent('employee-page-startup-failed',{detail:{scriptFailure:event?.target?.tagName==='SCRIPT'}})); 
  const draw=()=>{
   const panel=document.createElement('section');panel.id='page-startup-recovery';panel.setAttribute('role','alert');
   panel.style.cssText='position:fixed;bottom:16px;left:16px;right:16px;z-index:10000;padding:20px;background:#121a26;color:#eef4ff;border:2px solid #ffd166;border-radius:12px;font:16px/1.5 system-ui';
   const title=document.createElement('h2');title.textContent='This page could not finish loading';
   const text=document.createElement('p');text.textContent='Keep the server window open. Refresh the page. If the message returns, take a screenshot of the browser Console error for the developer. Your saved records have not been reset.';
   const retry=document.createElement('button');retry.textContent='Retry page';retry.onclick=()=>location.reload();
   const home=document.createElement('a');home.href='/employee.html';home.textContent='Open employee workspace';home.style.cssText='margin-left:20px;color:#79f28d';
   panel.append(title,text,retry,home);document.body.append(panel);
  };
  if(document.body)draw();else document.addEventListener('DOMContentLoaded',draw,{once:true});
 }
 window.addEventListener('error',event=>{if(event instanceof ErrorEvent||event.target?.tagName==='SCRIPT')show(event);},true);
 window.addEventListener('unhandledrejection',show);
 window.addEventListener('load',()=>setTimeout(()=>{if(document.body&&document.body.innerText.trim().length<10)show();},1000));
})();
