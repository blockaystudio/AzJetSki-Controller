// Explicit test-only encrypted backups and restore rehearsals; no live target selector.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {readEmployeeTestRuntime,defaultRuntimeRoot,requireEmployeeNodeVersion} from '../scripts/setup-employee-test.mjs';
import {assertPrivateTestPath} from '../src/employee-test-mode.mjs';
import {createEncryptedBackup,decryptBackup} from '../scripts/encrypted-backup.mjs';
import {restoreFullBackup,validateBackup} from '../scripts/restore-all.mjs';
import {photoTree,checkDatabase} from '../scripts/backup-all.mjs';

export async function employeeTestBackup(runtimeRoot=defaultRuntimeRoot) {
  const {env}=readEmployeeTestRuntime(runtimeRoot);
  return createEncryptedBackup({databasePath:env.OWNERTRACKER_DB,uploadsPath:env.OWNERTRACKER_UPLOADS_DIR,backupRoot:env.OWNERTRACKER_BACKUP_DIR,key:env.OWNERTRACKER_BACKUP_KEY});
}
export async function employeeTestRestoreRehearsal(runtimeRoot=defaultRuntimeRoot,backupFile) {
  const {env}=readEmployeeTestRuntime(runtimeRoot),root=env.OWNERTRACKER_BACKUP_DIR;
  const candidates=fs.readdirSync(root).filter(name=>/^ownertracker-[a-zA-Z0-9_-]+\.otb$/.test(name)).map(name=>path.join(root,name));
  const source=path.resolve(backupFile||candidates.sort((a,b)=>fs.statSync(b).mtimeMs-fs.statSync(a).mtimeMs)[0]||'');
  if(path.dirname(source)!==root||!source.endsWith('.otb'))throw Error('Choose an encrypted backup from this employee test runtime only');
  assertPrivateTestPath(source);
  const proofRoot=path.join(root,'restore-proof-'+crypto.randomUUID());
  fs.mkdirSync(proofRoot,{mode:0o700});
  const unpacked=await decryptBackup(source,path.join(proofRoot,'authenticated-source'),env.OWNERTRACKER_BACKUP_KEY);
  const expected=validateBackup(unpacked);
  const destination=path.join(proofRoot,'restored');fs.mkdirSync(destination,{mode:0o700});
  const result=restoreFullBackup(unpacked,{databasePath:path.join(destination,'employee-test.sqlite'),uploadsPath:path.join(destination,'uploads')});
  checkDatabase(result.database);
  const photos=photoTree(result.uploads);
  if(JSON.stringify(photos)!==JSON.stringify(expected.uploads))throw Error('Restore rehearsal media differ from authenticated backup');
  const restored=new DatabaseSync(result.database,{readOnly:true});
  let counts;
  try {
    const count=table=>restored.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)?restored.prepare('SELECT COUNT(*) count FROM '+table).get().count:0;
    counts=Object.fromEntries(['customers','vehicles','work_orders','media','employee_signing_documents','employee_test_outbox'].map(table=>[table,count(table)]));
  } finally {restored.close();}
  const proof={testOnly:true,restoredAt:new Date().toISOString(),source:path.basename(source),databaseIntegrity:'ok',uploadFiles:photos.files.length,counts,liveRuntimeModified:false};
  const proofFile=path.join(proofRoot,'restore-proof.json');
  fs.writeFileSync(proofFile,JSON.stringify(proof,null,2)+'\n',{flag:'wx',mode:0o600});
  return {proofFile,...proof};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    requireEmployeeNodeVersion();process.umask(0o077);
    const [command,...args]=process.argv.slice(2);let runtimeRoot=defaultRuntimeRoot,backup;
    for(let index=0;index<args.length;index+=2){if(!args[index+1])throw Error('Missing maintenance option value');if(args[index]==='--runtime-root')runtimeRoot=args[index+1];else if(args[index]==='--backup')backup=args[index+1];else throw Error('Unknown maintenance option');}
    if(command==='backup')console.log('Encrypted test backup: '+await employeeTestBackup(runtimeRoot));
    else if(command==='restore-check'){const proof=await employeeTestRestoreRehearsal(runtimeRoot,backup);console.log('Isolated restore passed: '+proof.proofFile);}
    else throw Error('Usage: node deploy/employee-test-maintenance.mjs backup|restore-check --runtime-root PRIVATE_RUNTIME [--backup ENCRYPTED_TEST_BACKUP]');
  } catch(error){console.error(error.message);process.exitCode=1;}
}

