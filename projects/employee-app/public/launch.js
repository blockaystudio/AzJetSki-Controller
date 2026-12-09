import {mountSecurityPanel} from './access-ui.js';
const $=selector=>document.querySelector(selector);
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(url,method='GET',body){const response=await fetch(url,{method,headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const result=await response.json();if(!response.ok)throw Error(result.error||'Unable to complete request');return result;}
async function refresh(){try{const data=await api('/api/maintenance/status');$('#reviewNote').hidden=!data.reviewMode;$('#readiness').innerHTML=`<p>Encryption: <strong>${data.backupKeyConfigured?'Configured':'Needs private configuration'}</strong> · Offsite: <strong>${data.offsiteConfigured?'Configured':'Needs configuration'}</strong> · Automatic backup: <strong>${data.automatic?'Every '+escape(data.intervalHours)+' hours':'Off'}</strong></p><ul>${Object.entries(data.providers).map(([name,status])=>`<li><strong>${escape(name)}</strong>: ${escape(status)}</li>`).join('')}</ul><h3>Recent backup runs</h3>${data.runs.map(run=>`<p>${escape(run.created_at)} · <strong>${escape(run.status)}</strong> · ${escape(run.detail)}</p>`).join('')||'<p>No backups recorded yet. Complete a restore rehearsal before replacing shop records.</p>'}`;return data;}catch(error){$('#readiness').textContent=error.message;}}
$('#refresh').onclick=refresh;
$('#backup').onclick=async()=>{const button=$('#backup');button.disabled=true;try{const result=await api('/api/maintenance/backup','POST',{confirm:true});$('#message').textContent='Backup '+result.id+': '+result.status;await refresh();}catch(error){$('#message').textContent=error.message;}finally{button.disabled=false;}};
async function importCustomers(commit=false){try{const form=$('#import'),rows=JSON.parse(form.elements.rows.value);if(commit&&prompt('Type IMPORT CUSTOMERS to commit the reviewed rows')!=='IMPORT CUSTOMERS')return;const result=await api('/api/maintenance/import-customers','POST',{rows,sourceName:form.elements.sourceName.value,commit,confirm:commit?'IMPORT CUSTOMERS':undefined});$('#importResult').textContent=JSON.stringify(result,null,2);}catch(error){$('#importResult').textContent=error.message;}}
$('#import').onsubmit=event=>{event.preventDefault();importCustomers(false);};$('#commit').onclick=()=>importCustomers(true);
const settings = await refresh();
try {
  await mountSecurityPanel($('#security'));
} catch (error) {
  $('#security').append(document.createTextNode(error.message));
}

if (settings?.reviewMode) {
  try {
    const guide = await api('/api/maintenance/review-guide');
    if (guide.review && guide.links.length) {
      const section = document.createElement('section');
      section.className = 'card section';
      const heading = document.createElement('h2');
      heading.textContent = 'Sample customer journeys';
      section.append(heading);
      for (const item of guide.links) {
        const paragraph = document.createElement('p');
        const link = document.createElement('a');
        link.className = 'btn';
        link.textContent = item.label;
        link.href = item.url;
        link.target = '_blank';
        link.rel = 'noopener';
        paragraph.append(link);
        section.append(paragraph);
      }
      $('#reviewNote').after(section);
    }
  } catch (error) {
    $('#reviewNote').append(document.createTextNode(' The sample guide could not load. ' + error.message));
  }
}

