# Owner Tracker shop test release

## Current build

**Windows Update 4** is the current shop test download. The tested application is in `projects/employee-app` on `test/windows-employee-app`. Its version is `11.2.0-employee-test.4` and its source commit is `0575c222081232da9c4d69326bbf790a92740109`. Run 48297804394 passed on Windows Server 2025. [Tested source](https://github.com/blockaystudio/AzJetSki-Controller/commit/0575c222081232da9c4d69326bbf790a92740109) · [Windows results](https://github.com/blockaystudio/AzJetSki-Controller/actions/runs/48297804394)

The office Drive file is **OwnerTracker-Windows-Test-Update4.zip**. The published Windows release and the Drive copy are 53,026,998 bytes. The release SHA-256 is `01af238b9932746319eae24d4fd5bc07e22913f85427f79c79242ef55c30a293`. The Drive file's size and MD5 matched the verified release. [GitHub download and checksum](https://github.com/blockaystudio/AzJetSki-Controller/releases/tag/employee-windows-test-48297804394)

## What passed

- All 428 native module tests passed.
- Each Windows browser completed 21 of 21 navigation scenarios covering 119 recorded workflow steps at desktop and phone widths. The final report recorded zero unexpected JavaScript, HTTP, request or external-provider errors. The owner, manager, front desk, advisor, technician, parts and read-only user had their own access checks.
- The existing persistent employee journey passed all nine groups, including vehicle intake, media, private customer signatures, PDF, repair authorization, QC, pickup, restart and encrypted restore.
- The historical POS walkthrough opened fictional receipts and returned to the originating search and results page. The Windows package test extracted the release, launched it with its bundled Node runtime, checked the port-conflict message and reopened the same jobs and sign-ins after restart.

## Install on the office PC

1. Close the old Owner Tracker tabs and server console.
2. Use **Extract All** on the Update 4 ZIP and select a new local folder.
3. Open the extracted folder and double-click **START-OWNER-TRACKER.cmd**. Keep the console open and confirm it displays version `11.2.0-employee-test.4`.
4. Open `http://127.0.0.1:18879/employee.html` on that PC. The existing employee test accounts still apply. The local **windows\\Open-Test-Logins.cmd** file shows this installation’s generated sign-ins.

The launcher reuses the private test runtime under `%LOCALAPPDATA%\OwnerTrackerEmployeeTest\runtime` and takes an encrypted backup on restart. Keep that data directory in place.

## Remaining shop acceptance

The office PC, physical phone cameras, printer and payment hardware still need a check with the shop equipment. Live OAuth, DocuSign delivery, messaging, payments, purchasing and production cutover stay outside this fictional test release. The owner’s pricing decision on combining a verification test with a diagnostic remains open. Earlier access-recovery details are in [the Update 3 handoff](docs/handoffs/windows_access_guard_update3.md). The current navigation and verification record is in [the Windows walkthrough](docs/handoffs/windows_shop_walkthrough.md).
