# Employee testing release checkpoint

2026-11-13. Repository blockaystudio/Owner-tracker branch employee-app/testing, based on origin/dev/customer-hub-launch b3737b0. Customer Hub291trackedfiles unchanged. Imported201 tracked OwnerTracker shop sourcefiles from AzJetSki-Controller69a2541; no runtime records/config copied. One authoritative SQLite DB per environment. Original shop checkout/runtime untouched.

Implemented: employee frontdesk/technician web UI, native5kind versioned signatures/vectorPDFs, single-document private tablet mode revokingstaffsession, scoped findings/parts/labor/QC/queues, configurable photo conditioncheckin, Sharp0.35.5 validatedmedia/privateoriginals/displaycopy/retry/audit, phone normalization/duplicateconfirmation/idempotentintake, password-only internetauth, independentseeded runtime+sandboxoutbox+backuprestore. Flags independent EMPLOYEE_APP_ENABLED and EMPLOYEE_TEST_MODE.

Test runtime outsideGit /workspace/ownertracker-employee-test-runtime; owner/frontdesk/tech/othertech credentials in credentials.json (nevercommit); independentuploads/backups/sessioncookie. Owner-private Sites project appgprj_6af6c5925c8c8191a8731b9e5f770c49 at https://ownertracker-employee-test.coastliquidators.chatgpt.site . Node22 Docker ownertracker-employee-test, appbound127.0.0.1:18879 insidecontainer withnoexposedport; source+runtimeboundsameabsolutepaths. Site transport separate from oldshop; hidden-stdin bridgecredentials remainmemory-only. Workspace suspension stops managedtest; localtrustedHTTPSinstallation documented.

Verificationlatest:420fullunit/subtests+144syntaxfiles+allV6/V8/V9/V10/V11HTTPregressions passed Node22.23.4. Independent9/9persistentE2Egroups+9security/migrationgroups, encryptedrestore, synthetic screenshots. Shared-device cross-tab lock, abandoned capability revocation and exact login asset dependency closure also verified. Finalsource tests recordedin EMPLOYEE_TEST_RESULTS.md and REQUIREMENTS checklist; actualdevices/oldbinaryrollback/ownerpolicy/pilot timing remainexplicitlimits.

Readnext EMPLOYEE_INSTALL.md, EMPLOYEE_GUIDES.md, EMPLOYEE_ROLLOUT.md, EMPLOYEE_REQUIREMENTS_TESTS.md, EMPLOYEE_TEST_RESULTS.md, bounded handoffs. No real customers/live messages/cardcharges/purchases/productioncutover authorizedinthisrelease.

