function normalized(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return Number(value);
  return value;
}

function closeEnough(actual, expected, tolerance) {
  if (actual === null || expected === null) return actual === expected;
  const actualNumber = typeof actual === "number" ? actual : /^-?\d+(?:\.\d+)?$/.test(actual) ? Number(actual) : NaN;
  const expectedNumber = typeof expected === "number" ? expected : /^-?\d+(?:\.\d+)?$/.test(expected) ? Number(expected) : NaN;
  if (Number.isFinite(actualNumber) && Number.isFinite(expectedNumber)) return Math.abs(actualNumber - expectedNumber) <= tolerance;
  return String(actual) === String(expected);
}

export function resultsMatch(actual, expected, spec = {}) {
  if (actual.fields.length !== expected.fields.length || actual.rows.length !== expected.rows.length) return false;
  const tolerance = Number.isFinite(spec.numericTolerance) ? spec.numericTolerance : 0;
  const rows = (result) => result.rows.map((row) => row.map(normalized));
  const left = rows(actual);
  const right = rows(expected);
  if (spec.rowOrder === "sensitive") {
    return left.every((row, index) => row.every((value, column) => closeEnough(value, right[index][column], tolerance)));
  }
  const unmatched = [...right.keys()];
  for (const row of left) {
    const index = unmatched.find((candidate) => row.every((value, column) => closeEnough(value, right[candidate][column], tolerance)));
    if (index === undefined) return false;
    unmatched.splice(unmatched.indexOf(index), 1);
  }
  return unmatched.length === 0;
}
