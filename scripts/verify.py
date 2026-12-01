"""Offline, fixed-entry verification of a synthetic API and Web consumer."""
import hashlib
import inspect
import json
import sys
import unittest


def api():
    return {"score": 7}


def web(payload):
    return payload["score"]


def incompatible_web(payload):
    return payload.get("points")


def contract(consumer):
    class PairContract(unittest.TestCase):
        def test_score_reaches_consumer(self):
            self.assertEqual(consumer(api()), 7)
    return PairContract("test_score_reaches_consumer")


def revision(function):
    return hashlib.sha256(inspect.getsource(function).encode()).hexdigest()


def target(consumer):
    return {"api": revision(api), "web": revision(consumer), "check": revision(contract)}


def verify(request):
    if not isinstance(request, dict) or set(request) != {"mode", "target"}:
        raise ValueError("expected only mode and target")
    mode = request["mode"]
    pinned = request["target"]
    if mode not in ("plan", "run") or not isinstance(pinned, dict) or set(pinned) != {"api", "web", "check"}:
        raise ValueError("invalid request")
    if any(not isinstance(v, str) or len(v) != 64 or any(c not in "0123456789abcdef" for c in v) for v in pinned.values()):
        raise ValueError("expected full synthetic source SHA-256 digests")
    evidence = {"project": "synthetic", "stage": "score_contract", "target": pinned,
                "executed": False, "status": "target_uncovered"}
    consumer = next((f for f in (web, incompatible_web) if target(f) == pinned), None)
    if consumer is None:
        return evidence
    if mode == "plan":
        return dict(evidence, status="pending", entry="score_contract")
    result = unittest.TestResult()
    contract(consumer).run(result)
    status = "run_error" if result.errors else "failed" if result.failures else "passed"
    return dict(evidence, executed=True, status=status, tests=result.testsRun,
                assertions_failed=len(result.failures), errors=len(result.errors))


if __name__ == "__main__":
    if sys.argv[1:] == ["targets"]:
        print(json.dumps({"compatible": target(web), "incompatible": target(incompatible_web)}))
    elif len(sys.argv) == 1:
        try:
            result = verify(json.load(sys.stdin))
        except (ValueError, TypeError) as error:
            sys.exit(str(error))
        print(json.dumps(result))
        sys.exit({"failed": 1, "run_error": 2}.get(result["status"], 0))
    else:
        sys.exit("expected targets or a JSON request on stdin")
