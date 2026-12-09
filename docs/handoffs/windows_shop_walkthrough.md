# Windows shop walkthrough

## What staff see

| Starting point | First actions | How to return |
| --- | --- | --- |
| Shop desktop | Sales / POS and Calendar have equal prominence. Check in and Jobs are always in the front-desk menu. | Use Back for the previous shop screen or Shop desktop for the launcher. |
| Calendar | Choose or create the customer, enter the appointment, then open Scheduled arrivals on the shop date. A scheduled intake carries the appointment and customer into the repair. | Back returns to the selected date. Opening the appointment again shows its saved repair. |
| Intake and Jobs | Confirm the customer and machine, record the complaint and diagnostic choice, then review. The job identifies the machine, customer and next action before its detailed sections. | Return to the job list or originating queue. Back and Forward also work between job sections. |
| Technician and QC | My Jobs leads to the assigned machine. Findings, parts and QC stay with that repair. The QC screen distinguishes queued captures from media accepted by the server. | The QC return control opens the same job's quality-control section. |
| Sales and Billing | A new counter sale starts with adding a part. In Billing, select a repair to see its balance, invoices and authorizations. | Returning from a sale or a customer opens its originating list. Historical receipt search retains the results page within the same visit. |
| Management | More groups customer and vehicle records, shop operations, accounts and administration. Parts and read-only users have menus specific to their access. | Individual tabs and selected records have their own browser history entries. |

## Scope of verification

The Windows workflow creates fictional records in isolated databases. The click-through audit checks visible controls, exact records and destinations, focus and scroll-width behavior, browser Back and Forward, blocked actions and recovery after a lost response. The persistent employee suite independently checks check-in, evidence, signatures, QC, paid and unpaid pickup, restart and restore. The archive paging check uses fictional historical receipts.

Phone-width screenshots come from the Windows browsers. Physical phones and cameras, office printers and terminals, live provider connections and production data need separate acceptance at the shop. Google Calendar appointments in this walkthrough are local test appointments. The Google setup screen and the disabled provider controls are included in the review.

## Windows results

Version `11.2.0-employee-test.4` was verified at commit `0575c222081232da9c4d69326bbf790a92740109` on Windows Server 2025. The Windows runner used Chromium 151.0.7922.34 and Microsoft Edge 158.0.4370.45, with desktop and 390-pixel-wide viewports. [Tested commit](https://github.com/blockaystudio/AzJetSki-Controller/commit/0575c222081232da9c4d69326bbf790a92740109) · [Windows run](https://github.com/blockaystudio/AzJetSki-Controller/actions/runs/48297804394)

| Check | Result |
| --- | --- |
| Browser navigation | 21 of 21 scenarios passed in each browser, with 119 recorded workflow steps per browser and zero unexpected errors. |
| All staff menu destinations | The owner opened every destination in More. Additional sessions checked front-desk, technician, manager, advisor, parts and read-only access. |
| Data entry | Created a customer and vehicle, tested a lost Calendar save response and its retry, booked the appointment and created its linked repair. The specific-work intake retained its zero diagnostic estimate without recording premature physical arrival. |
| Intake and media | Corrected a validation error and confirmed it cleared on review. Saving the VIN photo identified the meter reading/photo and walk-around video still needed. Direct photo and video capture, upload acceptance, exceptions and restore passed with synthetic media. |
| Sales, finance and records | Opened counter sales, balances, the payment ledger, historical receipts, accounting and reports. Exported real local CSVs. Tested retaining the selected repair, historical results page and reporting date when navigating. |
| Owner phone | At 390 pixels, the two work-order actions were distinct and fully clickable. Billing opened the selected work order and Back restored its owner detail. |
| Runtime and package | 428 of 428 native module tests passed. All nine persistent employee groups passed. The extracted Windows ZIP started from its CMD launcher and retained its records and credentials across restart. |

The evidence artifact contains the machine-readable navigation report, the shop verification report and 65 Windows screenshots, including desktop and narrow-width contact sheets. [Windows evidence artifact](https://github.com/blockaystudio/AzJetSki-Controller/actions/runs/48297804394/artifacts/16282730173)

The release ZIP was verified against its published SHA-256 and the hashes in its build manifest. The shop’s existing Drive download now contains the same bytes. [Windows ZIP and checksum](https://github.com/blockaystudio/AzJetSki-Controller/releases/tag/employee-windows-test-48297804394)
