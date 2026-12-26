export const OPERATIONS = {
  add: { label: 'Addition', symbol: '+', left: 'First addend', right: 'Second addend' },
  sub: { label: 'Subtraction', symbol: '−', left: 'Minuend', right: 'Subtrahend' },
  mul: { label: 'Multiplication', symbol: '×', left: 'First factor', right: 'Second factor' },
  div: { label: 'Division', symbol: '÷', left: 'Quotient', right: 'Divisor' }
};

export const OP_IDS = Object.keys(OPERATIONS);
export const DEFAULT_SETTINGS = {
  duration: 120,
  operations: {
    add: { enabled: true, left: [2, 100], right: [2, 100] },
    sub: { enabled: true, reverse: true, left: [4, 200], right: [2, 100] },
    mul: { enabled: true, left: [2, 12], right: [2, 100] },
    div: { enabled: true, reverse: true, left: [2, 100], right: [2, 12] }
  }
};

const oldDefaultRanges = {
  add: [2, 30], sub: [2, 30], mul: [2, 12], div: [2, 12]
};

export function isOldDefault(settings) {
  return settings.duration === 120 && OP_IDS.every(op => {
    const bounds = settings.operations[op];
    const expected = oldDefaultRanges[op];
    return bounds.enabled && !bounds.reverse &&
      bounds.left.every((value, index) => value === expected[index]) &&
      bounds.right.every((value, index) => value === expected[index]);
  });
}

export function activeOps(settings) {
  return OP_IDS.filter(op => settings.operations[op].enabled);
}

export function reverseSource(op) {
  return { sub: 'add', div: 'mul' }[op];
}

export function operationBounds(settings, op) {
  const bounds = settings.operations[op];
  const source = reverseSource(op);
  if (!source || !bounds.reverse) return bounds;
  const { left, right } = settings.operations[source];
  if (bounds.reverseWithSecondAddend) return { left, right, reverse: true };
  return { left: right, right: left, reverse: true };
}

export function recordedRoundSettings(round) {
  const { settings } = round;
  const { sub, div, mul } = settings.operations;
  const previousSubtraction = sub.enabled && sub.reverse && !round.subtractionUsesFirstAddend;
  const previousDivision = div.enabled && div.reverse && !round.divisionUsesFirstFactor;
  if (!previousSubtraction && !previousDivision) return settings;

  const operations = { ...settings.operations };
  // Keep the effective ranges of rounds played before each reverse rule was corrected.
  if (previousSubtraction) operations.sub = { ...sub, reverseWithSecondAddend: true };
  if (previousDivision) {
    operations.div = {
      enabled: true, reverse: false, left: mul.left, right: [Math.max(1, mul.right[0]), mul.right[1]]
    };
  }
  return { ...settings, operations };
}

export function displayedBounds(op, { left, right, reverse }) {
  const [firstMin, firstMax] = left;
  const [secondMin, secondMax] = right;
  if (op === 'div') {
    const divisorMin = Math.max(1, secondMin);
    return {
      left: [firstMin * divisorMin, firstMax * secondMax],
      right: [divisorMin, secondMax],
      answer: left
    };
  }
  if (op === 'sub' && reverse) {
    return {
      left: [firstMin + secondMin, firstMax + secondMax],
      right,
      answer: left
    };
  }
  if (op === 'sub') {
    return {
      left: [Math.max(firstMin, secondMin), firstMax],
      right: [secondMin, Math.min(firstMax, secondMax)],
      answer: [Math.max(0, firstMin - secondMax), firstMax - secondMin]
    };
  }
  return { left, right };
}

export function inBounds(op, bounds, item) {
  const first = op === 'sub' && bounds.reverse ? item.answer : item.a;
  const { left, right } = bounds;
  return first >= left[0] && first <= left[1] && item.b >= right[0] && item.b <= right[1] &&
    (op !== 'div' || item.b > 0);
}

export function settingsError(settings) {
  if (!Number.isInteger(settings.duration) || settings.duration < 5 || settings.duration > 3600) {
    return 'Choose a round length from 5 to 3,600 seconds.';
  }
  const operations = activeOps(settings);
  if (!operations.length) return 'Enable at least one operation.';
  for (const op of operations) {
    const { left, right, reverse } = operationBounds(settings, op);
    const label = OPERATIONS[op].label;
    for (const [range, minimum] of [[left, 0], [right, op === 'div' && !reverse ? 1 : 0]]) {
      if (range.some(value => !Number.isInteger(value) || value < minimum || value > 999)) {
        return `${label} needs whole-number bounds from ${minimum} to 999.`;
      }
      if (range[0] > range[1]) return `${label} needs each minimum to be at most its maximum.`;
    }
    if (op === 'div' && reverse && right[1] === 0) {
      return 'Reverse division needs at least one nonzero first factor in the multiplication range.';
    }
    if (op === 'sub' && !reverse && left[1] < right[0]) {
      return 'Subtraction needs ranges that allow at least one nonnegative answer.';
    }
  }
  return '';
}

export function presetKey(settings) {
  return JSON.stringify([
    settings.duration,
    activeOps(settings).map(op => {
      const { left, right, reverse } = operationBounds(settings, op);
      if (op === 'sub' && reverse) return [op, ...left, ...right, 'reverse'];
      if (op === 'div' && reverse) return [op, ...left, Math.max(1, right[0]), right[1]];
      return [op, ...left, ...right];
    })
  ]);
}

function regrouping(a, b, subtract) {
  let count = 0;
  let previous = 0;
  let acrossZero = false;
  while (a || b) {
    const digit = a % 10;
    const other = b % 10;
    const next = subtract ? digit - previous < other : digit + other + previous >= 10;
    if (subtract && previous && digit === 0 && next) acrossZero = true;
    count += Number(next);
    previous = Number(next);
    a = Math.floor(a / 10);
    b = Math.floor(b / 10);
  }
  return { count, acrossZero };
}

export function problem(op, a, b) {
  let left = a;
  let right = b;
  let answer;
  let pattern;
  let band;
  let fact = '';
  const size = String(Math.max(a, b)).length;
  if (op === 'add' || op === 'sub') {
    const subtract = op === 'sub';
    const { count, acrossZero } = regrouping(a, b, subtract);
    answer = subtract ? a - b : a + b;
    pattern = subtract
      ? acrossZero ? 'Borrow across zero' : ['No borrow', 'One borrow', 'Multiple borrows'][Math.min(count, 2)]
      : ['No carry', 'One carry', 'Multiple carries'][Math.min(count, 2)];
    band = acrossZero ? 3 : Math.min(3, size - 1 + count);
  } else {
    const simple = Math.min(a, b) <= 1 || a === 10 || b === 10;
    const table = Math.max(a, b) <= 12;
    pattern = simple ? '0, 1 or 10 facts' : table ? 'Times-table facts' : size === 2
      ? 'Two-digit factors' : 'Three-digit factors';
    band = simple ? 0 : table ? 1 : size === 2 ? 2 : 3;
    if (op === 'div') {
      left = a * b;
      answer = a;
      fact = `div:${a}:${b}`;
    } else {
      answer = a * b;
      fact = `mul:${Math.min(a, b)}:${Math.max(a, b)}`;
    }
  }
  return { op, a, b, left, right, answer, pattern, band, size, fact, key: `${op}:${a}:${b}` };
}

export function problemFromRanges(op, a, b, reverse) {
  return problem(op, op === 'sub' && reverse ? a + b : a, b);
}

function sampler(op, bounds) {
  const { left, right, reverse } = bounds;
  const rightMin = op === 'div' ? Math.max(1, right[0]) : right[0];
  const rows = [];
  let count = 0;
  for (let a = left[0]; a <= left[1]; a += 1) {
    const last = op === 'sub' && !reverse ? Math.min(a, right[1]) : right[1];
    const length = last - rightMin + 1;
    if (length > 0) {
      rows.push({ a, start: count });
      count += length;
    }
  }

  function at(index) {
    let start = 0;
    let end = rows.length - 1;
    while (start < end) {
      const middle = Math.ceil((start + end) / 2);
      if (rows[middle].start <= index) start = middle;
      else end = middle - 1;
    }
    const row = rows[start];
    return problemFromRanges(op, row.a, rightMin + index - row.start, reverse);
  }

  return { count, at };
}

function pick(items, random) {
  return items[Math.floor(random() * items.length)];
}

function samplePool(source, op, bounds, history) {
  if (source.count <= 1800) {
    return Array.from({ length: source.count }, (_, index) => source.at(index));
  }

  const pool = new Map();
  const { left, right, reverse } = bounds;
  function add(a, b) {
    if (a >= left[0] && a <= left[1] && b >= right[0] && b <= right[1] &&
        (op !== 'sub' || reverse || a >= b) && (op !== 'div' || b > 0)) {
      const item = problemFromRanges(op, a, b, reverse);
      pool.set(item.key, item);
    }
  }

  // Keep sparse arithmetic patterns represented even when bounds cover several hundred values.
  const landmarks = [0, 1, 2, 3, 5, 8, 9, 10, 11, 12, 19, 20, 21, 29, 30, 49, 50, 51, 89,
    90, 98, 99, 100, 101, 109, 110, 199, 200, 201, 499, 500, 501, 899, 900, 989, 990, 999];
  for (const a of new Set([...landmarks, ...left])) {
    for (const b of new Set([...landmarks, ...right])) add(a, b);
  }
  for (const attempt of history) {
    add(op === 'sub' && reverse ? attempt.answer : attempt.a, attempt.b);
    if (op === 'mul') add(attempt.b, attempt.a);
  }
  for (let slot = 0; slot < 1800; slot += 1) {
    const item = source.at(Math.floor((slot + 0.5) / 1800 * source.count));
    pool.set(item.key, item);
  }
  return [...pool.values()];
}

export function median(values) {
  if (!values.length) return null;
  const ordered = [...values].sort((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

export function stats(attempts) {
  const solved = attempts.filter(attempt => attempt.outcome === 'solved');
  const skips = attempts.filter(attempt => attempt.outcome === 'skip').length;
  return {
    solved: solved.length,
    skips,
    attempts: solved.length + skips,
    median: median(solved.map(attempt => attempt.ms)),
    edits: attempts.reduce((sum, attempt) => sum + (attempt.edits || 0), 0)
  };
}

export function roundPace(round) {
  return stats(round.attempts).solved * 60 / round.settings.duration;
}

export function performanceMetrics(rounds) {
  const attempts = rounds.flatMap(round => round.attempts);
  const record = stats(attempts);
  const times = attempts.filter(item => item.outcome === 'solved').map(item => item.ms).sort((a, b) => a - b);
  const seconds = rounds.reduce((total, round) => total + round.settings.duration, 0);
  return {
    ...record,
    pace: seconds ? record.solved * 60 / seconds : null,
    tail: times.length >= 10 ? times[Math.ceil(times.length * 0.9) - 1] : null,
    skipRate: record.attempts ? 100 * record.skips / record.attempts : null
  };
}

function group(items, keyFor) {
  const groups = new Map();
  for (const item of items) {
    const key = keyFor(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

export function patternKey(item) {
  return `${item.op}:${item.size}:${item.pattern}`;
}

export function factLabel(key) {
  const [op, first, second] = key.split(':');
  return op === 'mul' ? `${first} × ${second}` : `${first * second} ÷ ${second}`;
}

export function evidence(attempts) {
  const byFact = group(attempts.filter(item => item.fact), item => item.fact);
  const byPattern = group(attempts, patternKey);
  const byPeer = group(attempts, item => `${item.op}:${item.size}:${item.band}:${item.pattern}`);
  const bySize = group(attempts, item => `${item.op}:${item.size}`);

  function assess(items, peers) {
    const record = stats(items);
    const baseline = stats(peers);
    const rounds = new Set(items.map(item => item.roundId)).size;
    const enough = record.attempts >= 4 && rounds >= 2;
    const peerTime = baseline.solved >= 4 ? baseline.median : null;
    const delay = peerTime && record.median ? record.median - peerTime : null;
    const relative = delay === null ? 0 : Math.max(0, delay / peerTime);
    const slow = relative >= 0.25 && delay >= 250;
    const skipRate = record.skips / Math.max(1, record.attempts);
    const peerSkipRate = baseline.skips / Math.max(1, baseline.attempts);
    const repeatedSkips = record.skips >= 2 && skipRate >= peerSkipRate + 0.2;
    return {
      ...record, delay, peerTime, enough, rounds, peerSolved: baseline.solved,
      strength: enough && (slow || repeatedSkips)
        ? Math.min(0.9, relative) + Math.min(0.6, skipRate) + 0.2 : 0
    };
  }

  const facts = new Map();
  for (const [key, items] of byFact) {
    const sample = items[0];
    const peers = byPeer.get(`${sample.op}:${sample.size}:${sample.band}:${sample.pattern}`);
    facts.set(key, {
      ...assess(items, peers.filter(item => item.fact !== key)),
      label: factLabel(key), op: sample.op
    });
  }
  const patterns = new Map();
  for (const [key, items] of byPattern) {
    const sample = items[0];
    const peers = bySize.get(`${sample.op}:${sample.size}`);
    patterns.set(key, {
      ...assess(items, peers.filter(item => item.pattern !== sample.pattern)),
      label: sample.pattern, detail: `${sample.size}-digit range`, op: sample.op
    });
  }
  return { facts, patterns };
}

export function historicalAttempts(rounds) {
  return [...rounds].sort((a, b) => a.endedAt - b.endedAt).flatMap(round =>
    round.attempts.map(attempt => ({ ...attempt, roundId: round.id })));
}

export const BAND_NAMES = ['Foundations', 'Core', 'Advanced', 'Challenge'];

function fluencySample(history, band) {
  const counts = new Map();
  const sample = [];
  for (let index = history.length - 1; index >= 0 && sample.length < 10; index -= 1) {
    const item = history[index];
    if (item.band !== band) continue;
    const used = counts.get(item.roundId) || 0;
    if (used >= 7) continue;
    sample.push(item);
    counts.set(item.roundId, used + 1);
  }
  return { sample, roundCount: counts.size };
}

export function adaptiveStage(op, available, history) {
  const bands = [...available].sort((a, b) => a - b);
  const earliest = history.filter(item => item.outcome === 'solved' && item.band === bands[0]).slice(0, 20);
  const earlyPace = earliest.length >= 4 ? median(earliest.map(item => item.ms)) : null;
  const defaults = { add: 2200, sub: 2400, mul: 2300, div: 2600 };
  const base = earlyPace === null ? defaults[op] : Math.max(850, Math.min(6500, earlyPace * 1.3));
  const targetFor = band => Math.round(base * (1 + 0.25 * (band - bands[0])));
  const mastered = [];
  const promotions = [];
  let current = bands[0];
  let recent = [];
  let fluent = 0;
  let roundCount = 0;
  let trials = [];
  let timelyTrials = 0;
  const timely = (item, band) => item.outcome === 'solved' && item.ms <= targetFor(band);
  for (const [index, band] of bands.entries()) {
    current = band;
    const fluency = fluencySample(history, band);
    recent = fluency.sample;
    roundCount = fluency.roundCount;
    fluent = recent.filter(item => timely(item, band)).length;
    trials = [];
    timelyTrials = 0;
    if (recent.length < 10 || fluent < 8 || roundCount < 2) break;
    mastered.push(band);
    const harder = bands[index + 1];
    if (harder === undefined) break;
    trials = history.filter(item => item.band === harder).slice(-4);
    timelyTrials = trials.filter(item => timely(item, harder)).length;
    if (trials.length < 4 || timelyTrials < 3) break;
    promotions.push({ from: band, to: harder, fluent, target: targetFor(band),
      timelyTrials, trialTarget: targetFor(harder) });
  }

  const next = bands[bands.indexOf(current) + 1] ?? null;
  return {
    current, next, mastered, promotions, target: targetFor(current), attempts: recent.length, fluent, roundCount,
    trials: trials.length, timelyTrials, trialTarget: next === null ? null : targetFor(next), trialReady: next !== null && mastered.includes(current)
  };
}

const CHALLENGE_PRIOR_MS = {
  add: [1150, 1700, 2400, 3500],
  sub: [1250, 1850, 2700, 3900],
  mul: [1100, 2000, 4000, 7800],
  div: [1250, 2250, 4250, 8000]
};

function challengeFact(item) {
  if (item.fact) return item.fact;
  if (item.op === 'add') return `add:${Math.min(item.a, item.b)}:${Math.max(item.a, item.b)}`;
  return item.key;
}

function challengeShape(item) {
  const digits = [String(item.a).length, String(item.b).length];
  if (item.op === 'add' || item.op === 'mul') digits.sort();
  return `${item.op}:${item.pattern}:${item.band}:${digits.join('x')}`;
}

function challengePrior(item) {
  const base = CHALLENGE_PRIOR_MS[item.op][item.band];
  const shortcut = (item.op === 'mul' || item.op === 'div') && (item.a === 100 || item.b === 100);
  return shortcut ? base * 0.45 : base;
}

function addChallengeObservation(bucket, key, item, weight, nominal) {
  let record = bucket.get(key);
  if (!record) {
    record = { count: 0, solved: 0, skipped: 0, solveRatio: 0, skipMs: 0 };
    bucket.set(key, record);
  }
  const ms = Math.max(125, Math.min(item.ms, Math.max(8000, nominal * 5)));
  record.count += 1;
  if (item.outcome === 'solved') {
    record.solved += weight;
    record.solveRatio += weight * ms / nominal;
  } else {
    record.skipped += weight;
    record.skipMs += weight * ms;
  }
}

function blendChallengeEstimate(prior, data, strength, nominal) {
  if (!data) return prior;
  return {
    chance: (prior.chance * strength + data.solved) / (strength + data.solved + data.skipped),
    solveMs: (prior.solveMs * strength + data.solveRatio * nominal) / (strength + data.solved),
    skipMs: (prior.skipMs * strength + data.skipMs) / (strength + data.skipped)
  };
}

function predictedChallengePace({ chance, solveMs, skipMs }, remainingMs = Infinity) {
  // A correct answer scores one point. Skipping only spends time.
  const time = Math.max(1, remainingMs);
  const expectedPoints = chance * Math.min(1, time / solveMs);
  const expectedTime = chance * Math.min(time, solveMs) + (1 - chance) * Math.min(time, skipMs);
  return expectedPoints * 60000 / expectedTime;
}

function createChallengeGenerator(settings, operations, sources, rounds, random) {
  const operationData = new Map();
  const shapeData = new Map();
  const factData = new Map();
  const eligibleHistory = new Map(operations.map(op => [op, new Map()]));
  const boundsByOp = new Map(operations.map(op => [op, operationBounds(settings, op)]));
  const history = [...rounds].sort((first, second) => first.endedAt - second.endedAt);

  // Let every round contribute, while recent play has more influence.
  for (const [index, round] of history.entries()) {
    const weight = 0.2 + 0.8 * 2 ** (-(history.length - 1 - index) / 32);
    for (const item of round.attempts) {
      if (!CHALLENGE_PRIOR_MS[item.op] || !Number.isFinite(item.ms) ||
          (item.outcome !== 'solved' && item.outcome !== 'skip')) continue;
      const nominal = challengePrior(item);
      const fact = challengeFact(item);
      addChallengeObservation(operationData, item.op, item, weight, nominal);
      addChallengeObservation(shapeData, challengeShape(item), item, weight, nominal);
      addChallengeObservation(factData, fact, item, weight, nominal);
      const eligible = eligibleHistory.get(item.op);
      if (eligible) {
        const bounds = boundsByOp.get(item.op);
        if (inBounds(item.op, bounds, item)) {
          eligible.set(item.key, item);
        } else if (item.op === 'add' || item.op === 'mul') {
          const swapped = problem(item.op, item.b, item.a);
          if (inBounds(item.op, bounds, swapped)) eligible.set(swapped.key, swapped);
        }
      }
    }
  }

  const candidates = new Map();
  for (const op of operations) {
    const pool = samplePool(sources.get(op), op, boundsByOp.get(op), eligibleHistory.get(op).values());
    for (const item of pool) {
      const fact = challengeFact(item);
      if (candidates.has(fact)) continue;
      const nominal = challengePrior(item);
      const shape = shapeData.get(challengeShape(item));
      const exact = factData.get(fact);
      let estimate = { chance: 0.96, solveMs: nominal, skipMs: Math.min(2200, nominal) };
      estimate = blendChallengeEstimate(estimate, operationData.get(op), 12, nominal);
      estimate = blendChallengeEstimate(estimate, shape, 7, nominal);
      estimate = blendChallengeEstimate(estimate, exact, 4, nominal);
      candidates.set(fact, {
        item, estimate, pace: predictedChallengePace(estimate), tie: random(),
        exactCount: exact?.count || 0, similarCount: shape?.count || 0
      });
    }
  }

  const ranked = [...candidates.values()].sort((first, second) =>
    first.pace - second.pace || first.tie - second.tie);
  const longestEstimate = ranked.reduce((max, entry) =>
    Math.max(max, entry.estimate.solveMs, entry.estimate.skipMs), 0);
  let available = [];

  function next(remainingMs = Infinity) {
    // Avoid handing out the same fact repeatedly while there are alternatives.
    if (!available.length) available = [...ranked];
    let choice = 0;
    if (remainingMs < longestEstimate) {
      let lowest = Infinity;
      for (const [index, entry] of available.entries()) {
        const pace = predictedChallengePace(entry.estimate, remainingMs);
        if (pace < lowest) {
          choice = index;
          lowest = pace;
        }
      }
    }
    const [entry] = available.splice(choice, 1);
    return {
      ...entry.item, selection: 'challenge',
      prediction: {
        pace: predictedChallengePace(entry.estimate, remainingMs),
        exactCount: entry.exactCount, similarCount: entry.similarCount
      }
    };
  }

  return { next, stages: {}, focus: [] };
}

export function createRoundGenerator(settings, mode, rounds = [], random = Math.random) {
  const operations = activeOps(settings);
  const sources = new Map(operations.map(op => [op, sampler(op, operationBounds(settings, op))]));
  if (mode === 'challenge') return createChallengeGenerator(settings, operations, sources, rounds, random);

  const plans = {};
  const focus = new Map();
  const recentKeys = [];
  const operationQueue = [];

  if (mode === 'adaptive') {
    const history = group(historicalAttempts(rounds.filter(round => round.mode !== 'challenge')), item => item.op);
    for (const op of operations) {
      const bounds = operationBounds(settings, op);
      const recent = (history.get(op) || []).filter(item => inBounds(op, bounds, item));
      const pool = samplePool(sources.get(op), op, bounds, recent.slice(-500));
      const byBand = group(pool, item => item.band);
      const stage = adaptiveStage(op, byBand.keys(), recent);
      const { facts, patterns } = evidence(recent.slice(-280));
      const weak = pool
        .filter(item => item.band <= stage.current || item.band === stage.next)
        .map(item => {
          const fact = facts.get(item.fact);
          const pattern = patterns.get(patternKey(item));
          const signal = (fact?.strength || 0) > (pattern?.strength || 0) ? fact : pattern;
          return { item, signal };
        })
        .filter(entry => entry.signal?.strength > 0);
      const byFocus = group(weak, entry => entry.signal);
      for (const signal of byFocus.keys()) focus.set(signal, { ...signal });
      plans[op] = { byBand, stage, byFocus, signals: [...byFocus.keys()] };
    }
  }

  const stageSnapshot = Object.fromEntries(Object.entries(plans).map(([op, value]) => [op, value.stage]));

  function fresh(items) {
    const candidates = items.filter(item => !recentKeys.includes(item.key) &&
      (!item.fact || !recentKeys.includes(item.fact)));
    return pick(candidates.length ? candidates : items, random);
  }

  function next() {
    if (!operationQueue.length) operationQueue.push(...operations);
    const [op] = operationQueue.splice(Math.floor(random() * operationQueue.length), 1);
    const source = sources.get(op);
    let selected;
    let selection = 'mixed';
    const plan = plans[op];
    if (plan) {
      const roll = random();
      if (roll < 0.34 && plan.signals.length) {
        const total = plan.signals.reduce((sum, signal) => sum + signal.strength, 0);
        let ticket = random() * total;
        const signal = plan.signals.find(candidate => (ticket -= candidate.strength) < 0) || plan.signals.at(-1);
        const entries = plan.byFocus.get(signal);
        const options = entries.map(entry => entry.item);
        const available = options.filter(item => !recentKeys.includes(item.key) &&
          (!item.fact || !recentKeys.includes(item.fact)));
        if (available.length) {
          selected = pick(available, random);
          selection = 'focus';
        }
      }
      if (!selected && roll >= 0.72 && roll < 0.87 && plan.stage.trialReady) {
        selected = fresh(plan.byBand.get(plan.stage.next));
        selection = 'probe';
      }
      if (!selected && roll < 0.87) {
        selected = fresh(plan.byBand.get(plan.stage.current));
        selection = 'standard';
      }
    }
    if (!selected) {
      selected = source.at(Math.floor(random() * source.count));
      if (source.count > 1 && selected.key === recentKeys[0]) {
        selected = source.at(Math.floor(random() * source.count));
      }
    }
    recentKeys.unshift(selected.key, selected.fact);
    recentKeys.length = Math.min(recentKeys.length, 10);
    return { ...selected, selection };
  }

  return {
    next,
    stages: stageSnapshot,
    focus: [...focus.values()].sort((a, b) => b.strength - a.strength).slice(0, 10)
  };
}
