import {mountAccountWorkspace} from './account-workspace.js';
import {createUnsavedGuard} from './job-workspace.js';
const el=selector=>document.querySelector(selector);
const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const money=value=>(Number(value||0)/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
let user,scope='repair',accountWorkspace=null,selectionEpoch=0,dayEpoch=0;
let selected=null,accountGuard,dayGuard,historyIndex=Number(history.state?.accountingIndex||0),revertingHistory=false;
const accountForm=el('#selectAccount'),dayForm=el('#selectDay');
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Phoenix',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const retainedKeys=new WeakMap();
async function api(path,method='GET',body){const response=await fetch(path,{method,credentials:'same-origin',headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const value=await response.json().catch(()=>({}));if(!response.ok)throw Error(value.error||`HTTP ${response.status}`);return value;}
function message(value){const node=el('#message');if(node)node.textContent=value;}
function moneyInput(value,label){const raw=String(value??'').trim();if(!/^-?\d+(?:\.\d{1,2})?$/.test(raw))throw Error(`${label}: enter dollars with at most two decimals`);const cents=Math.round(Number(raw)*100);if(!Number.isSafeInteger(cents))throw Error(`${label}: invalid amount`);return cents;}
async function submit(form,path,body,after,isCurrent=()=>true){
  if(form.dataset.busy||!isCurrent())return;
  form.dataset.busy='true';
  const fingerprint=JSON.stringify({path,body});let retained=retainedKeys.get(form);
  if(!retained||retained.fingerprint!==fingerprint){retained={fingerprint,key:crypto.randomUUID()};retainedKeys.set(form,retained);}
  const buttons=[...form.querySelectorAll('button')];buttons.forEach(button=>button.disabled=true);let saved=false;
  try{
    await api(path,'POST',{...body,idempotencyKey:retained.key});form.reset();retainedKeys.delete(form);saved=true;
    if(!isCurrent())return;
    message('Saved. Updating the close…');await after();message('Saved and refreshed.');
  }catch(error){if(isCurrent())message(saved?`Saved, but refreshing failed. Refresh before entering another action. ${error.message}`:error.message);}
  finally{delete form.dataset.busy;buttons.forEach(button=>button.disabled=false);}
}
function eventForm(form,read,path,after,isCurrent=()=>true){form.onsubmit=event=>{event.preventDefault();if(!isCurrent())return;try{const body=read(form);return submit(form,typeof path==='function'?path():path,body,after,isCurrent);}catch(error){message(error.message);}};}

async function loadAccounts(id){
  const epoch=++selectionEpoch;scope=accountForm.elements.scope.value;
  accountWorkspace?.destroy();accountWorkspace=null;el('#account').innerHTML='';
  const selectedScope=scope,select=el('#selectAccount').elements.account;
  select.innerHTML='<option value="">Loading accounts…</option>';select.disabled=true;
  const options=selectedScope==='repair'?(await api('/api/work-orders')).workOrders.filter(row=>row.source==='manual').map(row=>({id:row.id,label:`WO ${row.ref_number||row.id} · ${row.customer_name||'Customer'}`})):(await api('/api/shop/retail-orders')).orders.map(row=>({id:row.id,label:`${row.invoice_number} · ${row.customer_name}`}));
  if(epoch!==selectionEpoch||scope!==selectedScope)return;
  select.innerHTML='<option value="">Select an account</option>'+options.map(row=>`<option value="${Number(row.id)}">${escape(row.label)}</option>`).join('');select.disabled=false;
  if(id)await loadAccount(id);
}
async function loadAccount(id){
  const select=accountForm.elements.account,epoch=selectionEpoch,requestedScope=scope;
  accountWorkspace?.destroy();
  const controller=mountAccountWorkspace(el('#account'),{scope,id,user,onError:error=>message(error.message)});
  accountWorkspace=controller;select.value=String(id);
  const data=await controller.ready;
  if(epoch!==selectionEpoch||accountWorkspace!==controller||!data?.record)return;
  // Older repair accounts can be outside the recent work-order selector.
  // Use the authorized record itself to label a valid deep link.
  if(![...select.options].some(option=>Number(option.value)===id)){
    const record=data.record;
    const number=requestedScope==='repair'?'WO '+(record.ref_number||id):record.invoice_number;
    select.add(new Option(number+' · '+(record.customer_name||'Customer'),String(id)));
  }
  select.value=String(id);
}
async function loadDay(){
  const date=el('#selectDay').elements.date.value,epoch=++dayEpoch;
  const current=()=>epoch===dayEpoch&&dayForm.isConnected&&dayForm.elements.date.value===date;
  el('#day').innerHTML='<p role="status">Loading the selected business day…</p>';el('#exportCsv').removeAttribute('href');
  let report;
  try{report=await api(`/api/accounting/daily-close?date=${encodeURIComponent(date)}`);}catch(error){if(!current())return;el('#day').innerHTML='<p role="alert">Unable to load this business date. Select Load day to retry.</p>';throw error;}
  if(!current())return;el('#exportCsv').href=`/api/accounting/daily-close?date=${encodeURIComponent(date)}&format=csv`;
  el('#day').innerHTML=`<h3>${escape(date)} · repair and counter sales combined</h3><p class="muted">${escape(report.basis)}</p><p class="muted">Pending and voided payments are excluded from these method totals.</p><div class="accounting-table"><table><thead><tr><th>Method</th><th>Received/deposits</th><th>Refunds</th><th>Net funds</th><th>Entries</th></tr></thead><tbody>${Object.entries(report.methods).map(([method,row])=>`<tr><td>${escape(method)}</td><td>${money(row.receivedCents)}</td><td>${money(row.refundCents)}</td><td>${money(row.netCents)}</td><td>${Number(row.count)}</td></tr>`).join('')}</tbody></table></div>
  <details><summary>Invoice and tax document review</summary><p class="accounting-warning">Review invoice documents with your accountant. Reissued repair invoices must not be counted twice as new sales. Tax is not calculated from money received.</p><p>Tax credited today: ${money(report.creditedTaxCents)}</p>${report.invoiceReview.map(row=>`<p><strong>${escape(row.invoiceNumber)}</strong> · snapshot total ${row.totalCents===null?'Unknown':money(row.totalCents)} · tax ${row.taxCents===null?'Unknown':money(row.taxCents)}${row.voided?' · Cancelled':''}${row.note?`<br>${escape(row.note)}`:''}</p>`).join('')||'<p>No invoice documents issued this day.</p>'}</details>
  ${['owner','manager'].includes(user.role)?`<details open><summary>Verify and retain a close</summary><form id="closeForm"><div class="accounting-grid"><label>Opening cash float ($)<input name="openingFloat" type="number" inputmode="decimal" min="0" step="0.01" value="0.00" required></label><label>Non-refund cash paid out ($)<input name="cashPaidOut" type="number" inputmode="decimal" min="0" step="0.01" value="0.00" required></label><label>Actual cash counted, including float ($)<input name="cashCounted" type="number" inputmode="decimal" min="0" step="0.01" required></label><label>Verified Dejavoo net payments minus refunds ($)<input name="cardVerified" type="number" inputmode="decimal" step="0.01" required></label><label>Verified Zelle net receipts minus refunds ($)<input name="zelleVerified" type="number" inputmode="decimal" step="0.01" required></label></div><label>Notes and discrepancy explanation<textarea name="notes" maxlength="2000"></textarea></label><label class="check"><input name="verified" type="checkbox" required>I compared the actual drawer, terminal report and receiving bank.</label>${report.taxReviewRequired?'<label class="check"><input name="taxReview" type="checkbox" required>I reviewed the flagged invoice documents and understand this is not a tax-liability calculation.</label>':''}<button class="btn primary">Retain authorized close snapshot</button></form></details>`:''}
  <h3>Retained closes</h3><p class="muted">Re-closing after a correction keeps the previous close; it never rewrites history.</p>${report.priorCloses.map(row=>`<p><a href="/api/accounting/daily-close/${Number(row.id)}" target="_blank" rel="noopener">Revision ${Number(row.revision)}</a> · ${escape(row.actor_username)} · ${escape(row.created_at)} · cash difference ${money(row.cash_difference_cents)} · card difference ${money(row.card_difference_cents)} · Zelle difference ${money(row.zelle_difference_cents)}</p>`).join('')||'<p>No close retained.</p>'}`;
  const closeForm=el('#closeForm');
  if(closeForm)eventForm(closeForm,form=>({date,cashCountedCents:moneyInput(form.elements.cashCounted.value,'Counted cash'),openingFloatCents:moneyInput(form.elements.openingFloat.value,'Opening float'),cashPaidOutCents:moneyInput(form.elements.cashPaidOut.value,'Cash paid out'),cardVerifiedCents:moneyInput(form.elements.cardVerified.value,'Card net'),zelleVerifiedCents:moneyInput(form.elements.zelleVerified.value,'Zelle net'),notes:form.elements.notes.value.trim(),externalTotalsVerified:form.elements.verified.checked,taxReviewAcknowledged:form.elements.taxReview?.checked===true}),'/api/accounting/daily-close',loadDay,()=>current()&&el('#closeForm')===closeForm);
}
function readSelection(){
  const params=new URLSearchParams(location.search),id=params.get('account')||params.get('id')||'',date=params.get('date')||'';
  return {scope:params.get('scope')==='retail'?'retail':'repair',id:/^[1-9]\d*$/.test(id)&&Number.isSafeInteger(Number(id))?Number(id):0,
    date:/^\d{4}-\d{2}-\d{2}$/.test(date)?date:today};
}
function writeSelection(next){
  const params=new URLSearchParams();
  if(next.scope!=='repair'||next.id)params.set('scope',next.scope);
  if(next.id)params.set('account',next.id);
  if(next.date!==today)params.set('date',next.date);
  const url=location.pathname+(params.size?'?'+params:'');
  if(url!==location.pathname+location.search){
    history.pushState({accountingIndex:++historyIndex},'',url);
    window.dispatchEvent(new Event('shop-route-change'));
  }
}
function restoreControls(){
  accountForm.elements.scope.value=selected.scope;
  accountForm.elements.account.value=String(selected.id||'');
  dayForm.elements.date.value=selected.date;
}
function selectRoute(next,{write=false,refreshAccount=false,refreshDay=false}={}){
  const accountChanged=!selected||selected.scope!==next.scope||selected.id!==next.id||refreshAccount;
  const dateChanged=!selected||selected.date!==next.date||refreshDay;
  if((accountChanged&&accountGuard&&!accountGuard.canLeave())||(dateChanged&&dayGuard&&!dayGuard.canLeave())){
    restoreControls();return false;
  }
  const reloadOptions=!selected||selected.scope!==next.scope||accountForm.elements.account.disabled;
  selected=next;if(write)writeSelection(next);
  if(accountChanged){
    accountForm.elements.scope.value=next.scope;
    if(reloadOptions){
      loadAccounts(next.id).catch(error=>{
        if(!accountForm.isConnected||selected.scope!==next.scope||selected.id!==next.id)return;
        accountForm.elements.account.innerHTML='<option value="">Unable to load accounts</option>';
        accountForm.elements.account.disabled=false;message(error.message);
      });
    }else{
      selectionEpoch++;accountWorkspace?.destroy();accountWorkspace=null;
      el('#account').replaceChildren();
      accountForm.elements.account.value=String(next.id||'');
      if(next.id)loadAccount(next.id).catch(error=>{if(accountForm.isConnected&&selected.scope===next.scope&&selected.id===next.id)message(error.message);});
    }
  }
  if(dateChanged){
    dayForm.elements.date.value=next.date;
    loadDay().catch(error=>{if(dayForm.isConnected&&selected.date===next.date)message(error.message);});
  }
  return true;
}
async function start(){
  try{
    const me=await api('/api/me');user=me.user;
    if(!user){el('#login').hidden=false;el('#workspace').hidden=true;message('Sign in to open the shop accounting workspace.');return;}
    if(!['owner','manager','advisor','service_writer'].includes(user.role))throw Error('Accounting access is restricted to owner, manager, advisor and service writer roles.');
    el('#signOut').hidden=false;el('#login').hidden=true;el('#workspace').hidden=false;
    accountGuard=createUnsavedGuard(el('#account'),{leaveMessage:'Discard unsaved changes to this account?'});
    dayGuard=createUnsavedGuard(el('#day'),{leaveMessage:'Discard the unsaved close for this business date?'});
    history.replaceState({...history.state,accountingIndex:historyIndex},'',location.href);
    message(`Signed in as ${user.displayName||user.username} · ${user.role}.`);
    selectRoute(readSelection());
  }catch(error){if(accountForm.isConnected)message(error.message);}
}
el('#loginForm').onsubmit=async event=>{event.preventDefault();try{await api('/api/login','POST',Object.fromEntries(new FormData(event.target)));event.target.reset();await start();}catch(error){message(error.message);}};
el('#signOut').onclick=async()=>{
  if(!accountGuard?.canLeave()||!dayGuard?.canLeave())return;
  try{await api('/api/logout','POST',{});location.reload();}catch(error){message(error.message);}
};
accountForm.elements.scope.onchange=()=>selectRoute({...selected,scope:accountForm.elements.scope.value,id:0},{write:true});
accountForm.elements.account.onchange=()=>selectRoute({...selected,id:Number(accountForm.elements.account.value)},{write:true});
accountForm.onsubmit=event=>{event.preventDefault();selectRoute({...selected,id:Number(accountForm.elements.account.value)},{write:true,refreshAccount:true});};
dayForm.elements.date.oninput=()=>{
  if(!dayGuard.canLeave()){dayForm.elements.date.value=selected.date;return;}
  dayEpoch++;el('#day').innerHTML='<p>Load this business date to review its totals and retain a close.</p>';el('#exportCsv').removeAttribute('href');
};
dayForm.onsubmit=event=>{event.preventDefault();selectRoute({...selected,date:dayForm.elements.date.value},{write:true,refreshDay:true});};
window.addEventListener('popstate',event=>{
  if(!selected||!accountForm.isConnected)return;
  if(revertingHistory){revertingHistory=false;return;}
  const target=Number(event.state?.accountingIndex||0);
  if(selectRoute(readSelection()))historyIndex=target;
  else{revertingHistory=true;history.go(historyIndex-target);}
});
window.addEventListener('beforeunload',event=>{
  if(accountGuard?.dirty().length||dayGuard?.dirty().length){event.preventDefault();event.returnValue='';}
});
document.addEventListener('employee-device-locked',()=>{
  selectionEpoch++;dayEpoch++;accountWorkspace?.destroy();accountGuard?.destroy();dayGuard?.destroy();
  accountGuard=null;dayGuard=null;
});
start();
