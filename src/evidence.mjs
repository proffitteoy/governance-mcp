const SHA = /^[a-f0-9]{40}$/;
const KEYS = ["apiSha", "webSha", "checkSha"];

function validateTarget(target) {
  if (!target || !KEYS.every(key => typeof target[key] === "string" && SHA.test(target[key]))) {
    throw new TypeError("Expected full API, Web and check revision hashes");
  }
}

function matches(left, right) {
  return KEYS.every(key => left[key] === right[key]);
}

// Construct once per project from operator-reviewed CI records.
// The caller only controls target and report in the returned API.
export function createEvaluator(reviewed = []) {
  const records = reviewed.map(record => {
    validateTarget(record);
    if (!["passed", "failed"].includes(record.status) ||
        typeof record.source !== "string" ||
        !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/[1-9]\d*\/job\/[1-9]\d*$/.test(record.source)) {
      throw new TypeError("Expected a reviewed job and its conclusion");
    }
    return { ...record };
  });
  return function evaluate(target, report) {
    validateTarget(target);
    const hits = records.filter(record => matches(target, record));
    const sources = hits.map(record => record.source);
    if (hits.some(record => record.status === "failed")) return { status: "failed", sources };
    if (hits.length) return { status: "passed", sources };
    if (report && matches(target, report)) return { status: "caller_report_unverified", sources };
    return { status: "target_uncovered", sources };
  };
}
