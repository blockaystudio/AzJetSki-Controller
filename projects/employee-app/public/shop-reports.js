const q=selector=>document.querySelector(selector);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=value=>(Number(value||0)/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
let report,requestNumber=0;
async function api(path,method='GET',body){const response=await fetch(path,{method,credentials:'same-origin',headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.error||`HTTP ${response.status}`);return data;}
function message(text){const node=q('#reportMessage');if(node){node.textContent=text;node.style.display='block';}}
const jobLink=job=>`<a href="/index.html?view=workorders&amp;workOrderId=${Number(job.id)}&amp;tab=overview" title="Open this work order">${esc(job.refNumber||job.id)}</a><br><small>${esc(job.customerName)}</small>`;
function queueTable(rows,extra){return `<div class="scroll"><table><thead><tr><th>Work order / customer</th><th>Stage / advisor</th><th>Age / deadline</th><th>Balance</th></tr></thead><tbody>${rows.map(row=>`<tr><td>${jobLink(row)}</td><td>${esc(row.stage)}<br><small>${esc(row.advisorName||'Unassigned')}</small></td><td>${extra(row)}</td><td>${money(row.balanceCents)}</td></tr>`).join('')||'<tr><td colspan="4">No jobs in this queue.</td></tr>'}</tbody></table></div>`;}
function render(){
  const c=report.cashflow,w=report.workOrders,queues=report.queues,spread=report.partsSpread,max=Math.max(1,...Object.values(w.currentStageOfOpenedJobs));
  q('#report').innerHTML=`<div class="notice">${esc(c.basis)}<br><small>${esc(report.from)} through ${esc(report.to)} · ${esc(report.timeZone)} · Generated ${esc(report.generatedAt)}</small></div>
  <div class="report-metrics"><section class="card"><small>Confirmed receipts</small><strong>${money(c.receivedCents)}</strong><small>Includes deposits once</small></section><section class="card"><small>Confirmed refunds</small><strong>${money(c.refundCents)}</strong><small>Money returned, recorded separately</small></section><section class="card"><small>Net confirmed receipts</small><strong>${money(c.netConfirmedReceiptsCents)}</strong><small>Before expenses; not accounting profit</small></section><section class="card"><small>Jobs opened / completed</small><strong>${w.opened} / ${w.completed}</strong><small>${w.averageCompletedCycleDays===null?'No dated cycle sample':`${w.averageCompletedCycleDays} days average · ${w.datedCycleCount} dated jobs`}</small></section></div>
  <div class="report-grid"><section class="card"><h2>Payment methods</h2><div class="scroll"><table><thead><tr><th>Method</th><th>Receipts</th><th>Refunds</th><th>Net</th></tr></thead><tbody>${Object.entries(c.methods).map(([method,value])=>`<tr><td>${esc(method.replaceAll('_',' '))}</td><td>${money(value.receivedCents)}</td><td>${money(value.refundCents)}</td><td>${money(value.netCents)}</td></tr>`).join('')}</tbody></table></div><p class="muted">Excluded pending: ${money(c.pendingCents)} · Excluded voids: ${money(c.voidedCents)}.</p><p>Credit notes issued: ${money(c.creditNotes.totalCents)} (${money(c.creditNotes.taxCents)} tax adjustment). Credits correct charges; they are not additional refund transfers.</p></section>
  <section class="card"><h2>Current stage of jobs opened in period</h2>${Object.entries(w.currentStageOfOpenedJobs).map(([stage,count])=>`<div class="stage-row"><span>${esc(stage)}</span><div class="bar-track" role="img" aria-label="${esc(stage)}: ${count}"><div class="bar" style="width:${Math.round(count/max*100)}%"></div></div><strong>${count}</strong></div>`).join('')||'<p>No jobs opened in the selected period.</p>'}<p class="muted">${esc(w.basis)}</p><p class="muted">Closed jobs without a recorded close date across existing history: ${w.completedMissingDates}. Those completions cannot be assigned reliably to a reporting period.</p></section>
  <section class="card"><h2>Quoted retail parts spread</h2><p style="font-size:28px;font-weight:700">${spread.knownCostLineSpreadCents===null?'Not enough cost data':money(spread.knownCostLineSpreadCents)}</p><p>Known-cost selling price ${money(spread.knownCostSalesCents)} − recorded cost ${money(spread.knownRecordedCostCents)}.</p><p>${spread.knownCostLineCount} known-cost lines · ${spread.missingCostLineCount} missing-cost lines · ${spread.ordersWithCredits||0} affected orders have credit notes.</p><p class="muted">${esc(spread.basis)}</p></section>
  <section class="card"><h2>Advisor activity</h2><div class="scroll"><table><thead><tr><th>Current advisor</th><th>Opened</th><th>Completed</th><th>Opened jobs still open</th></tr></thead><tbody>${w.advisors.map(a=>`<tr><td>${esc(a.name)}</td><td>${a.opened}</td><td>${a.completed}</td><td>${a.currentOpen}</td></tr>`).join('')||'<tr><td colspan="4">No period activity.</td></tr>'}</tbody></table></div><p class="muted">Assignments reflect current records; this is not a frozen employee-performance or time-clock report.</p></section>
  <section class="card full"><h2>Current operating watchlist</h2><p class="muted">${esc(queues.basis)} As of ${esc(queues.asOf)}. Lists show at most 100 jobs each.</p><h3>Awaiting customer approval · ${queues.counts.quotes}</h3>${queueTable(queues.quotes,row=>`${row.ageDays===null?'Unknown':`${row.ageDays} days`}<br><small>${esc(row.ageBasis)}</small>`)}<h3>Ready, not marked picked up · ${queues.counts.ready}</h3>${queueTable(queues.readyForPickup,row=>`${row.ageDays===null?'Ready date not recorded':`${row.ageDays} days ready`}<br><small>${row.physicallyOnSite?'Recorded on site':'Physical custody not confirmed here'}</small>`)}<h3>Past promised date · ${queues.counts.overdue}</h3>${queueTable(queues.overdue,row=>`${row.overdueDays} days overdue<br><small>${esc(row.promisedDate)}</small>`)}</section>
  <section class="card full"><h2>Service follow-up candidates</h2><p class="muted">Customers whose most recent recorded completed service was at least 30 days ago, with no future scheduled appointment. These are review candidates, not automatic marketing or promised maintenance recommendations.</p><form id="retention"><div class="scroll"><table><thead><tr><th>Prepare draft</th><th>Customer</th><th>Last completed service</th><th>Contact readiness</th></tr></thead><tbody>${report.retentionCandidates.map(customer=>`<tr><td><input type="checkbox" name="customerId" value="${customer.customerId}" ${customer.draftEligible?'':'disabled'} aria-label="Select ${esc(customer.customerName)}"></td><td>${esc(customer.customerName)}</td><td>${esc(customer.lastServiceDate)}<br><small>${customer.daysSinceService} days ago · WO #${customer.lastWorkOrderId}</small></td><td>${esc(customer.reason)}</td></tr>`).join('')||'<tr><td colspan="4">No follow-up candidates.</td></tr>'}</tbody></table></div><button class="btn primary">Prepare selected service follow-up drafts</button><a class="btn" href="/shop-management.html">Review communications outbox</a></form><p class="muted">Draft preparation does not send email. Service consent is checked again before delivery; marketing permission remains separate.</p></section></div><p class="muted">${esc(report.notice)}</p>`;
  q('#retention').onsubmit=async event=>{event.preventDefault();const form=event.target,customerIds=[...form.querySelectorAll('input:checked')].map(input=>Number(input.value));if(!customerIds.length)return message('Select eligible customers first.');if(customerIds.length>25)return message('Prepare at most 25 drafts at a time.');const button=form.querySelector('button');button.disabled=true;try{const result=await api('/api/reports/retention-drafts','POST',{confirmDrafts:true,customerIds});message(`${result.notice} ${result.results.filter(r=>r.messageId).length} draft records ready.`);}catch(error){message(error.message);}finally{button.disabled=false;}};
}
const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Phoenix',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const form=q('#range');
function restoreRange(){
  const params=new URLSearchParams(location.search);
  form.elements.from.value=params.get('from')||today.slice(0,8)+'01';
  form.elements.to.value=params.get('to')||today;
}
async function load(){
  const attempt=++requestNumber;
  const params=new URLSearchParams({from:form.elements.from.value,to:form.elements.to.value});
  report=null;q('#export').disabled=true;q('#print').disabled=true;
  q('#reportMessage').style.display='none';
  q('#report').innerHTML='<p role="status">Loading shop report…</p>';
  try{
    const received=await api('/api/reports/dashboard?'+params);
    if(attempt!==requestNumber||!form.isConnected)return;
    report=received;render();q('#export').disabled=false;q('#print').disabled=false;
  }catch(error){
    if(attempt!==requestNumber||!form.isConnected)return;
    q('#report').innerHTML=`<section class="card"><h2>Report unavailable</h2><p>${esc(error.message)}</p><p>Check the dates and use Update report to retry.</p></section>`;
  }
}
form.onsubmit=event=>{
  event.preventDefault();
  const query=new URLSearchParams({from:form.elements.from.value,to:form.elements.to.value});
  const url=location.pathname+'?'+query;
  if(location.pathname+location.search!==url){
    history.pushState({},'',url);window.dispatchEvent(new Event('shop-route-change'));
  }
  load();
};
window.addEventListener('popstate',()=>{if(form.isConnected){restoreRange();load();}});
q('#print').onclick=()=>window.print();
q('#export').onclick=()=>{if(!report)return;const safe=value=>{let raw=String(value??'');if(/^[=+\-@\t\r]/.test(raw))raw="'"+raw;return '"'+raw.replaceAll('"','""')+'"';};const rows=[['Owner Tracker management report',report.from,report.to,'America/Phoenix'],['Basis',report.cashflow.basis],['Method','Received cents','Refund cents','Net cents'],...Object.entries(report.cashflow.methods).map(([method,value])=>[method,value.receivedCents,value.refundCents,value.netCents]),[],['Jobs opened',report.workOrders.opened],['Jobs completed with recorded close dates',report.workOrders.completed],['Average completed cycle days',report.workOrders.averageCompletedCycleDays??'Unavailable'],['Quoted known-cost retail line spread cents',report.partsSpread.knownCostLineSpreadCents??'Unavailable'],['Margin caveat',report.partsSpread.basis]];const blob=new Blob([rows.map(row=>row.map(safe).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`OwnerTracker-report-${report.from}-${report.to}.csv`;link.click();URL.revokeObjectURL(url);};
restoreRange();load();
