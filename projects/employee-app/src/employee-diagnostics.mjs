// New, explicitly selected intake policy only. Historical agreements are untouched.
export const diagnosticFeeCents=14000;
export function installDiagnosticPolicy(db){db.exec(`CREATE TABLE IF NOT EXISTS employee_diagnostic_intakes(work_order_id INTEGER PRIMARY KEY REFERENCES work_orders(id),mode TEXT NOT NULL CHECK(mode IN ('diagnostic','specific_work')),fee_cents INTEGER NOT NULL CHECK(fee_cents IN (0,14000)),requested_work TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TRIGGER IF NOT EXISTS employee_diagnostic_intake_immutable BEFORE UPDATE ON employee_diagnostic_intakes BEGIN SELECT RAISE(ABORT,'Diagnostic intake agreement retained'); END;
CREATE TRIGGER IF NOT EXISTS employee_diagnostic_intake_retained BEFORE DELETE ON employee_diagnostic_intakes BEGIN SELECT RAISE(ABORT,'Diagnostic intake agreement retained'); END;`);}
export function diagnosticIntake(db,id){if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='employee_diagnostic_intakes' AND type='table'").get())return null;const row=db.prepare('SELECT * FROM employee_diagnostic_intakes WHERE work_order_id=?').get(id);return row?{mode:row.mode,feeCents:row.fee_cents,requestedWork:row.requested_work,waiver:'Diagnostic fee waived if repairs are authorized with AZ Jet Ski & Powersports.'}:null;}
export function prepareDiagnosticIntake(body){
 if(body.diagnostic_mode===undefined)return body;
 if(String(body.complaint||'').trim().length<3)throw Object.assign(Error('Record the customer complaint before creating this intake'),{status:400});
 if(!['diagnostic','specific_work'].includes(body.diagnostic_mode))throw Object.assign(Error('Choose diagnostics or specific work without diagnostics'),{status:400});
 const requested=String(body.requestedWork||'').trim();
 if(body.diagnostic_mode==='specific_work'&&requested.length<5)throw Object.assign(Error('Describe the specific work requested without diagnostics'),{status:400});
 return {...body,estimate_total:body.diagnostic_mode==='diagnostic'?140:0,requestedWork:requested};
}
export function recordDiagnosticIntake(db,id,body){if(body.diagnostic_mode===undefined)return;db.prepare('INSERT INTO employee_diagnostic_intakes(work_order_id,mode,fee_cents,requested_work) VALUES(?,?,?,?)').run(id,body.diagnostic_mode,body.diagnostic_mode==='diagnostic'?diagnosticFeeCents:0,String(body.requestedWork||'').slice(0,3000));}
export const unexpectedLaborTerms=Object.freeze(['The estimate assumes normal access and disassembly. Broken or seized fasteners, corrosion or stripped threads, prior improper repairs or modifications, concealed damage discovered during disassembly, and unexpected access or disassembly work may require additional labor or parts.','We will document unexpected conditions and request approval for the additional hours and cost before exceeding the agreed scope or spending limit. This acknowledgment is not blanket authorization for unlimited charges.']);
export function diagnosticTerms(policy,kind){if(!policy)return null;return policy.mode==='specific_work'?[
 'Customer requests the specific work listed here without diagnostic service: '+policy.requestedWork,
 'No diagnostic service or diagnostic fee is authorized by this intake. Obtain a separate signed authorization before adding diagnostics.',
]:[
 'Diagnostic service is the initial estimate: $140.00. Customer authorization is required before diagnostic work begins.',
 'The $140.00 diagnostic fee is required for diagnostic service unless the customer requests specific work without diagnostics.',
 'The diagnostic fee will be waived if repairs are authorized with AZ Jet Ski & Powersports. It is not added to the authorized repair total.',
 ...(['repair_estimate','supplemental_approval'].includes(kind)?['By accepting this repair authorization, the diagnostic fee is waived. The displayed full repair estimate excludes a separate diagnostic fee.']:[]),
 'Intake acknowledgment records the fee disclosure and condition. Diagnostic work and repairs require their respective separate signed authorizations.'
];}
