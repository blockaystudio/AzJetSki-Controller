const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const status=document.querySelector('#status'),results=document.querySelector('#results'),detail=document.querySelector('#detail'),form=document.querySelector('#search');let generation=0,detailGeneration=0;
async function get(url){const r=await fetch(url,{credentials:'same-origin'}),d=await r.json();if(!r.ok)throw Error(d.error||'Archive request failed');return d;}
const grid=document.querySelector('.archive-grid');
const searches=new Map(),drafts=new Map();
let active=null,entry=null,index=Number(history.state?.archiveIndex||0),ready=false,serial=0;
const unique=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+(++serial).toString(36);
function readRoute(){
  const p=new URLSearchParams(location.search),customerId=p.get('customerId')||'';
  const scope=!customerId&&p.get('scope')==='customers'?'customers':'receipts';
  const page=/^[1-9]\d{0,5}$/.test(p.get('page')||'')?Number(p.get('page')):1;
  return {scope,customerId,page,filter:customerId?'':p.get('filter')||'',receipt:scope==='receipts'?p.get('receipt')||'':''};
}
function routeUrl(route){
  const p=new URLSearchParams();
  if(route.customerId)p.set('customerId',route.customerId);else if(route.scope==='customers')p.set('scope','customers');
  if(route.filter)p.set('filter',route.filter);
  if(route.page>1)p.set('page',route.page);
  if(route.receipt)p.set('receipt',route.receipt);
  return location.pathname+(p.size?'?'+p:'');
}
function saveDraft(){if(entry)drafts.set(entry,{scope:form.elements.scope.value,q:form.elements.q.value});}
function display(route,focus=false){
  const old=active;active=route;
  const listChanged=!old||route.scope!==old.scope||route.page!==old.page||route.customerId!==old.customerId||route.filter!==old.filter;
  grid.classList.toggle('has-receipt',Boolean(route.receipt));
  if(listChanged)renderList(route,focus&&!route.receipt?old?.receipt:null);
  if(route.receipt)showReceipt(route.receipt,focus);
  else{
    ++detailGeneration;detail.innerHTML='<h2>Historical receipt</h2><p>Select a receipt to see its original items and recorded payments.</p>';
    if(!listChanged&&old.receipt&&focus){
      const row=[...results.querySelectorAll('[data-receipt]')].find(button=>button.dataset.receipt===old.receipt);
      row?.focus();
    }
  }
}
function visit(route,{customersEntry=null,resultsEntry=null,replace=false}={}){
  saveDraft();
  if(!replace)index++;
  entry=unique();
  history[replace?'replaceState':'pushState']({archiveEntry:entry,archiveIndex:index,customersEntry,resultsEntry},'',routeUrl(route));
  // Keep unsubmitted form edits while looking through pages of the applied search.
  saveDraft();window.dispatchEvent(new Event('shop-route-change'));display(route,true);
}
function backTo(parent,fallback){
  if(Number.isInteger(parent)&&parent>=0&&parent<index)history.go(parent-index);
  else visit(fallback,{replace:true,customersEntry:history.state?.customersEntry});
}
function firstPage(scope,filter=''){return {scope,filter,page:1,customerId:'',receipt:''};}
results.addEventListener('click',event=>{
  const button=event.target.closest('button');if(!button||button.disabled||!active)return;
  const {customer,receipt,page}=button.dataset;
  if(customer)visit({...firstPage('receipts'),customerId:customer},{customersEntry:index});
  else if(receipt)visit({...active,receipt},{customersEntry:history.state?.customersEntry,resultsEntry:active.receipt?history.state?.resultsEntry:index});
  else if(page)visit({...active,receipt:'',page:Number(page)},{customersEntry:history.state?.customersEntry});
  else if(button.hasAttribute('data-customers-back'))backTo(history.state?.customersEntry,firstPage('customers'));
});
detail.addEventListener('click',event=>{
  if(event.target.closest('[data-results-back]'))backTo(history.state?.resultsEntry,{...active,receipt:''});
});
form.addEventListener('input',saveDraft);form.addEventListener('change',saveDraft);
form.onsubmit=event=>{
  event.preventDefault();if(!ready)return;
  const q=form.elements.q.value.trim(),filter=q?unique():'';
  if(filter)searches.set(filter,q);
  visit(firstPage(form.elements.scope.value,filter));
};
function restore(focus=false){
  const route=readRoute(),state=history.state||{};
  index=Number(state.archiveIndex||0);
  entry=state.archiveEntry||unique();
  if(!state.archiveEntry)history.replaceState({...state,archiveEntry:entry,archiveIndex:index},'',location.href);
  const draft=drafts.get(entry);
  form.elements.scope.value=draft?.scope||route.scope;
  form.elements.q.value=draft?.q??(searches.get(route.filter)||'');
  if(ready)display(route,focus);
}
window.addEventListener('popstate',()=>{if(form.isConnected){saveDraft();restore(true);}});
document.addEventListener('employee-device-locked',()=>{
  ready=false;generation++;detailGeneration++;searches.clear();drafts.clear();
});
async function renderList(route,focusId){
 const current=++generation;results.textContent='Searching…';
 try{
  const {scope,customerId,filter,page}=route,query=new URLSearchParams({page:String(page)});
  if(filter&&!searches.has(filter)){results.textContent='Enter your search again to reopen these filtered results.';return;}
  const q=searches.get(filter)||'';
  if(customerId)query.set('customerId',customerId);else query.set('q',q);
  const d=await get('/api/legacy/'+scope+'?'+query);
  if(current!==generation)return;
  if(!d.configured){results.textContent=d.notice||'Archive not installed yet.';return;}
  const rows=d[scope],paging=d.pagination,first=paging.total?(paging.page-1)*paging.pageSize+1:0,last=Math.min(paging.page*paging.pageSize,paging.total);
  const records=rows.map(row=>scope==='customers'?`<p><strong>${esc(row.FullName)}</strong><br>${esc(row.Phone)} ${esc(row.EMail)}<br><button class="btn" data-customer="${esc(row.ListID)}">View purchase history</button></p>`:`<p><button class="btn" data-receipt="${esc(row.TxnID)}">Receipt ${esc(row.SalesReceiptNumber)}</button><br>${esc(row.TxnDate)} · ${esc(row.customer_name||'Walk-in / unmatched customer')} · ${esc(row.SalesReceiptType)} · ${esc(row.Total)}</p>`).join('')||'<p>No matching records.</p>';
  results.innerHTML=`${customerId?`<p><button class="btn" type="button" data-customers-back>← Back to customers</button> Purchase history · original customer ID: ${esc(customerId)}</p>`:''}<p role="status">Showing ${first}–${last} of ${paging.total} ${scope}.</p>${records}<nav aria-label="Historical archive result pages"><button type="button" class="btn" data-page="${paging.page-1}" ${paging.page===1?'disabled':''}>Previous</button> <span>Page ${paging.page} of ${paging.pageCount}</span> <button type="button" class="btn" data-page="${paging.page+1}" ${paging.page>=paging.pageCount?'disabled':''}>Next</button></nav>`;
  if(focusId){const row=[...results.querySelectorAll('[data-receipt]')].find(button=>button.dataset.receipt===focusId);row?.focus();}
 }catch(error){if(current===generation)results.textContent=error.message;}
}
async function showReceipt(id,focus){const current=++detailGeneration;detail.textContent='Loading receipt…';try{const d=await get('/api/legacy/receipts/'+encodeURIComponent(id));if(current!==detailGeneration)return;const r=d.receipt;detail.innerHTML=`<button class="btn" type="button" data-results-back>← Back to receipt results</button><h2 tabindex="-1">Historical receipt ${esc(r.SalesReceiptNumber)}</h2><p>${esc(r.TxnDate)} · ${esc(r.SalesReceiptType)}</p><p>${esc(d.customer?.FullName||'Walk-in / unmatched customer')}<br>${esc(d.customer?.Phone||'')} ${esc(d.customer?.EMail||'')}<br>${esc([d.customer?.BillAddress_Street,d.customer?.BillAddress_City,d.customer?.BillAddress_State,d.customer?.BillAddress_PostalCode].filter(Boolean).join(', '))}</p><p>Original customer ID: ${esc(r.CustomerListID||'Not recorded')}</p><p>Original transaction: ${esc(r.TxnID)}</p><div class="archive-scroll"><table><thead><tr><th>Item / SKU</th><th>Qty</th><th>Price</th><th>Extended</th><th>Tax</th></tr></thead><tbody>${d.items.map(i=>`<tr><td>${esc(i.Desc1)} ${esc(i.Desc2)}<br>${esc(i.ALU||i.ItemNumber)}</td><td>${esc(i.Qty)}</td><td>${esc(i.Price)}</td><td>${esc(i.ExtendedPrice)}</td><td>${esc(i.TaxAmount)}</td></tr>`).join('')}</tbody></table></div><p>Subtotal ${esc(r.Subtotal)} · Discount ${esc(r.Discount)} · Tax ${esc(r.TaxAmount)}<br><strong>Original total ${esc(r.Total)}</strong></p><h3>Recovered payments</h3>${d.tenders.map(t=>`<p>${esc(t.TenderKind)} · ${esc(t.TenderAmount)} · ${esc(t.CardName||t.CheckNumber||'')}</p>`).join('')||'<p>No payment details were exported.</p>'}<p>${esc(r.Comments)}</p><p>${esc(d.notice)}</p><button class="btn primary" id="printReceipt">Print / Save PDF</button>`;detail.querySelector('#printReceipt').onclick=()=>window.print();if(focus)detail.querySelector('h2').focus();}catch(error){if(current===detailGeneration){detail.innerHTML='<button class="btn" type="button" data-results-back>← Back to receipt results</button><p role="alert"></p>';detail.querySelector('p').textContent=error.message;}}}
get('/api/legacy/status').then(data=>{
  if(!form.isConnected)return;
  status.textContent=data.configured?`${data.customers} historical customers · ${data.receipts} receipts · ${data.items} receipt items`:data.notice||'Archive not installed.';
  ready=Boolean(data.configured);form.querySelector('button').disabled=!ready;
  if(ready)restore();
}).catch(error=>{
  if(!form.isConnected)return;
  status.textContent=error.message;const link=document.createElement('a');link.href='/?view=customers';link.textContent='Sign in to the shop';status.append(' ',link);
});
