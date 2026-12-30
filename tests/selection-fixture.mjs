import { govern } from "../src/coordinator.mjs";

// Existing workflow tests exercise later stages using a fixed, explicit test policy.
// Tests of the actual prompt and check validation call govern directly.
export const testChoice={mode:"required",policy:"fixture/mandatory-checks"};
export const observedChecks=checkpoint=>checkpoint.selection.ids.map(id=>({
  id,status:"passed",summary:"Synthetic check "+id,evidence:["fixture://checks/"+id],
}));

function withChecks(input) {
  if(!input || typeof input!=="object" || Array.isArray(input))return input;
  if(input.report && input.checkpoint?.selection?.ids)return {...input,report:{
    checkResults:observedChecks(input.checkpoint),...input.report,
  }};
  return {checkSelection:testChoice,...input};
}
export function governWithChecks(input,options) {
  return govern(Array.isArray(input?.targets)?{...input,targets:input.targets.map(withChecks)}:withChecks(input),options);
}
