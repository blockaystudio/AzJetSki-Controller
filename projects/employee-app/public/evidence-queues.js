// Read only this employee's queue keys; never load video bodies into the desk UI.
async function keysFor(name,storeName,prefix){
 if(typeof indexedDB==='undefined')return [];
 return new Promise(resolve=>{
  let request;try{request=indexedDB.open(name);}catch{return resolve([]);}
  request.onupgradeneeded=()=>{request.transaction.abort();resolve([]);};
  request.onerror=()=>resolve([]);
  request.onsuccess=()=>{const db=request.result;if(!db.objectStoreNames.contains(storeName)){db.close();resolve([]);return;}const tx=db.transaction(storeName,'readonly'),keys=tx.objectStore(storeName).getAllKeys(IDBKeyRange.bound(prefix,prefix+'\uffff'));tx.oncomplete=()=>{db.close();resolve(keys.result||[]);};tx.onerror=()=>{db.close();resolve([]);};};
 });
}
export async function pendingEvidenceLinks(employeeId){
 const prefix=Number(employeeId)+':',groups=new Map();
 for(const [name,storeName,type] of [['az-arrival-evidence-v1','evidence','arrival'],['az-completion-evidence-v1','items','completion']]){
  for(const key of await keysFor(name,storeName,prefix)){
   const id=Number(String(key).split(':')[1]);if(!Number.isSafeInteger(id)||id<1)continue;const group=type+':'+id,prior=groups.get(group);
   groups.set(group,{count:(prior?.count||0)+1,label:type==='arrival'?`Arrival evidence · check-in ${id}`:`Completed-job evidence · job ${id}`,url:type==='arrival'?`/arrival-evidence.html?checkin=${id}`:`/completion-evidence.html?job=${id}`});
  }
 }
 return [...groups.values()];
}
