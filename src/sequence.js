/** Problems with the steps, in words the assistant can act on. Empty when they are fine. */
export function checkSteps(steps) {
  const problems = [];
  let anchor = null; // the latest step everyone gets
  let used = new Set();
  steps.forEach((s, i) => {
    const n = i + 1;
    const before = steps[i - 1];
    if (before && s.day < before.day) problems.push(`Step ${n} is on an earlier day than the step before it.`);
    if (before && s.day === before.day && s.time && before.time && s.time < before.time) problems.push(`Step ${n} is at an earlier time than the step before it.`);
    if (s.when === 'everyone') { anchor = s; used = new Set(); return; }
    if (!anchor) problems.push(`Step ${n} depends on opening an earlier email, but no earlier step goes to everyone.`);
    else if (s.day <= anchor.day) problems.push(`Step ${n} must be at least one day after the email it depends on.`);
    if (used.has(s.when)) problems.push(`Step ${n} repeats "${s.when}" for the same earlier email.`);
    used.add(s.when);
  });
  return problems;
}

/** Position of the email that an if_opened or if_not_opened step looks at. */
export const anchorOf = (steps, index) => steps.findLastIndex((s, i) => i < index && s.when === 'everyone');
