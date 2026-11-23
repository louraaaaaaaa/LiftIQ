// Words and units for the two analysis methods: "pulse" (cable stack, m/s and cm) and "tilt" (rotary mount, deg/s and deg).
// The stored fields keep their pulse names (vPeak, upstrokeCm); only what the person reads changes.
const PULSE = {
  method: "pulse", speedName: "Mean peak velocity", speedUnit: "m/s", lossName: "Velocity loss", lenName: "Mean up-stroke",
  lenUnit: "cm", lenNote: " (est.)", firstPull: "setup pull", firstPullLong: "The first, longer pull looks like a setup pull",
  chartUnit: "m/s", chartLabel: "Vertical velocity of the plate during the set, with each detected pull numbered", lenDigits: 0, speedDigits: 2,
};
const TILT = {
  method: "tilt", speedName: "Mean peak angular speed", speedUnit: "°/s", lossName: "Speed loss", lenName: "Mean range of motion",
  lenUnit: "°", lenNote: "", firstPull: "pull from rest", firstPullLong: "The first pull starts from rest (you pulling the bar into position)",
  chartUnit: "°", chartLabel: "Tilt angle of the sensor during the set, with each detected rep numbered", lenDigits: 0, speedDigits: 0,
};

/** Labels for a set or analysis: anything that says "tilt" is rotary, everything else (old sets included) is pulse. */
export function labelsFor(methodOrSet) {
  const m = typeof methodOrSet === "string" ? methodOrSet : methodOrSet?.analysisMethod ?? methodOrSet?.method;
  return m === "tilt" ? TILT : PULSE;
}

/** The mount to analyse a stored set with: what it was analysed with, never a fresh guess. */
export function mountOfSet(set) {
  return set?.analysisMethod === "tilt" ? "rotary" : "stack";
}
