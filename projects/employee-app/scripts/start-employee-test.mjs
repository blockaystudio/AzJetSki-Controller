// Read exactly one generated private config; never source .env or inherit provider credentials.
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {appRoot,defaultRuntimeRoot,employeeCliArgs,readEmployeeTestRuntime,requireEmployeeNodeVersion} from './setup-employee-test.mjs';

export function isolatedEmployeeProcessEnv(config,systemEnv=process.env) {
  const env={};
  for(const key of ['SystemRoot','SYSTEMROOT','WINDIR','COMSPEC','PATHEXT','PATH','HOME','USERPROFILE','TEMP','TMP','TMPDIR','LANG'])if(systemEnv[key]!==undefined)env[key]=systemEnv[key];
  return {...env,...config.env,OWNERTRACKER_SKIP_DOTENV:'true'};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    requireEmployeeNodeVersion();
    const args=employeeCliArgs();
    if(args.port||args.publicBaseUrl)throw Error('Edit the private runtime.json for URL/port changes; start accepts only --runtime-root');
    const root=args.runtimeRoot||defaultRuntimeRoot,config=readEmployeeTestRuntime(root);
    const child=spawn(process.execPath,[path.join(appRoot,'src','server.mjs')],{cwd:appRoot,env:isolatedEmployeeProcessEnv(config),stdio:'inherit'});
    for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill(signal));
    child.on('error',error=>{console.error('Employee test server did not start: '+error.message);process.exitCode=1;});
    child.on('exit',(code,signal)=>{process.exitCode=code??(signal?1:0);});
  } catch(error){console.error(error.message);process.exitCode=1;}
}

