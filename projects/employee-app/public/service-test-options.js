// Catalog and disclosure text only. Never creates an invoice or charge.
export const serviceTestOptions=Object.freeze({
 lake:Object.freeze({label:'Lake test',priceCents:32500,recommended:true,disclaimer:'A lake test is recommended for more thorough verification under actual on-water conditions. Where safe and practical, it can assess speed, acceleration, turns under load and sustained operation. No test guarantees that every intermittent fault will be found.'}),
 tank:Object.freeze({label:'Tank test',priceCents:19500,recommended:false,disclaimer:'A tank test is a stationary, limited verification. It cannot fully reproduce actual top speed or planing, acceleration, turns and handling under load, propulsion or cavitation behavior that occurs only underway, sustained on-water load and temperature, or intermittent faults tied to water and operating conditions. Passing a tank test does not guarantee on-water performance or that every fault has been found. We recommend a lake test for more thorough verification.'})
});
export function quotedServiceTest(items=[]){
 const choices=Object.keys(serviceTestOptions).map(choice=>({choice,lines:items.filter(item=>new RegExp('\\b'+choice+'[ _-]+test\\b','i').test(String(item.description||'')+' '+String(item.item||'')))})).filter(item=>item.lines.length);
 if(choices.length>1)throw Object.assign(Error('Quote one selected verification option: tank or lake, not both'),{status:400});
 if(!choices.length)return null;const {choice,lines}=choices[0],option=serviceTestOptions[choice];
 return {choice,label:option.label,catalogPriceCents:option.priceCents,quotedCents:Math.round(lines.reduce((sum,line)=>sum+Number(line.amount||0),0)*100),sourceLineIds:lines.map(line=>line.id),disclaimer:option.disclaimer};
}
export const serviceTestTerms=Object.freeze([
 'Verification options: Lake test $325 (recommended for more thorough verification), or Tank test $195. Only a test explicitly listed in this itemized approved quote is authorized; this disclosure does not add a service or fee.',
 serviceTestOptions.tank.disclaimer,
 serviceTestOptions.lake.disclaimer
]);
