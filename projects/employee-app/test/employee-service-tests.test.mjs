import test from 'node:test';
import assert from 'node:assert/strict';
import {serviceTestOptions,quotedServiceTest} from '../public/service-test-options.js';
test('tank and lake options disclose limits without changing quote amounts or adding charges',()=>{
 assert.equal(serviceTestOptions.lake.priceCents,32500);assert.equal(serviceTestOptions.tank.priceCents,19500);assert.equal(serviceTestOptions.lake.recommended,true);
 const items=[{id:1,description:'Tank test',type:'service',amount:195}];const before=JSON.stringify(items),selected=quotedServiceTest(items);assert.equal(selected.choice,'tank');assert.equal(selected.quotedCents,19500);assert.equal(JSON.stringify(items),before);assert.match(selected.disclaimer,/top speed/);assert.match(selected.disclaimer,/intermittent faults/);assert.equal(quotedServiceTest([{description:'Fuel tank repair',amount:100}]),null);
 assert.throws(()=>quotedServiceTest([...items,{description:'Lake test',amount:325}]),/not both/);
});
