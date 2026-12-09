"""Package only Windows-tested source/dependencies; never include a runtime."""
import argparse,hashlib,json,os,shutil,tempfile,zipfile
from pathlib import Path
if os.name!='nt':raise SystemExit('Build this application package on Windows only')
parser=argparse.ArgumentParser();parser.add_argument('--node-directory',required=True);parser.add_argument('--output',required=True);args=parser.parse_args()
app=Path(__file__).resolve().parents[1];output=Path(args.output)
if not (app/'node_modules/sharp').is_dir():raise SystemExit('npm ci must succeed on Windows first')
with tempfile.TemporaryDirectory(prefix='employee-windows-package-') as temporary:
 root=Path(temporary)/'OwnerTracker-Windows-Test'
 shutil.copytree(app,root,ignore=shutil.ignore_patterns('.git','.updates','portable-node','OwnerTrackerDesktop.exe','ORDER_AGENT_TEST.cmd','SETUP_FIRST.cmd','BACKUP_NOW.cmd','*.sqlite','*.sqlite-wal','*.sqlite-shm','*.otb','credentials.json','runtime.json','.env','private.env','__pycache__','screenshots','windows-navigation-report.json'))
 shutil.copytree(Path(args.node_directory),root/'portable-node')
 (root/'START-OWNER-TRACKER.cmd').write_bytes(b'@echo off\r\ncall "%~dp0windows\\Start-OwnerTracker.cmd" %*\r\n')
 (root/'START-HERE.txt').write_text('Extract ALL files. Double-click START-OWNER-TRACKER.cmd. Keep the server console open. Use windows/Open-Test-Logins.cmd for privately generated local credentials. Existing test data in LOCALAPPDATA/OwnerTrackerEmployeeTest/runtime is preserved. This includes portable Node22 and Windows dependencies; no Node installation or administrator changes are needed. TEST APP ONLY; live messaging, charging, ordering and DocuSign sends remain disabled. See docs/WINDOWS_UPDATE.md.\n')
 files=[p for p in root.rglob('*') if p.is_file()]
 for p in files:
  if p.name in ('credentials.json','runtime.json','.employee-test-runtime.json','TEST_ACCESS.md','.env','private.env') or p.suffix in ('.sqlite','.otb'):raise SystemExit('Refusing runtime/secret material in package')
 manifest={'platform':'Windows x64','node':'22.23.4','purpose':'isolated employee synthetic testing','repository':os.environ.get('GITHUB_REPOSITORY','blockaystudio/AzJetSki-Controller'),'commit':os.environ.get('GITHUB_SHA','unrecorded'),'version':json.loads((app/'package.json').read_text())['version'],'sha256':{str(p.relative_to(root)).replace('\\','/'):hashlib.sha256(p.read_bytes()).hexdigest() for p in files}}
 (root/'WINDOWS-BUILD.json').write_text(json.dumps(manifest,indent=2)+'\n')
 with zipfile.ZipFile(output,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as archive:
  for p in root.rglob('*'):
   if p.is_file():archive.write(p,Path(root.name)/p.relative_to(root))
with zipfile.ZipFile(output) as archive:
 if archive.testzip():raise SystemExit('Package integrity failed')
digest=hashlib.sha256(output.read_bytes()).hexdigest();output.with_suffix(output.suffix+'.sha256').write_text(digest+'  '+output.name+'\n')
print(json.dumps({'package':output.name,'bytes':output.stat().st_size,'sha256':digest,'platform':'Windows','privateDataIncluded':False,'portableNodeIncluded':True}))
