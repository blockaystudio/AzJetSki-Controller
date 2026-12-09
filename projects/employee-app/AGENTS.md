# Employee testing release

Read docs/EMPLOYEE_SPEC.md and docs/EMPLOYEE_STATE.md first. This project reuses the tracked Node22 Owner Tracker shop backend from blockaystudio/AzJetSki-Controller at 69a2541. The authoritative destination is now blockaystudio/AzJetSki-Controller, explicitly confirmed by the owner. This isolated branch adds projects/employee-app without changing the original Windows-Server tree. The separate Customer Hub remains in its original repository, untouched. Do not change that project or the original shop checkout/runtime.

Use only fictional data, private independently generated test credentials, separate runtime paths and disabled external providers. No production data copies or provider calls. Keep source additive and backward compatible behind EMPLOYEE_APP_ENABLED; EMPLOYEE_TEST_MODE is independently explicit. Coordinate shared file ownership. Root owns src/server.mjs, public/app.js, integration wiring, runtime and branch publication; agents own agreed modules. No agent commits without root coordination.

Persist concise handoffs and requirements/test evidence in docs. Test data/credentials/uploads/backups remain outside Git. No broad JSON/environment dumps.


Current owner revisions supersede the original specification on diagnostic pricing and time tracking: new intake diagnostic140 waived on authorized repair; specific-work exception; job timers removed from UI in favor of quoted labor/additional-hours requests; full arrival and QC photo/video evidence. See repository status.md and docs/WINDOWS_UPDATE.md. User explicitly requires Windows verification, not Linux testing. Test-fee combination (tank195/lake325 versus diagnostic140) awaits the owner answer; do not assume it. Live-provider and production exclusions remain in force.
