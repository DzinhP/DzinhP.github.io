import {
  OPERATIONS, OP_IDS, DEFAULT_SETTINGS, BAND_NAMES, activeOps, settingsError, presetKey,
  createRoundGenerator, historicalAttempts, roundPace, stats, evidence, patternKey, factLabel,
  problemFromRanges, isOldDefault, operationBounds, recordedRoundSettings, displayedBounds, reverseSource, performanceMetrics
} from './trainer.js?v=challenge-1';
import { loadRounds, saveRound, loadSettings, saveSettings } from './storage.js';

const main = document.querySelector('#main');
const notice = document.querySelector('#notice');
const durationOptions = [[30, '30 sec'], [60, '1 min'], [120, '2 min'], [300, '5 min']];
const modes = {
  normal: { label: 'Normal', description: 'A steady mix to benchmark your pace.' },
  adaptive: { label: 'Adaptive', description: 'Targets weak spots and raises difficulty.' },
  challenge: { label: 'Challenge', description: 'Picks problems that can drive your score down.' }
};
const config = { settings: structuredClone(DEFAULT_SETTINGS), mode: 'normal', presets: [], presetId: '' };
const filters = { mode: 'normal', preset: '', heatOp: '', row: 0, column: 0, cell: '', metric: 'pace' };
const review = { id: '', sort: 'order', limit: 30 };
const sessionRounds = new Set();
let rounds = [];
let session = null;
let noticeTimer;
let storageAvailable = true;

try {
  const stored = loadSettings();
  if (stored?.settings && stored?.presets) {
    Object.assign(config, stored);
    if (!config.presetId && isOldDefault(config.settings)) {
      config.settings = structuredClone(DEFAULT_SETTINGS);
      persistSettings();
    }
  }
} catch {
  notify('Practice settings could not be loaded.');
}

try {
  rounds = await loadRounds();
} catch {
  storageAvailable = false;
  updateLocalNote();
}

function html(value) {
  return String(value).replace(/[&<>"']/g, character =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function clock(seconds) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function timing(milliseconds) {
  return milliseconds === null ? '—' : `${(milliseconds / 1000).toFixed(1)}s`;
}

function scorePace(pace) {
  return Number.isInteger(pace) ? String(pace) : pace.toFixed(1);
}

function modeName(mode) {
  return modes[mode]?.label || modes.normal.label;
}

function dateLabel(timestamp, options = { month: 'short', day: 'numeric' }) {
  return new Intl.DateTimeFormat(undefined, options).format(timestamp);
}

function notify(message) {
  window.clearTimeout(noticeTimer);
  notice.textContent = message;
  notice.hidden = false;
  noticeTimer = window.setTimeout(() => { notice.hidden = true; }, 6500);
}

function updateLocalNote() {
  const note = document.querySelector('.local-note');
  note.lastChild.textContent = storageAvailable ? 'Progress saved on this device' : 'Round storage unavailable';
  note.classList.toggle('storage-error', !storageAvailable);
}

function persistSettings() {
  try {
    saveSettings(config);
  } catch {
    notify('Settings could not be saved on this device.');
  }
}

function presetLabel(round) {
  if (round.presetName) return round.presetName;
  const ops = activeOps(round.settings).map(op => OPERATIONS[op].symbol).join(' ');
  return `${clock(round.settings.duration)} · ${ops}`;
}

function render() {
  const path = location.hash.slice(1);
  const roundId = path.startsWith('round/') ? path.slice(6) : '';
  const review = rounds.find(round => round.id === roundId);
  const analytics = path === 'analytics';
  const current = analytics || (review && !sessionRounds.has(roundId)) ? 'analytics' : 'practice';
  for (const link of document.querySelectorAll('[data-page]')) {
    if (link.dataset.page === current && !session) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  document.body.classList.toggle('in-round', Boolean(session));
  if (session) renderSession();
  else if (analytics) renderAnalytics();
  else if (review) renderResult(review);
  else renderPractice();
}

function go(path) {
  if (location.hash === `#${path}`) render();
  else location.hash = path;
}

function modeCard(mode, title, description) {
  const selected = config.mode === mode;
  return `<button type="button" data-mode="${mode}" class="mode-card ${selected ? 'selected' : ''}" aria-pressed="${selected}">
    <span class="mode-icon ${mode}" aria-hidden="true"><i></i><i></i><i></i></span>
    <span class="mode-copy"><strong>${title}</strong><span>${description}</span></span>
    <span class="choice-dot" aria-hidden="true"></span>
  </button>`;
}

function rangeInputs(op, side, label, values, enabled) {
  const minimum = op === 'div' && side === 'right' ? 1 : 0;
  return `<div class="range">
    <span class="field-label" aria-hidden="true">${label}</span>
    <div class="range-fields">
      ${values.map((value, index) =>
        `<input type="number" inputmode="numeric" min="${minimum}" max="999" step="1"
          aria-label="${OPERATIONS[op].label} ${label.toLowerCase()} ${index ? 'maximum' : 'minimum'}"
          data-range="${op}:${side}:${index}" value="${value ?? ''}" ${enabled ? '' : 'disabled'}>`
      ).join('<span aria-hidden="true">–</span>')}
    </div>
  </div>`;
}

const rangeNumber = new Intl.NumberFormat();

function rangeText(bounds) {
  const labels = bounds.map(value => rangeNumber.format(value));
  return labels[0] === labels[1] ? labels[0] : labels.join('–');
}

function displayedRangeText(settings, op) {
  const operation = OPERATIONS[op];
  const bounds = displayedBounds(op, operationBounds(settings, op));
  const leftLabel = op === 'div' ? 'Dividend' : operation.left;
  const parts = [`${leftLabel} ${rangeText(bounds.left)}`, `${operation.right} ${rangeText(bounds.right)}`];
  if (bounds.answer) parts.push(`${op === 'div' ? 'Quotient' : 'Answer'} ${rangeText(bounds.answer)}`);
  return parts.join(' · ');
}

function roundRanges(settings) {
  return `<details class="panel round-ranges">
    <summary>Ranges used for this round</summary>
    <dl>
      ${activeOps(settings).map(op => `
        <div><dt>${OPERATIONS[op].label}</dt><dd>${displayedRangeText(settings, op)}</dd></div>
      `).join('')}
    </dl>
  </details>`;
}

function operationsMarkup() {
  return OP_IDS.map(op => {
    const { label, symbol, left, right } = OPERATIONS[op];
    const bounds = config.settings.operations[op];
    const reverseOp = reverseSource(op);
    const source = reverseOp ? OPERATIONS[reverseOp].label : '';
    const usedAsSource = OP_IDS.some(id => reverseSource(id) === op &&
      config.settings.operations[id].enabled && config.settings.operations[id].reverse);
    const rangeEnabled = bounds.enabled || usedAsSource;
    const reverseControl = reverseOp ? `<div class="reverse-setting">
      <label class="reverse-control">
        <input type="checkbox" data-reverse="${op}" ${bounds.reverse ? 'checked' : ''} ${bounds.enabled ? '' : 'disabled'}>
        <span>${source} problems in reverse</span>
      </label>
      ${bounds.enabled && (bounds.reverse || op === 'div') ? `<p class="range-meaning" data-displayed-range="${op}"></p>` : ''}
      ${bounds.enabled && bounds.reverse ? `<p class="range-meaning">${op === 'div'
        ? 'The first factor is the divisor. The second factor is the answer.'
        : 'The first addend is subtracted. The second addend is the answer.'}</p>` : ''}
    </div>` : '';
    return `<div class="operation-row ${rangeEnabled ? '' : 'inactive'}">
      <label class="operation-toggle">
        <input type="checkbox" data-operation="${op}" ${bounds.enabled ? 'checked' : ''}>
        <span class="checkbox-visual" aria-hidden="true"></span>
        <span class="operation-symbol ${op}" aria-hidden="true">${symbol}</span>
        <span>${label}</span>
      </label>
      ${bounds.reverse ? reverseControl : `
        ${rangeInputs(op, 'left', left, bounds.left, rangeEnabled)}
        ${rangeInputs(op, 'right', right, bounds.right, rangeEnabled)}
        ${reverseControl}
      `}
    </div>`;
  }).join('');
}

function roundPreview() {
  return `<section class="round-preview" aria-label="Round overview">
    <div class="preview-inner">
      <span class="preview-label"><span aria-hidden="true"></span>Your round</span>
      <div class="demo-equation" aria-hidden="true"><b id="demo-problem"></b><span>=</span><span class="demo-answer">?</span></div>
      <div class="preview-meta">
        <div><span>Time limit</span><strong id="preview-time">—</strong></div>
        <div><span>Operations</span><strong id="preview-ops"></strong></div>
        <div><span>Mode</span><strong>${modeName(config.mode)}</strong></div>
      </div>
      <button class="button start-button" type="button" id="start-round">Start round <span aria-hidden="true">→</span></button>
      <p class="preview-tip">Type the answer to advance.</p>
    </div>
  </section>`;
}

function practiceHistory() {
  const recent = [...rounds].sort((a, b) => b.endedAt - a.endedAt)[0];
  return `<section class="panel history-preview">
    <div class="section-heading"><h2>Last round</h2><a href="#analytics" class="text-link">Analytics <span aria-hidden="true">↗</span></a></div>
    ${recent ? `<a class="last-round" href="#round/${recent.id}">
      <div><strong>${stats(recent.attempts).solved}</strong><span> solved</span></div>
      <span>${modeName(recent.mode)} · ${clock(recent.settings.duration)} <span aria-hidden="true">→</span></span>
    </a>` : '<p class="muted">Finish a round to see your pace and problem breakdown.</p>'}
  </section>`;
}

function renderPractice() {
  const isCustom = !durationOptions.some(([value]) => value === config.settings.duration);
  main.innerHTML = `
    <header class="page-heading">
      <h1>Arithmetic practice<span>.</span></h1>
      <p>Set your ranges, start the clock, and solve as many as you can.</p>
    </header>
    <div class="practice-layout">
      <div class="practice-controls">
        <section class="mode-section" aria-labelledby="mode-title">
          <h2 id="mode-title">Training mode</h2>
          <div class="mode-options">
            ${Object.entries(modes).map(([mode, { label, description }]) => modeCard(mode, label, description)).join('')}
          </div>
        </section>
        <section class="panel setup-panel" aria-labelledby="settings-title">
          <div class="section-heading settings-heading"><h2 id="settings-title">Round settings</h2>
            <div class="preset-controls">
              <select id="preset" aria-label="Load a preset">
                <option value="">Current settings</option>
                ${config.presets.map(preset => `<option value="${html(preset.id)}" ${preset.id === config.presetId ? 'selected' : ''}>${html(preset.name)}</option>`).join('')}
              </select>
              <button class="button subtle-button" id="save-preset" type="button">Save preset</button>
              <button class="button subtle-button" id="reset-defaults" type="button">Reset defaults</button>
            </div>
          </div>
          <div class="duration-block">
            <h3>Round length</h3>
            <div class="duration-options" aria-label="Round length">
              ${durationOptions.map(([value, label]) =>
                `<button type="button" class="duration-chip" data-duration="${value}" aria-pressed="${!isCustom && value === config.settings.duration}">${label}</button>`
              ).join('')}
              <button type="button" class="duration-chip" data-duration="custom" aria-pressed="${isCustom}">Custom</button>
              <label class="custom-duration" ${isCustom ? '' : 'hidden'}>
                <input type="number" id="custom-seconds" min="5" max="3600" step="1" inputmode="numeric" aria-label="Custom round length in seconds" value="${(isCustom ? config.settings.duration : 90) ?? ''}">
                <span>sec</span>
              </label>
            </div>
          </div>
          <div class="operation-block">
            <div class="operation-heading"><h3>Operations</h3><span>Operand ranges</span></div>
            <div class="operation-rows">${operationsMarkup()}</div>
            <p class="range-note">All modes respect your configured ranges. In reverse problems, the sum or product becomes the first number you see.</p>
            <p class="form-error" id="settings-error" role="status" hidden></p>
          </div>
        </section>
      </div>
      <div class="practice-sidebar">
        ${roundPreview()}
        ${practiceHistory()}
        ${config.mode === 'adaptive' ? `<section class="panel history-preview mode-help">${adaptiveHelp()}</section>` : ''}
        ${config.mode === 'challenge' ? challengeHelp() : ''}
      </div>
    </div>
    <dialog id="preset-dialog" aria-labelledby="preset-title">
      <form id="preset-form">
        <h2 id="preset-title">Save preset</h2>
        <label for="preset-name">Preset name</label>
        <input type="text" maxlength="40" id="preset-name" required autocomplete="off">
        <div class="dialog-actions">
          <button class="button subtle-button" type="button" data-close-dialog>Cancel</button>
          <button class="button primary-button" type="submit">Save preset</button>
        </div>
      </form>
    </dialog>`;
  refreshSettings();
}

function refreshSettings() {
  const error = settingsError(config.settings);
  const errorLabel = document.querySelector('#settings-error');
  errorLabel.textContent = error;
  errorLabel.hidden = !error;
  document.querySelector('#start-round').disabled = Boolean(error);
  document.querySelector('#save-preset').disabled = Boolean(error);
  const duration = config.settings.duration;
  document.querySelector('#preview-time').textContent = Number.isInteger(duration) && duration > 0 ? clock(duration) : '—';
  const operations = activeOps(config.settings);
  document.querySelector('#preview-ops').textContent = operations.length;
  for (const hint of document.querySelectorAll('[data-displayed-range]')) {
    hint.hidden = Boolean(error);
    hint.textContent = error ? '' : displayedRangeText(config.settings, hint.dataset.displayedRange);
  }
  const op = operations.includes('mul') ? 'mul' : operations[0];
  const demo = document.querySelector('#demo-problem');
  let display = '—';
  if (op && !error) {
    const preferred = { add: [24, 17], sub: [24, 18], mul: [7, 8], div: [8, 9] };
    const clamp = (value, range) => Math.max(range[0], Math.min(value, range[1]));
    const { left: first, right: second, reverse } = operationBounds(config.settings, op);
    let a = clamp(preferred[op][0], first);
    let b = clamp(preferred[op][1], second);
    if (op === 'sub' && !reverse) {
      a = Math.max(a, Math.min(first[1], b));
      b = Math.min(a, b);
    }
    const example = problemFromRanges(op, a, b, reverse);
    display = `${example.left} ${OPERATIONS[op].symbol} ${example.right}`;
  }
  demo.textContent = display;
  demo.parentElement.classList.toggle('long-equation', display.length > 9);
}

function changeSettings() {
  config.presetId = '';
  const preset = document.querySelector('#preset');
  if (preset) preset.value = '';
  persistSettings();
}

function warnBeforeLeavingRound(event) {
  event.preventDefault();
  event.returnValue = true;
}

function startRound(settings, mode, presetName) {
  if (session || settingsError(settings)) return;
  const snapshot = structuredClone(settings);
  const generator = createRoundGenerator(snapshot, mode, rounds);
  session = {
    settings: snapshot, mode, presetName, generator, attempts: [],
    problem: generator.next(snapshot.duration * 1000), edits: 0, previous: '', startedAt: Date.now(), route: location.hash
  };
  render();
  const started = performance.now();
  session.problemStart = started;
  session.deadline = started + settings.duration * 1000;
  window.addEventListener('beforeunload', warnBeforeLeavingRound);
  session.interval = window.setInterval(tick, 60);
  tick();
}

function renderSession() {
  const { mode, settings } = session;
  main.innerHTML = `<section class="session-page" aria-labelledby="session-title">
    <header class="session-heading">
      <div><h1 id="session-title">${modeName(mode)} round<span>.</span></h1>
      <p>${activeOps(settings).map(op => OPERATIONS[op].label).join(' · ')}</p></div>
      <button class="button subtle-button" type="button" id="show-end-dialog">End round</button>
    </header>
    <div class="session-board">
      <div class="session-stats">
        <div><span>Time left</span><strong id="round-clock" role="timer">${clock(settings.duration)}</strong></div>
        <div><span>Solved</span><strong id="round-score">0</strong></div>
      </div>
      <div class="time-track" aria-hidden="true"><div id="time-fill"></div></div>
      <div class="question-area">
        <div class="question" id="question" aria-live="polite"></div>
        <label class="answer-field"><span class="sr-only">Answer</span>
          <input id="answer" inputmode="numeric" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="?" maxlength="12">
        </label>
      </div>
      <div class="session-footer">
        <span>Correct answers advance instantly.</span>
        <button class="button skip-button" type="button" id="skip">Skip <kbd>Esc</kbd></button>
      </div>
    </div>
    ${roundRanges(settings)}
    <dialog id="end-dialog" aria-labelledby="end-title">
      <h2 id="end-title">End this round?</h2>
      <p>Unfinished rounds are discarded.</p>
      <div class="dialog-actions">
        <button class="button subtle-button" type="button" data-close-dialog>Keep playing</button>
        <button class="button danger-button" type="button" id="discard-round">Discard round</button>
      </div>
    </dialog>
  </section>`;
  showProblem();
}

function showProblem() {
  const { left, right, op } = session.problem;
  document.querySelector('#question').textContent = `${left} ${OPERATIONS[op].symbol} ${right} =`;
  document.querySelector('#round-score').textContent =
    session.attempts.filter(attempt => attempt.outcome === 'solved').length;
  const answer = document.querySelector('#answer');
  answer.value = '';
  answer.focus({ preventScroll: true });
}

function tick() {
  if (!session) return;
  const remaining = session.deadline - performance.now();
  if (remaining <= 0) {
    finishRound();
    return;
  }
  const clockLabel = document.querySelector('#round-clock');
  const time = clock(Math.ceil(remaining / 1000));
  if (clockLabel.textContent !== time) clockLabel.textContent = time;
  clockLabel.classList.toggle('low-time', remaining < 10000);
  document.querySelector('#time-fill').style.transform =
    `scaleX(${remaining / (session.settings.duration * 1000)})`;
}

function recordAttempt(outcome, now = performance.now()) {
  if (!session) return;
  if (now >= session.deadline) {
    finishRound();
    return;
  }
  session.attempts.push({
    ...session.problem, outcome, ms: Math.round(now - session.problemStart), edits: session.edits
  });
  session.problem = session.generator.next(session.deadline - now);
  session.edits = 0;
  session.previous = '';
  showProblem();
  session.problemStart = performance.now();
}

function stopSession() {
  window.clearInterval(session.interval);
  window.removeEventListener('beforeunload', warnBeforeLeavingRound);
  session = null;
}

async function finishRound() {
  const { startedAt, settings, mode, presetName, attempts, generator } = session;
  stopSession();
  const round = {
    id: crypto.randomUUID(), startedAt, endedAt: startedAt + settings.duration * 1000,
    settings, mode, presetName, attempts, subtractionUsesFirstAddend: true, divisionUsesFirstFactor: true,
    stages: generator.stages, focus: generator.focus
  };
  if (mode === 'adaptive') {
    const next = createRoundGenerator(settings, mode, [...rounds, round]);
    round.nextStages = next.stages;
    round.nextFocus = next.focus;
  }
  rounds.push(round);
  filters.mode = mode;
  filters.preset = presetKey(settings);
  filters.heatOp = '';
  resetHeatmap();
  sessionRounds.add(round.id);
  go(`round/${round.id}`);
  try {
    await saveRound(round);
    storageAvailable = true;
    updateLocalNote();
  } catch {
    storageAvailable = false;
    updateLocalNote();
    notify('This round is available in this tab, but could not be saved on this device.');
  }
}

function metric(label, value, detail = '') {
  return `<div class="metric"><span>${label}</span><strong>${value}</strong>${detail ? `<small>${detail}</small>` : ''}</div>`;
}

function operationBreakdown(attempts, showMix = false) {
  const operations = OP_IDS.filter(op => attempts.some(item => item.op === op));
  if (!operations.length) return '<p class="muted">Solve or skip a problem to populate this breakdown.</p>';
  return `<div class="table-scroll"><table class="data-table">
    <thead><tr><th scope="col">Operation</th><th scope="col">Solved</th><th scope="col">Median</th><th scope="col">Skips</th>
      ${showMix ? '<th scope="col">Focus</th><th scope="col">Harder trials</th>' : '<th scope="col">Edits</th>'}
    </tr></thead>
    <tbody>${operations.map(op => {
      const selected = attempts.filter(item => item.op === op);
      const record = stats(selected);
      return `<tr><th scope="row"><span class="operation-symbol ${op}" aria-hidden="true">${OPERATIONS[op].symbol}</span>${OPERATIONS[op].label}</th>
        <td>${record.solved}</td><td>${timing(record.median)}</td><td>${record.skips}</td>
        ${showMix ? `<td>${selected.filter(item => item.selection === 'focus').length}</td><td>${selected.filter(item => item.selection === 'probe').length}</td>` : `<td>${record.edits}</td>`}
      </tr>`;
    }).join('')}</tbody>
  </table></div>`;
}

function citedEvidence(item) {
  if (item.delay !== null && item.delay >= 250 && item.delay / item.peerTime >= 0.25) {
    return `${timing(item.delay)} slower than similar problems · ${item.attempts} attempts`;
  }
  return `${item.skips} skips in ${item.attempts} attempts`;
}

function challengeHelp() {
  return `<section class="panel history-preview mode-help">
    <h2>How Challenge picks</h2>
    <p class="muted">It uses solve times and skips from all your saved rounds to pick the problems with the lowest predicted scoring pace. The mix can favor any enabled operation and stays within your ranges.</p>
    <p class="muted">${rounds.length
      ? `Learning from ${rounds.length} saved ${rounds.length === 1 ? 'round' : 'rounds'} on this site.`
      : 'Your first Challenge round uses starting estimates until you have saved results.'}</p>
  </section>`;
}

function adaptiveHelp() {
  return `<details class="adaptive-help">
    <summary>How difficulty changes</summary>
    <ol>
      <li>Each operation starts in the easiest band available in your ranges. Normal and adaptive rounds can both supply evidence.</li>
      <li>Once 8 of 10 recent attempts in that band finish within your time target, harder trials enter the mix. The check uses at most 7 attempts from any single round.</li>
      <li>When 3 of the latest 4 attempts in the next band finish within its target, that band becomes your usual practice. Your other operations progress independently.</li>
    </ol>
    <p>Early solves calibrate a separate time target for each operation. Harder bands allow more time. The trainer updates the mix between rounds. Explicit skips count as attempts outside target. The question on screen at the buzzer is excluded.</p>
  </details>`;
}

function stageList(round, currentPlan = round.nextStages) {
  return `<div class="readiness-grid">${Object.entries(round.stages).map(([op, stage]) => {
    const next = currentPlan?.[op] || stage;
    const changed = next.current !== stage.current;
    const promotion = next.current > stage.current ? next.promotions?.find(item => item.to === next.current) : null;
    const roundsUsed = next.roundCount === undefined ? '' : ` · ${next.roundCount} ${next.roundCount === 1 ? 'round' : 'rounds'}`;
    const progress = next.trialReady ? next.timelyTrials : next.fluent;
    const required = next.trialReady ? 3 : 8;
    const criteria = next.trialReady
      ? `${next.timelyTrials} within ${timing(next.trialTarget ?? null)} · ${next.trials}/4 attempts`
      : `${next.fluent} within ${timing(next.target)} · ${next.attempts}/10 attempts${roundsUsed}`;
    return `<div class="readiness-card">
      <div class="readiness-title"><span class="operation-symbol ${op}" aria-hidden="true">${OPERATIONS[op].symbol}</span>
        <strong>${OPERATIONS[op].label}</strong><span class="stage-tag">${changed ? `${BAND_NAMES[stage.current]} → ` : ''}${BAND_NAMES[next.current]}</span>
      </div>
      <p>${criteria}</p>
      ${next.next !== null ? `<progress value="${Math.min(progress, required)}" max="${required}" aria-label="${OPERATIONS[op].label} timely answers toward the next step"></progress>
        <small>${next.trialReady ? `Pass 3 of 4 to move to ${BAND_NAMES[next.next]}` : 'Need 8 of 10 across at least two rounds'}.</small>`
        : '<small>Highest band available in your ranges.</small>'}
      ${promotion ? `<small>Advanced with ${promotion.fluent}/10 within ${timing(promotion.target)} and ${promotion.timelyTrials}/4 at the harder tier within ${timing(promotion.trialTarget)}.</small>` : ''}
    </div>`;
  }).join('')}</div>`;
}

function attemptReview(round) {
  if (review.id !== round.id) Object.assign(review, { id: round.id, sort: 'order', limit: 30 });
  const attempts = round.attempts.map((item, index) => ({ item, index }));
  let matching = attempts;
  if (review.sort === 'slow') matching = attempts.filter(({ item }) => item.outcome === 'solved')
    .sort((a, b) => b.item.ms - a.item.ms);
  if (review.sort === 'skip') matching = attempts.filter(({ item }) => item.outcome === 'skip');
  const adaptive = round.mode === 'adaptive';
  const challenge = round.mode === 'challenge';
  const selectionNames = { focus: 'Weak spot', probe: 'Harder trial', mixed: 'Mixed', standard: 'Current band' };
  return `<div class="section-heading">
    <h2>Question review</h2>
    <label class="filter-preset"><span>Show</span>
      <select id="attempt-sort">
        ${[['order', 'In round order'], ['slow', 'Slowest solves'], ['skip', 'Skipped questions']].map(([key, label]) =>
          `<option value="${key}" ${review.sort === key ? 'selected' : ''}>${label}</option>`).join('')}
      </select>
    </label>
  </div>
  ${challenge ? '<p class="muted">Model pace estimates the correct answers per minute for each problem. Counts show exact matches and attempts on similar questions.</p>' : ''}
  ${matching.length ? `<div class="table-scroll"><table class="data-table attempt-table">
    <thead><tr><th scope="col">#</th><th scope="col">Problem and answer</th><th scope="col">Time</th><th scope="col">Outcome</th>
      <th scope="col">${challenge ? 'Model pace' : adaptive ? 'Practice type' : 'Pattern'}</th><th scope="col">Edits</th></tr></thead>
    <tbody>${matching.slice(0, review.limit).map(({ item, index }) => `<tr>
      <td>${index + 1}</td><th scope="row">${item.left} ${OPERATIONS[item.op].symbol} ${item.right} = ${item.answer}</th>
      <td>${timing(item.ms)}</td><td>${item.outcome === 'solved' ? 'Solved' : 'Skipped'}</td>
      <td>${challenge && item.prediction
        ? `${scorePace(item.prediction.pace)}/min <small>${item.prediction.exactCount} exact · ${item.prediction.similarCount} in group</small>`
        : adaptive ? selectionNames[item.selection] || 'Mixed' : item.pattern}</td><td>${item.edits || 0}</td>
    </tr>`).join('')}</tbody>
  </table></div>
  ${matching.length > review.limit ? `<button type="button" id="more-attempts" class="button subtle-button">Show more (${matching.length - review.limit} left)</button>` : ''}
  ` : '<p class="muted">No questions match this view.</p>'}`;
}

function refreshAttemptReview() {
  const round = rounds.find(item => item.id === review.id);
  const panel = document.querySelector('#attempt-review');
  if (round && panel) panel.innerHTML = attemptReview(round);
}

function roundPresetKey(round) {
  return presetKey(recordedRoundSettings(round));
}

function renderResult(round) {
  const record = performanceMetrics([round]);
  const fromSession = sessionRounds.has(round.id);
  const adaptive = round.mode === 'adaptive';
  const benchmark = round.mode === 'normal';
  const focus = round.nextFocus || round.focus || [];
  const matching = rounds.filter(item => item.mode === round.mode && item.endedAt <= round.endedAt &&
    roundPresetKey(item) === roundPresetKey(round)).sort((a, b) => a.endedAt - b.endedAt);
  const best = matching.length ? Math.max(...matching.map(roundPace)) : 0;
  const previous = matching.filter(item => item.id !== round.id).at(-1);
  const change = previous ? roundPace(round) - roundPace(previous) : null;
  const paceDetail = !benchmark || change === null ? '' : Math.abs(change) < 0.05
    ? 'Same pace as previous round' : `${change > 0 ? '+' : '−'}${scorePace(Math.abs(change))}/min vs. previous round`;
  main.innerHTML = `
    <header class="page-heading heading-actions">
      <div><h1>${fromSession ? 'Round complete' : 'Round details'}<span>.</span></h1>
        <p>${modeName(round.mode)} mode · ${html(presetLabel(round))}${round.presetName ? ` · ${clock(round.settings.duration)}` : ''} · ${dateLabel(round.endedAt)}</p></div>
      <div class="actions"><a class="button subtle-button" href="#analytics">Analytics</a>
        <button class="button primary-button" type="button" data-replay="${round.id}">Play again <span aria-hidden="true">→</span></button></div>
    </header>
    <section class="metric-grid result-metrics" aria-label="Round metrics">
      ${metric('Solved', record.solved, benchmark && matching.length >= 2 ? `Preset best · ${scorePace(best)}/min` : '')}
      ${metric('Correct per minute', scorePace(roundPace(round)), paceDetail)}
      ${metric('Median solve time', timing(record.median), record.tail === null ? '' : `90th percentile · ${timing(record.tail)}`)}
      ${metric('Skips', record.skips)}
    </section>
    <section class="panel analytics-panel"><div class="section-heading"><h2>Operation breakdown</h2></div>
      ${operationBreakdown(round.attempts, adaptive)}
    </section>
    ${adaptive ? `<div class="analysis-columns">
      <section class="panel analytics-panel"><div class="section-heading"><h2>Difficulty for next round</h2></div>
        ${stageList(round)}
        ${adaptiveHelp()}
      </section>
      <section class="panel analytics-panel"><div class="section-heading"><h2>Focus for next round</h2></div>
        ${focus.length ? `<ul class="focus-list">${focus.slice(0, 5).map(item => `<li><strong>${html(item.label)}${item.detail ? ` · ${item.detail}` : ''}</strong><span>${citedEvidence(item)}</span></li>`).join('')}</ul>`
          : '<p class="muted">The trainer is still gathering enough evidence to identify recurring weak spots.</p>'}
      </section>
    </div>` : ''}
    ${exerciseInsight(round, matching)}
    ${roundRanges(recordedRoundSettings(round))}
    <section class="panel analytics-panel" id="attempt-review">${attemptReview(round)}</section>
    <a href="#practice" class="text-link back-link"><span aria-hidden="true">←</span> Change round settings</a>`;
}

function exerciseInsight(round, comparableRounds) {
  const recentGroups = new Map();
  for (const item of round.attempts) {
    const key = patternKey(item);
    if (!recentGroups.has(key)) recentGroups.set(key, []);
    recentGroups.get(key).push(item);
  }
  const earlier = historicalAttempts(comparableRounds.filter(item => item.id !== round.id).slice(-5));
  let bestImprovement;
  for (const [key, items] of recentGroups) {
    const record = stats(items);
    const previous = stats(earlier.filter(item => patternKey(item) === key));
    const faster = previous.median - record.median;
    if (record.solved >= 4 && previous.solved >= 4 && faster >= 250 &&
        faster >= previous.median * 0.15 && (!bestImprovement || faster > bestImprovement.faster)) {
      bestImprovement = { item: items[0], record, previous, faster };
    }
  }
  const patterns = [...evidence(historicalAttempts(comparableRounds).slice(-1800)).patterns.entries()]
    .filter(([key, record]) => recentGroups.has(key) && record.strength)
    .sort((a, b) => b[1].strength - a[1].strength);
  if (!bestImprovement && !patterns.length) return '';
  const weak = patterns[0]?.[1];
  return `<section class="panel analytics-panel insight"><div class="section-heading"><h2>What changed</h2></div>
    ${bestImprovement ? `<div class="insight-row">
      <strong>${OPERATIONS[bestImprovement.item.op].label} · ${bestImprovement.item.pattern} · ${bestImprovement.item.size}-digit range</strong>
      <p class="muted">${timing(bestImprovement.faster)} faster than your recent median for this pattern.
        Based on ${bestImprovement.record.solved} solves this round and ${bestImprovement.previous.solved} earlier solves.</p>
    </div>` : ''}
    ${weak ? `<div class="insight-row">
      <strong>${OPERATIONS[weak.op].label} · ${weak.label} · ${weak.detail}</strong>
      <p class="muted">${citedEvidence(weak)} across rounds with these settings.</p>
    </div>` : ''}
  </section>`;
}

const trendMetrics = {
  pace: { label: 'Correct per minute', format: scorePace, step: 5 },
  median: { label: 'Median solve time', format: timing, step: 1000 },
  tail: { label: '90th percentile solve time', format: timing, step: 1000 },
  skipRate: { label: 'Skip rate', format: value => `${scorePace(value)}%`, step: 10 }
};

function trendChart(selected) {
  const metric = trendMetrics[filters.metric];
  const visible = selected.slice(-12);
  const values = visible.map(round => performanceMetrics([round])[filters.metric]);
  const chart = values.some(value => value !== null) ? chartBars(visible, values, metric) :
    '<p class="muted chart-message">There are too few recorded attempts for this metric.</p>';
  return `<section class="panel analytics-panel">
    <div class="section-heading"><h2>Performance over time</h2>
      <label class="filter-preset"><span>Metric</span><select id="trend-metric">
        ${Object.entries(trendMetrics).map(([key, { label }]) =>
          `<option value="${key}" ${key === filters.metric ? 'selected' : ''}>${label}</option>`).join('')}
      </select></label>
    </div>
    <p class="muted">${filters.metric === 'tail'
      ? 'The time within which 90% of correct answers landed. Shown for rounds with at least 10 solves.'
      : filters.mode === 'adaptive'
        ? 'Compare these trends alongside the starting difficulty and practice mix.'
        : filters.mode === 'challenge'
          ? 'Matching duration and ranges. The question mix changes as the model learns from your rounds.'
          : 'Last 12 rounds with matching duration, operations, and ranges.'}</p>
    ${chart}
  </section>`;
}

function chartBars(visible, values, { label, format, step }) {
  const ceiling = Math.max(step, Math.ceil(Math.max(...values) / step) * step);
  return `<div class="chart-wrap">
    <div class="chart-scale" aria-hidden="true"><span>${format(ceiling)}</span><span>${format(ceiling / 2)}</span><span>${format(0)}</span></div>
    <div class="chart-bars" style="--bar-count:${visible.length}">
      ${visible.map((round, index) => {
        const value = values[index];
        const date = dateLabel(round.endedAt);
        const display = value === null ? '—' : format(value);
        const height = value === null ? 0 : value / ceiling * 100;
        return `<a class="chart-point ${index === visible.length - 1 ? 'latest' : ''}" href="#round/${round.id}"
          aria-label="${date}, ${label} ${display}, view round">
          <span class="chart-column"><span class="chart-fill ${value === null ? 'unknown' : ''}" style="--height:${height}%"><span>${display}</span></span></span>
          <small>${date}</small></a>`;
      }).join('')}
    </div>
  </div>`;
}

function comparePeriods(selected) {
  const latest = selected.at(-1);
  const adaptive = latest.mode === 'adaptive';
  const bands = round => OP_IDS.map(op => round.stages?.[op]?.current ?? '-').join('/');
  const comparable = adaptive ? selected.filter(round => bands(round) === bands(latest)) : selected;
  const size = Math.min(5, Math.floor(comparable.length / 2));
  const recent = performanceMetrics(size ? comparable.slice(-size) : []);
  const prior = performanceMetrics(size ? comparable.slice(-2 * size, -size) : []);
  return `<section class="panel analytics-panel">
    <div class="section-heading"><h2>Recent vs. previous</h2></div>
    ${size ? `<p class="muted">Last ${size} versus preceding ${size} matching ${size === 1 ? 'round' : 'rounds'}.
      ${adaptive ? 'Only rounds that started in the same difficulty bands are compared.' : ''}
      ${latest.mode === 'challenge' ? 'Changes reflect both your performance and the problems selected.' : ''}
      ${recent.attempts} recent attempts · ${prior.attempts} previous attempts.</p>
      <div class="table-scroll"><table class="data-table comparison-table">
        <thead><tr><th scope="col">Metric</th><th scope="col">Recent</th><th scope="col">Previous</th><th scope="col">Change</th></tr></thead>
        <tbody>${Object.entries(trendMetrics).map(([key, { label, format }]) => {
          const first = recent[key];
          const second = prior[key];
          const change = first === null || second === null ? null : first - second;
          const display = value => value === null ? '—' : format(value);
          const direction = change === null || display(first) === display(second) ? 'neutral'
            : (key === 'pace' ? change > 0 : change < 0) ? 'better' : 'worse';
          const amount = change === null ? '—' : direction === 'neutral' ? 'No change'
            : `${change > 0 ? '+' : '−'}${key === 'skipRate' ? `${scorePace(Math.abs(change))} pp` : format(Math.abs(change))}`;
          return `<tr><th scope="row">${label}</th><td>${display(first)}</td><td>${display(second)}</td>
            <td><span class="comparison-change ${direction}">${amount}</span></td></tr>`;
        }).join('')}</tbody>
      </table></div>`
      : `<p class="muted">Finish another round with these settings${adaptive ? ' and starting difficulty bands' : ''} to compare.</p>`}
  </section>`;
}

function practicePriorities(allAttempts) {
  const recent = allAttempts.slice(-1500);
  const { facts, patterns } = evidence(recent);
  const priorities = [...facts.values(), ...patterns.values()]
    .filter(item => item.strength > 0)
    .sort((a, b) => b.strength * Math.min(20, b.attempts) - a.strength * Math.min(20, a.attempts))
    .slice(0, 5);
  return `<section class="panel analytics-panel">
    <div class="section-heading"><h2>What to practice next</h2></div>
    ${priorities.length ? `<ul class="priority-list">${priorities.map(item => `<li>
      <span class="operation-symbol ${item.op}" aria-hidden="true">${OPERATIONS[item.op].symbol}</span>
      <div><strong>${html(item.label)}${item.detail ? ` · ${item.detail}` : ''}</strong>
        <small>${citedEvidence(item)} across ${item.rounds} rounds</small>
      </div>
      <span class="priority-median">${item.median === null ? `${item.skips} skips` : `${timing(item.median)} median`}</span>
    </li>`).join('')}</ul>`
      : '<p class="muted">A fact or pattern appears here once it shows repeated delays or skips across at least two rounds.</p>'}
  </section>`;
}

function heatmapMarkup(attempts) {
  const heatOps = ['mul', 'div'];
  const op = filters.heatOp || (attempts.some(item => item.op === 'div') &&
    !attempts.some(item => item.op === 'mul') ? 'div' : 'mul');
  const records = new Map();
  const allRows = new Set();
  const allCols = new Set();
  for (const item of attempts) {
    if (item.op !== op) continue;
    if (!records.has(item.fact)) records.set(item.fact, []);
    records.get(item.fact).push(item);
    if (op === 'mul') {
      allRows.add(item.a).add(item.b);
      allCols.add(item.a).add(item.b);
    } else {
      allRows.add(item.b);
      allCols.add(item.a);
    }
  }
  const tabs = `<div class="segmented" aria-label="Heatmap operation">${heatOps.map(item =>
    `<button type="button" data-heat-op="${item}" aria-pressed="${item === op}">${OPERATIONS[item].label}</button>`
  ).join('')}</div>`;
  if (!records.size) return `<div class="section-heading"><h2>Operand heatmap</h2>${tabs}</div>
    <p class="muted">Play a round with ${OPERATIONS[op].label.toLowerCase()} to see which facts take longest.</p>`;

  const sortedRows = [...allRows].sort((a, b) => a - b);
  const sortedCols = [...allCols].sort((a, b) => a - b);
  const perPage = 9;
  const rowStart = Math.min(filters.row, Math.floor((sortedRows.length - 1) / perPage)) * perPage;
  const colStart = Math.min(filters.column, Math.floor((sortedCols.length - 1) / perPage)) * perPage;
  const heatRows = sortedRows.slice(rowStart, rowStart + perPage);
  const heatCols = sortedCols.slice(colStart, colStart + perPage);
  const reference = stats(attempts.filter(item => item.op === op)).median;
  const weakFacts = [...evidence(attempts.slice(-3000)).facts.values()]
    .filter(item => item.op === op && item.strength)
    .sort((a, b) => b.strength - a.strength).slice(0, 3);
  const grid = `<div class="heat-scroll"><table class="heatmap">
    <caption class="sr-only">${op === 'mul' ? 'Factors by factor' : 'Divisors by quotient'}. Each cell shows median solve time.</caption>
    <thead><tr><th scope="col">${op === 'mul' ? '×' : '÷'}</th>${heatCols.map(value => `<th scope="col">${value}</th>`).join('')}</tr></thead>
    <tbody>${heatRows.map(row => `<tr><th scope="row">${row}</th>${heatCols.map(col => {
      const key = op === 'mul' ? `mul:${Math.min(row, col)}:${Math.max(row, col)}` : `div:${col}:${row}`;
      const entries = records.get(key);
      if (!entries) return '<td class="heat-empty"><span aria-label="No attempts">·</span></td>';
      const record = stats(entries);
      const speed = record.median === null ? 'skipped'
        : record.median > reference * 1.25 ? 'slow' : record.median < reference * 0.8 ? 'fast' : 'steady';
      const title = `${factLabel(key)} · ${timing(record.median)} median · ${record.attempts} attempts`;
      return `<td><button type="button" class="heat-cell ${speed}" data-cell="${key}" data-heat-row="${row}" data-heat-col="${col}"
        aria-pressed="${filters.cell === key}" title="${html(title)}" aria-label="${html(title)}">${record.median === null ? 'S' : timing(record.median)}</button></td>`;
    }).join('')}</tr>`).join('')}</tbody>
  </table></div>`;
  const selection = records.get(filters.cell);
  const detail = selection ? stats(selection) : null;
  return `<div class="section-heading"><h2>Operand heatmap</h2>${tabs}</div>
    <p class="muted">${op === 'mul' ? 'Both factor orders are pooled.' : 'Rows are divisors. Columns are quotients.'} Compare cells with your overall ${OPERATIONS[op].label.toLowerCase()} median of ${timing(reference)}.</p>
    ${grid}
    <div class="heat-controls">
      <div class="heat-legend"><span><i class="fast"></i>Faster</span><span><i class="steady"></i>Typical</span><span><i class="slow"></i>Slower</span><span><i class="skipped"></i>Skipped only</span></div>
      ${sortedRows.length > perPage ? pageControls('row', op === 'div' ? 'Divisors' : 'Rows', sortedRows, rowStart, perPage) : ''}
      ${sortedCols.length > perPage ? pageControls('column', op === 'div' ? 'Quotients' : 'Columns', sortedCols, colStart, perPage) : ''}
    </div>
    <p class="heat-detail" aria-live="polite">${detail
      ? `<strong>${factLabel(filters.cell)}</strong> · ${detail.attempts} attempts · ${detail.solved} solved · ${detail.skips} ${detail.skips === 1 ? 'skip' : 'skips'} · ${timing(detail.median)} median`
      : 'Select a cell to see its attempt count and skips.'}</p>
    ${weakFacts.length ? `<div class="weak-facts"><h3>Recurring weak facts</h3>
      <ul class="focus-list">${weakFacts.map(item => `<li><strong>${item.label}</strong><span>${citedEvidence(item)}</span></li>`).join('')}</ul>
    </div>` : ''}`;
}

function pageControls(axis, label, values, start, pageSize) {
  const page = Math.floor(start / pageSize);
  return `<div class="heat-pages"><span>${label} ${values[start]}–${values[Math.min(start + pageSize, values.length) - 1]}</span>
    <button type="button" class="button subtle-button" data-heat-page="${axis}:${page - 1}" aria-label="Previous ${label.toLowerCase()}" ${start === 0 ? 'disabled' : ''}>←</button>
    <button type="button" class="button subtle-button" data-heat-page="${axis}:${page + 1}" aria-label="Next ${label.toLowerCase()}" ${start + pageSize >= values.length ? 'disabled' : ''}>→</button>
  </div>`;
}

function patternBreakdown(attempts) {
  const records = [...evidence(attempts).patterns.values()].sort((a, b) =>
    OP_IDS.indexOf(a.op) - OP_IDS.indexOf(b.op) || b.strength - a.strength || b.attempts - a.attempts);
  if (!records.length) return '<p class="muted">Play a round to build a pattern breakdown.</p>';
  return `<p class="muted">Compared with other patterns in the same operation and operand size. Weak spots require repeated evidence across rounds.</p>
  <div class="table-scroll"><table class="data-table">
    <thead><tr><th scope="col">Pattern</th><th scope="col">Attempts</th><th scope="col">Median</th><th scope="col">Skips</th><th scope="col">vs. similar</th></tr></thead>
    <tbody>${records.map(record => `<tr><th scope="row">${record.label}<small>${OPERATIONS[record.op].label} · ${record.detail}</small></th>
      <td>${record.attempts}</td><td>${timing(record.median)}</td><td>${record.skips}</td>
      <td>${record.delay === null ? '—' : `${Math.abs(record.delay) < 50 ? '≈' : record.delay > 0 ? '+' : '−'}${timing(Math.abs(record.delay))}`}
        ${record.strength ? '<small class="weak-label">Weak spot</small>' : ''}</td></tr>`).join('')}
    </tbody>
  </table></div>`;
}

function difficultyHistory(selected) {
  const history = selected.filter(round => Object.keys(round.stages || {}).length);
  if (!history.length) return '';
  return `<section class="panel analytics-panel"><div class="section-heading"><h2>Difficulty and practice mix</h2></div>
  <div class="table-scroll"><table class="data-table">
    <thead><tr><th scope="col">Date</th><th scope="col">Starting bands</th><th scope="col">Focus</th><th scope="col">Harder trials</th><th scope="col">Mixed</th></tr></thead>
    <tbody>${history.slice(-12).reverse().map(round => `<tr><th scope="row"><a class="text-link" href="#round/${round.id}">${dateLabel(round.endedAt)}</a></th>
      <td>${Object.entries(round.stages).map(([op, stage]) => `<span class="inline-stage" title="${OPERATIONS[op].label}">${OPERATIONS[op].symbol} ${BAND_NAMES[stage.current]}</span>`).join(' ')}</td>
      <td>${round.attempts.filter(item => item.selection === 'focus').length}</td>
      <td>${round.attempts.filter(item => item.selection === 'probe').length}</td>
      <td>${round.attempts.filter(item => item.selection === 'mixed').length}</td></tr>`).join('')}
    </tbody>
  </table></div></section>`;
}

function renderAnalytics() {
  const byTime = [...rounds].sort((a, b) => a.endedAt - b.endedAt);
  const modeRounds = byTime.filter(round => round.mode === filters.mode);
  const groups = new Map();
  for (const round of modeRounds) groups.set(roundPresetKey(round), round);
  if (!groups.has(filters.preset)) {
    filters.preset = modeRounds.length ? roundPresetKey(modeRounds.at(-1)) : '';
  }
  const selected = modeRounds.filter(round => roundPresetKey(round) === filters.preset);
  const allAttempts = historicalAttempts(selected);
  const record = stats(allAttempts);
  const latest = selected.at(-1);
  const currentPlan = latest?.mode === 'adaptive' && roundPresetKey(latest) === presetKey(latest.settings)
    ? createRoundGenerator(latest.settings, 'adaptive', rounds).stages : null;
  main.innerHTML = `<header class="page-heading heading-actions">
    <div><h1>Training analytics<span>.</span></h1><p>Track your pace and see which problems need more practice.</p></div>
    <a class="button primary-button" href="#practice">New round <span aria-hidden="true">→</span></a>
  </header>
  <div class="analytics-filters">
    <div class="segmented" aria-label="Filter by training mode">
      ${Object.keys(modes).map(mode =>
        `<button type="button" data-filter-mode="${mode}" aria-pressed="${filters.mode === mode}">${modeName(mode)}</button>`
      ).join('')}
    </div>
    ${groups.size ? `<label class="filter-preset"><span>Round settings</span><select id="analytics-preset">
      ${[...groups.entries()].reverse().map(([key, round]) =>
        `<option value="${html(key)}" ${key === filters.preset ? 'selected' : ''}>${html(analyticsGroupLabel(round))}</option>`
      ).join('')}
    </select></label>` : ''}
  </div>
  ${!latest ? `<section class="panel empty-analytics">
    <span class="empty-icon" aria-hidden="true"><i></i><i></i><i></i></span>
    <h2>No ${filters.mode} rounds yet</h2><p class="muted">Finish a round to see your score, solve times, and patterns.</p>
    <button class="button primary-button" type="button" data-practice-mode="${filters.mode}">Set up a ${filters.mode} round <span aria-hidden="true">→</span></button>
  </section>` : `
  <section class="metric-grid" aria-label="Training metrics">
    ${metric('Rounds', selected.length)}
    ${metric('Latest correct per minute', scorePace(roundPace(latest)))}
    ${metric('Median solve time', timing(record.median), `${record.solved} solved`)}
    ${metric('Skips', record.skips, `${record.attempts} attempts`)}
  </section>
  ${trendChart(selected)}
  <div class="analysis-columns">${comparePeriods(selected)}${practicePriorities(allAttempts)}</div>
  ${filters.mode === 'adaptive' ? `
    <section class="panel analytics-panel"><div class="section-heading"><h2>${currentPlan ? 'Adaptive readiness' : 'Readiness after last round'}</h2></div>
      ${stageList(latest, currentPlan || undefined)}${adaptiveHelp()}
    </section>${difficultyHistory(selected)}` : ''}
  <section class="panel analytics-panel"><div class="section-heading"><h2>Operation breakdown</h2></div>${operationBreakdown(allAttempts)}</section>
  <section class="panel analytics-panel" id="heatmap-panel">${heatmapMarkup(allAttempts)}</section>
  <section class="panel analytics-panel"><div class="section-heading"><h2>Problem patterns</h2></div>${patternBreakdown(allAttempts.slice(-3000))}</section>
  <section class="panel analytics-panel"><div class="section-heading"><h2>Recent rounds</h2></div>
    <ul class="round-list">${selected.slice(-10).reverse().map(round => `<li><a href="#round/${round.id}">
      <strong>${dateLabel(round.endedAt, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</strong>
      <span>${stats(round.attempts).solved} solved · ${scorePace(roundPace(round))}/min <span aria-hidden="true">→</span></span>
    </a></li>`).join('')}</ul>
  </section>`}`;
}

function analyticsGroupLabel(round) {
  const settings = recordedRoundSettings(round);
  const { duration } = settings;
  const ranges = activeOps(settings).map(op => {
    const { left, right, reverse } = operationBounds(settings, op);
    const format = bounds => bounds[0] === bounds[1] ? bounds[0] : bounds.join('–');
    return `${OPERATIONS[op].symbol}${op === 'sub' && reverse ? ' reversed' : ''} ${format(left)}/${format(right)}`;
  }).join(' · ');
  return `${round.presetName ? `${round.presetName} · ` : ''}${clock(duration)} · ${ranges}`;
}

function resetHeatmap() {
  filters.row = 0;
  filters.column = 0;
  filters.cell = '';
}

function updateHeatmap() {
  const selected = rounds.filter(round =>
    round.mode === filters.mode && roundPresetKey(round) === filters.preset);
  document.querySelector('#heatmap-panel').innerHTML = heatmapMarkup(historicalAttempts(selected));
}

function showEndDialog(destination = '') {
  if (!session) return;
  session.destination = destination;
  const dialog = document.querySelector('#end-dialog');
  if (!dialog.open) dialog.showModal();
}

main.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;

  if (button.dataset.mode) {
    config.mode = button.dataset.mode;
    persistSettings();
    render();
    document.querySelector(`[data-mode="${config.mode}"]`).focus();
  } else if (button.dataset.duration) {
    config.settings.duration = button.dataset.duration === 'custom'
      ? Number(document.querySelector('#custom-seconds').value || 90)
      : Number(button.dataset.duration);
    if (button.dataset.duration === 'custom' && durationOptions.some(([value]) => value === config.settings.duration)) {
      config.settings.duration = 90;
    }
    changeSettings();
    render();
    const durationControl = button.dataset.duration === 'custom'
      ? document.querySelector('#custom-seconds')
      : document.querySelector(`[data-duration="${button.dataset.duration}"]`);
    durationControl.focus();
  } else if (button.id === 'start-round') {
    startRound(config.settings, config.mode, config.presets.find(preset => preset.id === config.presetId)?.name);
  } else if (button.id === 'reset-defaults') {
    config.settings = structuredClone(DEFAULT_SETTINGS);
    changeSettings();
    render();
    document.querySelector('#reset-defaults').focus();
  } else if (button.id === 'save-preset') {
    document.querySelector('#preset-dialog').showModal();
  } else if ('closeDialog' in button.dataset) {
    button.closest('dialog').close();
  } else if (button.id === 'skip') {
    recordAttempt('skip');
  } else if (button.id === 'show-end-dialog') {
    showEndDialog();
  } else if (button.id === 'discard-round' && session) {
    const destination = session.destination;
    stopSession();
    go(destination || 'practice');
  } else if (button.dataset.replay) {
    const round = rounds.find(item => item.id === button.dataset.replay);
    if (round && settingsError(round.settings)) {
      config.settings = structuredClone(round.settings);
      config.mode = round.mode;
      changeSettings();
      go('practice');
    } else if (round) {
      startRound(round.settings, round.mode, round.presetName);
    }
  } else if (button.dataset.filterMode) {
    filters.mode = button.dataset.filterMode;
    filters.heatOp = '';
    resetHeatmap();
    render();
    document.querySelector(`[data-filter-mode="${filters.mode}"]`).focus();
  } else if (button.dataset.practiceMode) {
    config.mode = button.dataset.practiceMode;
    persistSettings();
    go('practice');
  } else if (button.id === 'more-attempts') {
    review.limit += 30;
    refreshAttemptReview();
    (document.querySelector('#more-attempts') || document.querySelector('#attempt-sort'))?.focus({ preventScroll: true });
  } else if (button.dataset.heatOp) {
    filters.heatOp = button.dataset.heatOp;
    resetHeatmap();
    updateHeatmap();
    document.querySelector(`[data-heat-op="${filters.heatOp}"]`).focus();
  } else if (button.dataset.heatPage) {
    const [axis, page] = button.dataset.heatPage.split(':');
    filters[axis] = Number(page);
    filters.cell = '';
    updateHeatmap();
    document.querySelector('.heat-cell')?.focus();
  } else if (button.dataset.cell) {
    filters.cell = button.dataset.cell;
    const { heatRow, heatCol } = button.dataset;
    updateHeatmap();
    document.querySelector(`[data-heat-row="${heatRow}"][data-heat-col="${heatCol}"]`)?.focus();
  }
});

main.addEventListener('input', event => {
  const field = event.target;
  if (field.id === 'answer' && session) {
    const now = performance.now();
    if (now >= session.deadline) {
      finishRound();
      return;
    }
    const value = field.value.trim();
    if (!value.startsWith(session.previous) || /^delete|^history/.test(event.inputType || '')) {
      session.edits += 1;
    }
    session.previous = value;
    if (!event.isComposing && /^\d+$/.test(value) && Number(value) === session.problem.answer) {
      recordAttempt('solved', now);
    }
  } else if (field.dataset.range) {
    const [op, side, index] = field.dataset.range.split(':');
    config.settings.operations[op][side][Number(index)] = Number.isNaN(field.valueAsNumber) ? null : field.valueAsNumber;
    changeSettings();
    refreshSettings();
  } else if (field.id === 'custom-seconds') {
    config.settings.duration = Number.isNaN(field.valueAsNumber) ? null : field.valueAsNumber;
    changeSettings();
    refreshSettings();
  }
});

main.addEventListener('change', event => {
  const field = event.target;
  if (field.dataset.operation) {
    const op = field.dataset.operation;
    config.settings.operations[op].enabled = field.checked;
    changeSettings();
    render();
    document.querySelector(`[data-operation="${op}"]`).focus();
  } else if (field.dataset.reverse) {
    const op = field.dataset.reverse;
    config.settings.operations[op].reverse = field.checked;
    changeSettings();
    render();
    document.querySelector(`[data-reverse="${op}"]`).focus();
  } else if (field.id === 'preset') {
    const preset = config.presets.find(item => item.id === field.value);
    config.presetId = preset?.id || '';
    if (preset) config.settings = structuredClone(preset.settings);
    persistSettings();
    render();
    document.querySelector('#preset').focus();
  } else if (field.id === 'attempt-sort') {
    review.sort = field.value;
    review.limit = 30;
    refreshAttemptReview();
    document.querySelector('#attempt-sort')?.focus({ preventScroll: true });
  } else if (field.id === 'trend-metric') {
    filters.metric = field.value;
    render();
    document.querySelector('#trend-metric')?.focus({ preventScroll: true });
  } else if (field.id === 'analytics-preset') {
    filters.preset = field.value;
    filters.heatOp = '';
    resetHeatmap();
    render();
    document.querySelector('#analytics-preset').focus();
  }
});

main.addEventListener('submit', event => {
  if (event.target.id !== 'preset-form') return;
  event.preventDefault();
  const field = document.querySelector('#preset-name');
  const name = field.value.trim();
  if (!name) {
    field.setCustomValidity('Enter a preset name.');
    field.reportValidity();
    return;
  }
  const existing = config.presets.find(preset => preset.name.toLowerCase() === name.toLowerCase());
  const preset = existing || { id: crypto.randomUUID() };
  Object.assign(preset, { name, settings: structuredClone(config.settings) });
  if (!existing) config.presets.push(preset);
  config.presetId = preset.id;
  persistSettings();
  document.querySelector('#preset-dialog').close();
  render();
  document.querySelector('#preset').focus();
});

main.addEventListener('input', event => {
  if (event.target.id === 'preset-name') event.target.setCustomValidity('');
});

main.addEventListener('close', event => {
  if (event.target.id === 'end-dialog' && session) document.querySelector('#answer')?.focus();
}, true);

document.addEventListener('keydown', event => {
  if (!session || event.key !== 'Escape' || document.querySelector('#end-dialog')?.open || event.repeat) return;
  event.preventDefault();
  recordAttempt('skip');
});

document.addEventListener('visibilitychange', () => {
  if (session && document.visibilityState === 'visible') tick();
});

window.addEventListener('hashchange', () => {
  if (session) {
    const destination = location.hash.slice(1);
    history.replaceState(null, '', session.route || '#practice');
    showEndDialog(destination);
    return;
  }
  render();
  window.scrollTo(0, 0);
});

if (rounds.length && !rounds.some(round => round.mode === 'normal')) {
  filters.mode = rounds.reduce((latest, round) => round.endedAt > latest.endedAt ? round : latest).mode;
}
render();
