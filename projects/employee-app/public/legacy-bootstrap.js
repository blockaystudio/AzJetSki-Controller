// Preserve a readable recovery screen if an interface dependency cannot load.
(async()=>{
 const message=document.getElementById('startup-message');
 const slow=setTimeout(()=>{if(message?.isConnected)message.textContent='Loading is taking longer than expected. Check the server window, then retry or open employee Jobs.';},12000);
 try{
  const params=new URLSearchParams(location.search);
  if(location.pathname==='/'&&params.get('view')==='workorders'){
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),4000);
   try{
    const response=await fetch('/employee.webmanifest',{cache:'no-store',signal:controller.signal});
    if(response.ok&&(response.headers.get('content-type')||'').includes('application/manifest+json')){
     const who=await fetch('/api/me',{cache:'no-store',signal:controller.signal}).then(r=>r.ok?r.json():{});
     if(!['owner','manager','advisor','service_writer','technician'].includes(who.user?.role)){await import('./app.js');await import('./shared-ui.js');return;}
     const target=new URL('/employee.html',location.origin);target.searchParams.set('view','jobs');
     const id=params.get('workOrderId');if(id&&/^[1-9]\d*$/.test(id))target.searchParams.set('job',id);
     location.replace(target.pathname+target.search);return;
    }
   }catch{}finally{clearTimeout(timer);}
  }
  await import('./app.js');
  await import('./shared-ui.js');
 }catch(error){
  console.error('Owner Tracker interface startup failed',error);
  if(message?.isConnected)message.textContent='The interface could not load. Keep the server running, press Ctrl+Shift+R, or open employee Jobs using the link below. If it fails again, send the browser error to the developer.';
 }finally{clearTimeout(slow);}
})();
