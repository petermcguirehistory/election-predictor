// Polls vs results: the 11-03 forecast and the polls under it, read against the
// count (engine/review/site.py writes data/review.json from the review modules).
//
//   rvClosest     which estimate was closest -- polls, the model's pieces, the
//                 other forecasters -- as a mean error against the count, and the
//                 national environment the forecast used against the one the
//                 counts imply
//   rvRaces       every scored race, estimate against count, for any piece of the
//                 forecast or any other forecaster, with the scores recounted for
//                 whatever is selected
//   rvRace        one race, poll by poll: every poll raw and as the model read it,
//                 the forecast's range on election day, and the count
//   rvPollsters   each shop's error before and after the model's correction, by
//                 sponsor and by age, and every poll in a filterable table
//   rvOdds        were the probabilities honest: the count as a percentile of each
//                 race's draws, as published and with the national miss known
//   rvOthers      the other forecasters on the same races
//
// Sign convention, as in REVIEW.md: error = estimate - count, D-R points.
// Negative = the estimate was too Republican. Every number on the tab is read
// or recounted from the payload; none is typed here.
import d3 from '../d3.js';
import { C, svg, showTip, hideTip, fmtMargin, chamberName } from '../charts/util.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const f1 = v => (v == null ? '—' : Math.abs(v).toFixed(1));
// An error is a signed distance, not a margin: "-4.1" reads as "4.1 too far toward
// the Republicans" everywhere on this tab, and the axis says so in words.
const fmtErr = v => (v == null ? '—' : v === 0 ? '0.0' : (v < 0 ? '−' : '+') + Math.abs(v).toFixed(1));
const errWord = v => (v == null ? '' : v < 0 ? 'too Republican' : v > 0 ? 'too Democratic' : 'on the count');
const pct = (v, d = 0) => (v == null ? '—' : (100 * v).toFixed(d) + '%');
const tickM = t => (t === 0 ? 'even' : (t > 0 ? 'D' : 'R') + '+' + Math.abs(t));
const tickE = t => (t === 0 ? '0' : (t < 0 ? '−' : '+') + Math.abs(t));
const SHAPE = { house: d3.symbolCircle, senate: d3.symbolDiamond, governor: d3.symbolSquare };
const ORDER = ['house', 'senate', 'governor'];
const EDAY = new Date('2026-11-03T12:00:00Z');

function stats(errs) {
  const e = errs.filter(v => v != null && isFinite(v));
  const n = e.length;
  if (!n) return { n: 0 };
  const mean = d3.mean(e);
  return { n, mean, mae: d3.mean(e, Math.abs), rmse: Math.sqrt(d3.mean(e, v => v * v)),
           sd: n > 1 ? d3.deviation(e) : 0 };
}

function lede(host, html) { const p = el('p', 'night-lede'); p.innerHTML = html; host.append(p); return p; }
function note(host, html) { const p = el('p', 'chart-note'); p.innerHTML = html; host.append(p); return p; }
function h4(host, text) { host.append(el('h4', 'wl-h', text)); }
function cards(host, items) {
  const c = el('div', 'toplines night-cards');
  for (const [label, value, sub] of items) {
    const t = el('div', 'topline night-card');
    t.append(el('div', 'chamber', label));
    t.append(el('div', 'prob', value));
    if (sub) { const n = el('div', 'seats'); n.innerHTML = sub; t.append(n); }
    c.append(t);
  }
  host.append(c);
}
function toggle(host, opts, cur, onPick, label) {
  const g = el('div', 'toggle');
  if (label) g.setAttribute('aria-label', label);
  g.setAttribute('role', 'group');
  for (const [k, lab, disabled] of opts) {
    const b = el('button', k === cur ? 'on' : null, lab);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(k === cur));
    if (disabled) { b.disabled = true; b.title = disabled; }
    b.addEventListener('click', () => onPick(k));
    g.append(b);
  }
  host.append(g);
  return g;
}
function chip(host, label, on, onClick, title) {
  const b = el('button', 'chip' + (on ? ' on' : ''), label);
  b.type = 'button';
  b.setAttribute('aria-pressed', String(!!on));
  if (title) b.title = title;
  b.addEventListener('click', onClick);
  host.append(b);
  return b;
}
function bar(host) { const b = el('div', 'rv-bar'); host.append(b); return b; }
// Below this a chart is drawn at a phone's width with its labels rearranged,
// rather than scrolled sideways at desktop size with its data off the edge.
const narrowOf = host => (host.clientWidth || 999) < 560;

function table(host, head, rows, cls = 'plain') {
  const t = el('table', cls);
  const h = t.createTHead().insertRow();
  for (const [lab, num] of head) h.append(el('th', num ? 'num' : null, lab));
  const b = t.createTBody();
  for (const r of rows) {
    const tr = b.insertRow();
    if (r.cls) tr.className = r.cls;
    if (r.onClick) { tr.classList.add('rv-click'); tr.tabIndex = 0; tr.addEventListener('click', r.onClick);
                     tr.addEventListener('keydown', e => { if (e.key === 'Enter') r.onClick(); }); }
    r.cells.forEach((c, i) => {
      const td = el('td', head[i] && head[i][1] ? 'num' : null);
      td.innerHTML = c;
      tr.append(td);
    });
  }
  const w = el('div', 'rv-tscroll');
  w.append(t);
  host.append(w);
  return t;
}
const raceName = r => (r.dn && r.rn ? esc(r.dn) + ' v ' + esc(r.rn) : '');
const winTag = r => (r.win ? '<b style="color:' + (r.win === 'D' ? C.dem : C.rep) + '">' + esc(r.wn || r.win) + '</b> won' : 'uncalled');

// ---- shared state -----------------------------------------------------------
// The tab is one exploration: a race picked anywhere opens in "One race", and
// the controls of each chart keep their setting while the reader moves around.
const S = { x: 'mu', ch: 'all', zoom: 25, demean: false, race: null,
            shop: 'all', pch: 'all', late: false, sort: 'miss', minPolls: 10 };
let R = null, byId = null, pollsBy = null, redraw = {};

export function mountReview(payload, hosts, { onOpen }) {
  R = payload;
  byId = new Map(R.races.map(r => [r.id, r]));
  pollsBy = d3.group(R.polls, p => p.r);
  if (!S.race) S.race = defaultRace();
  redraw = {
    closest: () => rvClosest(hosts.closest),
    races: () => rvRaces(hosts.races),
    race: () => rvRace(hosts.race, onOpen),
    pollsters: () => rvPollsters(hosts.pollsters),
    odds: () => rvOdds(hosts.odds),
    others: () => rvOthers(hosts.others),
  };
  return redraw;
}

function pick(id, scroll = true) {
  if (!byId.has(id)) return;
  S.race = id;
  redraw.race();
  redraw.races();
  if (scroll) document.getElementById('s-rv-race')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// The race the tab opens on: the upset with the most polls behind it, which is
// the one where both the polls and the forecast can be seen going wrong.
function defaultRace() {
  const up = R.races.filter(r => r.upset && r.scored).sort((a, b) => b.np - a.np || a.id.localeCompare(b.id));
  return (up[0] || R.races.find(r => r.np > 0) || R.races[0]).id;
}

// ---- 1. who was closest -----------------------------------------------------

export function rvClosest(host) {
  host.replaceChildren();
  const L = R.ladder, E = R.environment;
  const scored = R.races.filter(r => r.scored);
  const all = stats(scored.map(r => r.mu - r.count));
  const unpolled = stats(scored.filter(r => !r.np).map(r => r.mu - r.count));
  const gb = E.generic_ballot, imp = E.implied_environment.house.env;
  cards(host, [
    ['Polls, final three weeks', fmtErr(L.polls_21d.raw.mean),
     errWord(L.polls_21d.raw.mean) + ' on average · ' + L.polls_21d.raw.n + ' polls'],
    ['Our forecast', fmtErr(all.mean), errWord(all.mean) + ' on average · ' + all.n + ' races'],
    ['National environment', 'D+' + gb.used.toFixed(1), 'used · the House counts imply <b>D+' + imp.toFixed(1) + '</b>'],
    ['Upsets', String(R.calls.upsets), 'expected ' + R.calls.upsets_expected + ' · <b>' + R.calls.upsets_dem + '</b> Democratic, '
      + R.calls.upsets_rep + ' Republican'],
  ]);

  h4(host, 'Mean error against the count');
  const OM = L.others_margins || {};
  const rows = [
    { g: 'Polls', label: 'Every poll', s: L.polls_21d.raw, unit: 'polls' },
    { g: 'Polls', label: 'Every poll, after house effects', s: L.polls_21d.adjusted, unit: 'polls' },
    { g: 'The ' + L.races.n_races + ' races with polls in the final three weeks', label: 'Simple poll average',
      s: L.races.simple_mean_of_final_21d_polls },
    { g: 'The ' + L.races.n_races + ' races with polls in the final three weeks', label: 'Our poll average',
      s: L.races.model_poll_average },
    { g: 'The ' + L.races.n_races + ' races with polls in the final three weeks', label: 'Our forecast', s: L.races.model_mu, ours: true },
    { g: 'Every scored race', label: 'Our forecast', s: all, ours: true },
    { g: 'Every scored race', label: 'Our forecast, unpolled races', s: unpolled, ours: true },
    ...(OM.electindex ? [{ g: 'Every scored race', label: 'ElectIndex', s: { n: OM.electindex.n, mean: OM.electindex.theirs.mean_error, mae: OM.electindex.theirs.mae } }] : []),
    ...(OM.ddhq ? [{ g: 'Every scored race', label: 'DDHQ / The Hill', s: { n: OM.ddhq.n, mean: OM.ddhq.theirs.mean_error, mae: OM.ddhq.theirs.mae } }] : []),
  ];
  ladder(host, rows);
  note(host, 'Each bar runs from the count (0) to the estimate\'s average error. Left of zero: the estimate gave '
    + 'the Republican more than the count did. The polls missed by <b>' + f1(L.polls_21d.raw.mean) + '</b> points on average; '
    + 'our forecast on the same races by <b>' + f1(L.races.model_mu.mean) + '</b>, and by <b>' + f1(unpolled.mean)
    + '</b> where it had no polls and leaned on the national environment alone.');

  h4(host, 'The national environment');
  envLine(host, E);
  note(host, 'The generic-ballot polls read <b>D+' + gb.after_house_effects.toFixed(1) + '</b> after house effects. '
    + 'The instrument correction, fitted on past cycles where this poll ran too Democratic, took off <b>'
    + gb.instrument_bias.toFixed(2) + '</b>, so the forecast used <b>D+' + gb.used.toFixed(1) + '</b>. Solving for the '
    + 'environment that would have left the House prior unbiased gives <b>D+' + imp.toFixed(1) + '</b> (' + E.implied_environment.house.n
    + ' races). The correction\'s own residual sd is ' + gb.instrument_bias_residual_sd.toFixed(2) + '; 2026\'s instrument error is z = '
    + E.miss.z_of_instrument_error.toFixed(1) + '.');
}

function ladder(host, rows) {
  const narrow = narrowOf(host);
  const W = narrow ? 360 : 720, rowH = narrow ? 40 : 26, gapH = 22, m = narrow ? { t: 8, r: 44, b: 40, l: 8 } : { t: 8, r: 92, b: 40, l: 250 };
  const groups = [...new Set(rows.map(r => r.g))];
  const H = m.t + rows.length * rowH + groups.length * gapH + m.b;
  const lo = Math.min(-2, d3.min(rows, r => r.s.mean) - 1), hi = Math.max(2, d3.max(rows, r => r.s.mean) + 1);
  const x = d3.scaleLinear().domain([Math.floor(lo), Math.ceil(hi)]).range([m.l, W - m.r]);
  const s = svg(host, W, H, 'Mean error of each estimate against the count');
  s.node().parentNode.style.maxWidth = (W + 40) + 'px';
  let y = m.t;
  for (const t of x.ticks(8)) {
    s.append('line').attr('x1', x(t)).attr('x2', x(t)).attr('y1', m.t).attr('y2', H - m.b)
      .attr('stroke', t === 0 ? C.faint : C.line).attr('stroke-width', t === 0 ? 1.4 : 1);
    s.append('text').attr('x', x(t)).attr('y', H - m.b + 14).attr('text-anchor', 'middle').attr('fill', C.muted)
      .attr('font-size', 10).text(tickE(t));
  }
  s.append('text').attr('x', x(0)).attr('y', H - 6).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 11)
    .text(narrow ? '← too R · count · too D →' : '← too Republican   ·   count   ·   too Democratic →');
  s.append('text').attr('x', W - m.r + 12).attr('y', m.t + 10).attr('fill', C.muted).attr('font-size', 10).text(narrow ? 'miss' : 'avg miss');
  for (const g of groups) {
    y += gapH;
    s.append('text').attr('x', 0).attr('y', y - 6).attr('fill', C.muted).attr('font-size', 10.5)
      .attr('letter-spacing', '.04em').text(g.toUpperCase());
    for (const r of rows.filter(q => q.g === g)) {
      const cy = y + rowH / 2;
      const row = s.append('g').attr('tabindex', 0)
        .on('pointerenter pointermove', e => showTip(e, '<b>' + esc(r.label) + '</b><br>mean error <b>' + fmtErr(r.s.mean)
          + '</b> ' + errWord(r.s.mean) + '<br>average miss ' + f1(r.s.mae) + (r.s.rmse ? ' · RMSE ' + f1(r.s.rmse) : '')
          + '<br><span class="tip-dim">n = ' + r.s.n + ' ' + (r.unit || 'races') + '</span>'))
        .on('pointerleave', hideTip);
      row.append('rect').attr('x', 0).attr('y', y).attr('width', W).attr('height', rowH).attr('fill', 'transparent');
      const by = narrow ? cy + 7 : cy;
      row.append('text').attr('x', narrow ? m.l : m.l - 12).attr('y', narrow ? cy - 6 : cy + 4).attr('text-anchor', narrow ? 'start' : 'end')
        .attr('fill', r.ours ? C.ink : C.dim).attr('font-size', narrow ? 11 : 12).attr('font-weight', r.ours ? 600 : 400)
        .text(r.label + '  (' + r.s.n + ')');
      const x0 = x(0), x1 = x(r.s.mean);
      row.append('rect').attr('x', Math.min(x0, x1)).attr('width', Math.max(1, Math.abs(x1 - x0)))
        .attr('y', by - 6).attr('height', 12).attr('rx', 2)
        .attr('fill', r.s.mean < 0 ? C.rep : C.dem).attr('fill-opacity', r.ours ? 0.9 : 0.55);
      row.append('text').attr('x', x1 + (r.s.mean < 0 ? -6 : 6)).attr('y', by + 4)
        .attr('text-anchor', r.s.mean < 0 ? 'end' : 'start').attr('fill', C.ink).attr('font-size', 11)
        .text(fmtErr(r.s.mean));
      row.append('text').attr('x', W - m.r + 12).attr('y', by + 4).attr('fill', C.dim).attr('font-size', 11)
        .attr('font-family', 'var(--mono)').text(f1(r.s.mae));
      y += rowH;
    }
  }
}

function envLine(host, E) {
  const gb = E.generic_ballot, nh = E.national_house_vote, imp = E.implied_environment.house.env;
  const pts = [
    { v: E.gb_polls.mean_margin_final_30d, label: 'generic-ballot polls', sub: 'simple mean, final 30 days', row: -1 },
    { v: gb.after_house_effects, label: 'our average', sub: 'after house effects', row: -2 },
    { v: gb.used, label: 'used', sub: 'after the instrument correction', row: 1, key: true },
    { v: nh.contested_margin, label: 'House vote', sub: nh.contested_races + ' contested seats', row: -2 },
    { v: imp, label: 'implied by the counts', sub: 'in the model\'s own prior', row: 1, key: true },
    ...(nh.nyt_national_line ? [{ v: nh.nyt_national_line.margin, label: 'all House votes', sub: 'NYT/AP national line', row: -1 }] : []),
  ];
  const W = 720, H = 190, m = { l: 24, r: 24 }, axisY = 104;
  const x = d3.scaleLinear().domain([0, Math.ceil(d3.max(pts, p => p.v) + 1)]).range([m.l, W - m.r]);
  const s = svg(host, W, H, 'The national environment: what the polls read, what the forecast used, what the counts imply',
    narrowOf(host) ? x((gb.used + imp) / 2) : null);
  s.node().parentNode.style.maxWidth = (W + 40) + 'px';
  s.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', axisY).attr('y2', axisY).attr('stroke', C.faint);
  for (const t of x.ticks(8)) {
    s.append('line').attr('x1', x(t)).attr('x2', x(t)).attr('y1', axisY - 3).attr('y2', axisY + 3).attr('stroke', C.faint);
    s.append('text').attr('x', x(t)).attr('y', axisY + 16).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 10)
      .text(t === 0 ? 'even' : 'D+' + t);
  }
  // The correction, and the miss: the two distances the whole review turns on.
  const arrow = (a, b, yy, label, colour) => {
    s.append('line').attr('x1', x(a)).attr('x2', x(b)).attr('y1', yy).attr('y2', yy).attr('stroke', colour).attr('stroke-width', 1.6);
    const dir = b > a ? 1 : -1;
    s.append('path').attr('d', 'M' + x(b) + ',' + yy + 'l' + (-7 * dir) + ',-4v8z').attr('fill', colour);
    s.append('text').attr('x', (x(a) + x(b)) / 2).attr('y', yy - 6).attr('text-anchor', 'middle').attr('fill', colour)
      .attr('font-size', 10.5).text(label);
  };
  arrow(gb.after_house_effects, gb.used, axisY + 34, 'correction −' + gb.instrument_bias.toFixed(2), C.muted);
  arrow(gb.used, imp, axisY + 62, 'the miss: ' + (imp - gb.used).toFixed(1) + ' points', C.accent);
  for (const p of pts) {
    const ty = p.row < 0 ? axisY - 22 + (p.row + 1) * 30 : null;
    s.append('circle').attr('cx', x(p.v)).attr('cy', axisY).attr('r', p.key ? 6 : 4.5)
      .attr('fill', p.key ? C.ink : C.surface).attr('stroke', p.key ? C.bg : C.dim).attr('stroke-width', p.key ? 2 : 1.5);
    if (p.row < 0) {
      s.append('line').attr('x1', x(p.v)).attr('x2', x(p.v)).attr('y1', ty + 6).attr('y2', axisY - 6).attr('stroke', C.line);
      s.append('text').attr('x', x(p.v)).attr('y', ty - 8).attr('text-anchor', 'middle').attr('fill', C.dim).attr('font-size', 11)
        .text(p.label + ' D+' + p.v.toFixed(1));
      s.append('text').attr('x', x(p.v)).attr('y', ty + 3).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 9.5)
        .text(p.sub);
    } else {
      s.append('text').attr('x', x(p.v)).attr('y', H - 14).attr('text-anchor', 'middle').attr('fill', C.ink).attr('font-size', 11.5)
        .attr('font-weight', 600).text(p.label + ' D+' + p.v.toFixed(1));
      s.append('text').attr('x', x(p.v)).attr('y', H - 2).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 9.5)
        .text(p.sub);
    }
  }
}

// ---- 2. every race ----------------------------------------------------------

const XOPT = [
  ['mu', 'Our forecast', r => r.mu],
  ['pavg', 'Our poll average', r => r.pavg],
  ['raw21', 'Raw polls, 3 wks', r => r.raw21],
  ['prior', 'Our prior', r => r.prior],
  ['electindex_m', 'ElectIndex', r => r.electindex_m],
  ['ddhq_m', 'DDHQ', r => r.ddhq_m],
];
const xName = k => XOPT.find(o => o[0] === k)[1];
const xVal = k => XOPT.find(o => o[0] === k)[2];

function selected() {
  const f = xVal(S.x);
  // Three-way races are left out: their margin is D-R while a third candidate
  // takes a third of the vote, and none of these estimates is that quantity.
  let rows = R.races.filter(r => r.scored && !r.tw && f(r) != null && (S.ch === 'all' || r.ch === S.ch))
    .map(r => ({ r, x: f(r), y: r.count }));
  const shared = rows.length ? d3.mean(rows, d => d.x - d.y) : 0;
  if (S.demean) rows = rows.map(d => ({ ...d, x: d.x - shared }));
  return { rows, shared };
}

export function rvRaces(host) {
  host.replaceChildren();
  const ctl = bar(host);
  toggle(ctl, XOPT.map(([k, lab]) => [k, lab]), S.x, k => { S.x = k; redraw.races(); }, 'Estimate on the horizontal axis');
  const ctl2 = bar(host);
  toggle(ctl2, [['all', 'All'], ...ORDER.map(c => [c, chamberName(c)])], S.ch, k => { S.ch = k; redraw.races(); }, 'Chamber');
  toggle(ctl2, [[25, '±25'], [50, '±50'], [0, 'All']], S.zoom, k => { S.zoom = k; redraw.races(); }, 'Zoom');
  chip(ctl2, 'Take out the shared miss', S.demean, () => { S.demean = !S.demean; redraw.races(); },
    'Shift every estimate by the average error of the races shown, leaving only how well it ranked them');

  const { rows, shared } = selected();
  scatter(host, rows);
  const legend = el('div', 'rv-legend');
  legend.innerHTML = ORDER.map(c => '<span><svg width="14" height="14" viewBox="-7 -7 14 14"><path d="'
      + d3.symbol(SHAPE[c], 70)() + '" fill="' + C.dim + '"/></svg>' + chamberName(c) + '</span>').join('')
    + '<span><i style="background:' + C.dem + '"></i>Democrat won</span><span><i style="background:' + C.rep + '"></i>Republican won</span>'
    + '<span><i class="ring" style="border-color:' + C.accent + '"></i>upset</span>';
  host.append(legend);

  const errs = rows.map(d => d.x - d.y);
  const st = stats(errs);
  const right = rows.filter(d => Math.sign(d.x) === Math.sign(d.y)).length;
  note(host, '<b>' + st.n + '</b> races. Points <b>above the diagonal</b> landed bluer than the estimate. '
    + (S.demean
      ? 'Every estimate here is shifted by <b>' + fmtErr(-shared) + '</b>, its average error on these races, so what is left is ranking: sd <b>' + f1(st.sd) + '</b>.'
      : xName(S.x) + ' was <b>' + f1(st.mean) + '</b> points ' + errWord(st.mean) + ' on average, missed by ' + f1(st.mae)
        + ', and had the winner on the right side of zero in <b>' + right + '</b> of ' + st.n + '.')
    + ' Click a race to open it below.');

  const per = [...ORDER.filter(c => S.ch === 'all' || c === S.ch).map(c => {
    const e = rows.filter(d => d.r.ch === c);
    return [chamberName(c), stats(e.map(d => d.x - d.y)), e.filter(d => Math.sign(d.x) === Math.sign(d.y)).length];
  }), ...(S.ch === 'all' ? [['All', st, right]] : [])];
  table(host, [['', 0], ['Races', 1], ['Mean error', 1], ['Avg miss', 1], ['RMSE', 1], ['sd', 1], ['Right side of zero', 1]],
    per.filter(p => p[1].n).map(([lab, s, rt]) => ({ cls: lab === 'All' ? 'brk' : null,
      cells: [lab, s.n, '<b>' + fmtErr(s.mean) + '</b>', f1(s.mae), f1(s.rmse), f1(s.sd), rt + ' of ' + s.n] })));
}

function scatter(host, rows) {
  const narrow = narrowOf(host);
  const W = narrow ? 360 : 640, H = narrow ? 380 : 560, m = { t: 16, r: 12, b: 46, l: narrow ? 46 : 54 };
  const ext = S.zoom || Math.ceil(d3.max(rows, d => Math.max(Math.abs(d.x), Math.abs(d.y))) / 10) * 10 || 50;
  const x = d3.scaleLinear().domain([-ext, ext]).range([m.l, W - m.r]);
  const y = d3.scaleLinear().domain([-ext, ext]).range([H - m.b, m.t]);
  const clamp = v => Math.max(-ext, Math.min(ext, v));
  const s = svg(host, W, H, 'Every scored race: ' + xName(S.x) + ' against the counted margin');
  s.node().parentNode.style.maxWidth = (W + 40) + 'px';
  // The two quadrants where the estimate and the count disagree on the winner.
  s.append('rect').attr('x', x(-ext)).attr('y', y(ext)).attr('width', x(0) - x(-ext)).attr('height', y(0) - y(ext))
    .attr('fill', C.dem).attr('fill-opacity', 0.06);
  s.append('rect').attr('x', x(0)).attr('y', y(0)).attr('width', x(ext) - x(0)).attr('height', y(-ext) - y(0))
    .attr('fill', C.rep).attr('fill-opacity', 0.06);
  s.append('text').attr('x', x(-ext) + 8).attr('y', y(ext) + 16).attr('fill', C.muted).attr('font-size', 10.5).text(narrow ? 'R ahead, D won' : 'R ahead in the estimate, D won');
  s.append('text').attr('x', x(ext) - 8).attr('y', y(-ext) - 8).attr('text-anchor', 'end').attr('fill', C.muted).attr('font-size', 10.5)
    .text(narrow ? 'D ahead, R won' : 'D ahead in the estimate, R won');
  const ticks = x.ticks(narrow ? 5 : ext > 30 ? 6 : 10);
  for (const t of ticks) {
    s.append('line').attr('x1', x(t)).attr('x2', x(t)).attr('y1', m.t).attr('y2', H - m.b).attr('stroke', t === 0 ? C.faint : C.line);
    s.append('line').attr('y1', y(t)).attr('y2', y(t)).attr('x1', m.l).attr('x2', W - m.r).attr('stroke', t === 0 ? C.faint : C.line);
    s.append('text').attr('x', x(t)).attr('y', H - m.b + 14).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 10).text(tickM(t));
    s.append('text').attr('x', m.l - 6).attr('y', y(t) + 3).attr('text-anchor', 'end').attr('fill', C.muted).attr('font-size', 10).text(tickM(t));
  }
  s.append('line').attr('x1', x(-ext)).attr('y1', y(-ext)).attr('x2', x(ext)).attr('y2', y(ext))
    .attr('stroke', C.ink).attr('stroke-opacity', 0.5).attr('stroke-dasharray', '5 4');
  s.append('text').attr('x', x(ext * 0.62)).attr('y', y(ext * 0.62) - 8).attr('fill', C.dim).attr('font-size', 10.5)
    .attr('transform', 'rotate(-' + (Math.atan2(y(-ext) - y(ext), x(ext) - x(-ext)) * 180 / Math.PI) + ' ' + x(ext * 0.62) + ' ' + (y(ext * 0.62) - 8) + ')')
    .attr('text-anchor', 'middle').text('estimate = count');
  s.append('text').attr('x', (m.l + W - m.r) / 2).attr('y', H - 8).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 11)
    .text(xName(S.x) + (S.demean ? ', shared miss taken out' : '') + ' →');
  s.append('text').attr('transform', 'translate(14,' + ((m.t + H - m.b) / 2) + ') rotate(-90)').attr('text-anchor', 'middle')
    .attr('fill', C.muted).attr('font-size', 11).text('counted margin →');
  const sorted = rows.slice().sort((a, b) => (a.r.id === S.race) - (b.r.id === S.race) || a.r.upset - b.r.upset);
  s.append('g').selectAll('path').data(sorted, d => d.r.id).join('path')
    .attr('d', d => d3.symbol(SHAPE[d.r.ch], d.r.id === S.race ? 190 : d.r.ch === 'house' ? 46 : 70)())
    .attr('transform', d => 'translate(' + x(clamp(d.x)) + ',' + y(clamp(d.y)) + ')')
    .attr('fill', d => (d.r.win === 'D' ? C.dem : d.r.win === 'R' ? C.rep : C.faint))
    .attr('fill-opacity', d => (Math.abs(d.x) > ext || Math.abs(d.y) > ext ? 0.35 : 0.85))
    .attr('stroke', d => (d.r.id === S.race ? C.ink : d.r.upset ? C.accent : C.bg))
    .attr('stroke-width', d => (d.r.id === S.race ? 2.5 : d.r.upset ? 2 : 0.8))
    .style('cursor', 'pointer').attr('tabindex', 0)
    .on('pointerenter pointermove', (e, d) => showTip(e, '<b>' + esc(d.r.id) + '</b> ' + raceName(d.r) + '<br>'
      + xName(S.x) + ' <b>' + fmtMargin(d.x) + '</b> · count <b>' + fmtMargin(d.y) + '</b><br>error ' + fmtErr(d.x - d.y)
      + ' ' + errWord(d.x - d.y) + '<br><span class="tip-dim">P(D) ' + pct(d.r.p) + ' · ' + (d.r.np ? d.r.np + ' polls' : 'no polls')
      + (d.r.upset ? ' · upset' : '') + '</span>'))
    .on('pointerleave', hideTip)
    .on('click', (e, d) => { hideTip(); pick(d.r.id); })
    .on('keydown', (e, d) => { if (e.key === 'Enter') pick(d.r.id); });
}

// ---- 3. one race ------------------------------------------------------------

export function rvRace(host, onOpen) {
  host.replaceChildren();
  const r = byId.get(S.race);
  const ctl = bar(host);
  const inp = el('input', 'rv-find');
  inp.type = 'search';
  inp.placeholder = 'Find a race: NC-06, Osborn, Maine…';
  inp.setAttribute('aria-label', 'Find a race');
  inp.setAttribute('list', 'rv-races');
  const dl = el('datalist');
  dl.id = 'rv-races';
  for (const q of R.races) {
    const o = el('option');
    o.value = q.id + (q.dn || q.rn ? ' — ' + [q.dn, q.rn].filter(Boolean).join(' v ') : '');
    dl.append(o);
  }
  inp.addEventListener('change', () => {
    const v = inp.value.trim().toUpperCase();
    const id = v.split(' ')[0];
    if (byId.has(id)) return pick(id, false);
    const hit = R.races.find(q => (q.id + ' ' + (q.dn || '') + ' ' + (q.rn || '')).toUpperCase().includes(v));
    if (hit) pick(hit.id, false);
  });
  ctl.append(inp, dl);
  const ups = R.races.filter(q => q.upset).sort((a, b) => Math.abs(a.p - 0.5) < Math.abs(b.p - 0.5) ? 1 : -1).slice(0, 4);
  const miss = R.races.filter(q => q.scored && q.np >= 3 && !q.tw).sort((a, b) => Math.abs(b.mu - b.count) - Math.abs(a.mu - a.count)).slice(0, 3);
  const quick = el('span', 'rv-quick');
  quick.append(el('span', 'rv-quick-l', 'Upsets'));
  for (const q of ups) chip(quick, q.id, q.id === S.race, () => pick(q.id, false));
  quick.append(el('span', 'rv-quick-l', 'Largest polled misses'));
  for (const q of miss) chip(quick, q.id, q.id === S.race, () => pick(q.id, false));
  ctl.append(quick);
  if (!r) return;

  const head = el('div', 'rv-race-head');
  head.innerHTML = '<h3>' + esc(r.id) + ' <span>' + raceName(r) + '</span></h3><p>' + winTag(r)
    + (r.count != null ? ', <b>' + fmtMargin(r.count) + '</b>' : '') + ' · forecast ' + fmtMargin(r.mu) + ', P(D) ' + pct(r.p)
    + (r.upset ? ' · <b style="color:' + C.accent + '">upset</b>' : '') + (r.cert ? '' : ' · not yet certified') + '</p>';
  const openBtn = el('button', 'chip', 'Open in the forecast');
  openBtn.type = 'button';
  openBtn.addEventListener('click', () => onOpen(r.id));
  head.append(openBtn);
  host.append(head);

  const polls = (pollsBy.get(r.id) || []).filter(p => p.ob);
  const off = (pollsBy.get(r.id) || []).length - polls.length;
  raceChart(host, r, polls);
  const legend = el('div', 'rv-legend');
  legend.innerHTML = '<span><svg width="30" height="12"><line x1="5" x2="25" y1="6" y2="6" stroke="' + C.faint + '"/>'
    + '<circle cx="5" cy="6" r="4" fill="none" stroke="' + C.dim + '" stroke-width="1.5"/><circle cx="25" cy="6" r="2.6" fill="' + C.dim + '"/></svg>'
    + 'poll as published → as the model read it</span>'
    + '<span><i style="background:' + C.faint + ';opacity:.7"></i>forecast 80% range</span>'
    + '<span><i style="background:' + C.ink + ';height:3px"></i>forecast</span>'
    + '<span><i style="background:' + C.accent + ';height:3px"></i>count</span>';
  host.append(legend);

  const two = el('div', 'after-two');
  host.append(two);
  const facts = el('div');
  two.append(facts);
  const err = (a) => (a == null || r.count == null || !r.scored ? '—' : fmtErr(a - r.count));
  table(facts, [['', 0], ['Margin', 1], ['Error', 1]], [
    { cells: ['Prior (no polls)', fmtMargin(r.prior), err(r.prior)] },
    { cells: ['Raw polls, final 3 weeks' + (r.n21 ? ' (' + r.n21 + ')' : ''), fmtMargin(r.raw21), err(r.raw21)] },
    { cells: ['Our poll average', fmtMargin(r.pavg), err(r.pavg)] },
    { cells: ['<b>Forecast</b>' + (r.w != null ? ' (weight on polls ' + r.w.toFixed(2) + ')' : ''), '<b>' + fmtMargin(r.mu) + '</b>', '<b>' + err(r.mu) + '</b>'] },
    { cells: ['80% range', fmtMargin(r.p10) + ' to ' + fmtMargin(r.p90), ''] },
    ...(r.electindex_m != null ? [{ cells: ['ElectIndex', fmtMargin(r.electindex_m), err(r.electindex_m)] }] : []),
    ...(r.ddhq_m != null ? [{ cells: ['DDHQ', fmtMargin(r.ddhq_m), err(r.ddhq_m)] }] : []),
    { cls: 'brk', cells: ['<b>Count</b>', '<b>' + fmtMargin(r.count) + '</b>', ''] },
  ]);
  const odds = el('div');
  two.append(odds);
  table(odds, [['', 0], ['P(D wins)', 1]], [
    { cells: ['Our forecast', '<b>' + pct(r.p, 1) + '</b>'] },
    { cells: ['…had it known the national miss', pct(r.p_given, 1)] },
    ...(r.electindex_p != null ? [{ cells: ['ElectIndex', pct(r.electindex_p, 1)] }] : []),
    ...(r.ddhq_p != null ? [{ cells: ['DDHQ', pct(r.ddhq_p, 1)] }] : []),
    ...(r.polymarket_p != null ? [{ cells: ['Polymarket', pct(r.polymarket_p, 1)] }] : []),
    { cls: 'brk', cells: ['Count as a percentile of the forecast', r.pit != null ? pct(r.pit) : '—'] },
  ]);
  const why = [];
  if (!r.scored) why.push(r.unc ? 'uncontested' : r.jungle ? 'a Louisiana jungle race: no D-v-R margin to score'
    : r.locked ? 'one party on the ballot' : r.rcv ? 'ranked choice, won in the first round: the forecast is of a final round that was never run' : 'not scored');
  if (r.tw) why.push('three-way race: the margin columns are D-R while a third candidate took a share');
  if (r.ind) why.push('an independent holds the D slot; their polls are shown in that frame');
  if (off) why.push(off + ' poll' + (off > 1 ? 's' : '') + ' of a matchup not on the ballot left out');
  if (why.length) note(host, why.map(esc).join(' · '));

  if (polls.length) {
    h4(host, 'Every poll (' + polls.length + ')');
    const wrap = el('div', 'rv-scroll');
    host.append(wrap);
    table(wrap, [['Ended', 0], ['Pollster', 0], ['Poll', 1], ['As read', 1], ['Error', 1]],
      polls.slice().sort((a, b) => b.d.localeCompare(a.d)).map(p => ({ cells: [
        p.d.slice(5), esc(p.p.length > 30 ? p.p.slice(0, 28) + '…' : p.p)
          + (p.sp === 'D' ? ' <span class="rv-tag">D sponsor</span>' : p.sp === 'R' ? ' <span class="rv-tag">R sponsor</span>' : p.sp === 'internal' ? ' <span class="rv-tag">internal</span>' : ''),
        fmtMargin(p.m), fmtMargin(p.a), p.e == null ? '—' : '<b>' + fmtErr(p.e) + '</b>'] })));
  } else {
    note(host, 'No poll of this matchup: the forecast is the prior, '
      + 'built from the seat\'s presidential lean, the national environment, incumbency and fundraising.');
  }
}

function raceChart(host, r, polls) {
  const narrow = narrowOf(host);
  const W = narrow ? 360 : 720, H = narrow ? 260 : 300, m = { t: 18, r: narrow ? 100 : 124, b: 30, l: 44 };
  const dates = polls.map(p => new Date(p.d + 'T12:00:00Z'));
  const start = dates.length ? d3.min(dates) : new Date('2026-08-01T12:00:00Z');
  const x = d3.scaleUtc().domain([d3.timeDay.offset(start, -5), d3.timeDay.offset(EDAY, 9)]).range([m.l, W - m.r]);
  const vals = [r.count, r.mu, r.p10, r.p90, r.prior, r.pavg, ...polls.flatMap(p => [p.m, p.a])].filter(v => v != null);
  const lo = d3.min(vals) - 3, hi = d3.max(vals) + 3;
  const y = d3.scaleLinear().domain([lo, hi]).nice().range([H - m.b, m.t]);
  const s = svg(host, W, H, r.id + ': every poll, the forecast and the count');
  s.node().parentNode.style.maxWidth = (W + 40) + 'px';
  for (const t of y.ticks(6)) {
    s.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(t)).attr('y2', y(t)).attr('stroke', t === 0 ? C.faint : C.line);
    s.append('text').attr('x', m.l - 6).attr('y', y(t) + 3).attr('text-anchor', 'end').attr('fill', C.muted).attr('font-size', 10).text(tickM(t));
  }
  for (const t of x.ticks(narrow ? 3 : 6)) {
    s.append('text').attr('x', x(t)).attr('y', H - m.b + 15).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 10)
      .text(d3.utcFormat('%b %-d')(t));
  }
  const ex = x(EDAY);
  s.append('line').attr('x1', ex).attr('x2', ex).attr('y1', m.t).attr('y2', H - m.b).attr('stroke', C.faint).attr('stroke-dasharray', '3 3');
  s.append('text').attr('x', ex).attr('y', m.t - 4).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 10).text('election day');
  if (r.count != null) {
    s.append('line').attr('x1', m.l).attr('x2', W - m.r + 4).attr('y1', y(r.count)).attr('y2', y(r.count))
      .attr('stroke', C.accent).attr('stroke-width', 2);
    s.append('text').attr('x', W - m.r + 8).attr('y', y(r.count) + 4).attr('fill', C.accent).attr('font-size', 11.5).attr('font-weight', 600)
      .text('count ' + fmtMargin(r.count));
  }
  if (r.p10 != null) {
    s.append('rect').attr('x', ex - 7).attr('width', 14).attr('y', y(r.p90)).attr('height', Math.max(1, y(r.p10) - y(r.p90)))
      .attr('fill', C.faint).attr('fill-opacity', 0.55).attr('rx', 2);
  }
  s.append('line').attr('x1', ex - 11).attr('x2', ex + 11).attr('y1', y(r.mu)).attr('y2', y(r.mu)).attr('stroke', C.ink).attr('stroke-width', 3);
  const lab = [[r.mu, 'forecast ' + fmtMargin(r.mu), C.ink]];
  if (r.prior != null && Math.abs(y(r.prior) - y(r.mu)) > 12) {
    s.append('path').attr('d', d3.symbol(d3.symbolDiamond, 46)()).attr('transform', 'translate(' + (ex + 18) + ',' + y(r.prior) + ')')
      .attr('fill', 'none').attr('stroke', C.muted).attr('stroke-width', 1.4);
    lab.push([r.prior, 'prior ' + fmtMargin(r.prior), C.muted]);
  }
  for (const [v, t, c] of lab) {
    if (r.count != null && Math.abs(y(v) - y(r.count)) < 13) continue;
    s.append('text').attr('x', ex + 26).attr('y', y(v) + 4).attr('fill', c).attr('font-size', 10.5).text(t);
  }
  const g = s.append('g');
  for (const p of polls) {
    const px = x(new Date(p.d + 'T12:00:00Z'));
    const gg = g.append('g').attr('tabindex', 0)
      .on('pointerenter pointermove', e => showTip(e, '<b>' + esc(p.p) + '</b> · ended ' + p.d + '<br>poll <b>' + fmtMargin(p.m)
        + '</b> · as read ' + fmtMargin(p.a) + (p.he ? ' <span class="tip-dim">(correction ' + fmtErr(-p.he) + ')</span>' : '')
        + (p.e != null ? '<br>error ' + fmtErr(p.e) + ' ' + errWord(p.e) : '')
        + '<br><span class="tip-dim">' + [p.n ? 'n=' + p.n : null, p.pop, p.sp === 'D' ? 'Democratic sponsor' : p.sp === 'R' ? 'Republican sponsor' : p.sp].filter(Boolean).join(' · ') + '</span>'))
      .on('pointerleave', hideTip);
    if (p.a != null && Math.abs(p.a - p.m) > 0.05) {
      gg.append('line').attr('x1', px).attr('x2', px).attr('y1', y(p.m)).attr('y2', y(p.a)).attr('stroke', C.faint);
      gg.append('circle').attr('cx', px).attr('cy', y(p.a)).attr('r', 2.6).attr('fill', C.dim);
    }
    gg.append('circle').attr('cx', px).attr('cy', y(p.m)).attr('r', 4).attr('fill', C.surface).attr('fill-opacity', 0.6)
      .attr('stroke', C.dim).attr('stroke-width', 1.5);
    gg.append('circle').attr('cx', px).attr('cy', y(p.m)).attr('r', 9).attr('fill', 'transparent');
  }
}

// ---- 4. pollsters -----------------------------------------------------------

export function rvPollsters(host) {
  host.replaceChildren();
  const P = R.pollsters, L = R.ladder;
  const scoredPolls = R.polls.filter(p => p.e != null && !p.ind);
  const allRaw = stats(scoredPolls.map(p => p.e));
  const ctl = bar(host);
  toggle(ctl, [[5, '5+ polls'], [10, '10+'], [20, '20+']], S.minPolls, k => { S.minPolls = k; redraw.pollsters(); }, 'Minimum polls');
  const shops = P.shops.filter(s => s.n >= S.minPolls).sort((a, b) => a.err_raw - b.err_raw);
  dumbbell(host, shops.map(s => ({
    label: s.pollster.length > 34 ? s.pollster.slice(0, 32) + '…' : s.pollster, n: s.n, raw: s.err_raw, adj: s.err_adj,
    tip: '<b>' + esc(s.pollster) + '</b><br>' + s.n + ' polls of ' + s.races + ' races<br>as published <b>' + fmtErr(s.err_raw)
      + '</b> · as read ' + fmtErr(s.err_adj) + '<br>against the other polls of the same races ' + fmtErr(s.rel)
      + '<br><span class="tip-dim">correction applied ' + fmtErr(-s.he) + (s.rated ? ', from its record' : ', in-cycle') + '</span>',
    onClick: () => { S.shop = s.pollster; redraw.pollsters(); document.getElementById('rv-polls')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
  })), { ref: allRaw.mean, refLabel: 'every poll ' + fmtErr(allRaw.mean), title: 'Each pollster\'s mean error, as published and as the model read it' });
  const best = shops.slice().sort((a, b) => Math.abs(a.err_raw) - Math.abs(b.err_raw))[0];
  const left = shops.filter(s => s.err_raw < 0).length;
  note(host, 'Hollow: the polls as published. Filled: after the model subtracted the shop\'s house effect and sponsor lean. '
    + '<b>' + left + '</b> of these ' + shops.length + ' shops sat left of the count. A miss most shops shared is invisible to a '
    + 'correction measured against the other polls of the same race. '
    + (best ? 'Closest on average: <b>' + esc(best.pollster) + '</b>, ' + fmtErr(best.err_raw) + '. ' : '')
    + 'Click a pollster for its polls.');

  const two = el('div', 'after-two');
  host.append(two);
  const sp = el('div'); two.append(sp);
  h4(sp, 'By sponsor');
  const SP = [['D sponsor', 'Democratic sponsor'], ['nonpartisan', 'Nonpartisan'], ['R sponsor', 'Republican sponsor'], ['internal', 'Campaign internal']];
  dumbbell(sp, SP.filter(([k]) => P.by_sponsor[k]).map(([k, lab]) => ({ label: lab, n: P.by_sponsor[k].raw.n,
    raw: P.by_sponsor[k].raw.mean, adj: P.by_sponsor[k].adjusted.mean,
    tip: '<b>' + lab + '</b>, ' + P.by_sponsor[k].raw.n + ' polls<br>as published ' + fmtErr(P.by_sponsor[k].raw.mean) + ' · as read '
      + fmtErr(P.by_sponsor[k].adjusted.mean) })), { compact: true });
  const D = P.by_sponsor['D sponsor'];
  const spAll = Object.values(P.by_sponsor);
  const dLeast = D && spAll.every(v => Math.abs(D.raw.mean) <= Math.abs(v.raw.mean));
  if (D) note(sp, 'The model assumes a Democratic sponsor\'s poll leans Democratic and subtracts that lean. Those polls were '
    + (dLeast ? 'the least wrong' : 'off by') + ' (' + fmtErr(D.raw.mean) + ' as published); the correction moved them to '
    + fmtErr(D.adjusted.mean) + '.');
  const ag = el('div'); two.append(ag);
  h4(ag, 'By days before the election');
  dumbbell(ag, Object.entries(P.by_age).map(([k, v]) => ({ label: k.endsWith('-') ? k.slice(0, -1) + '+ days' : k + ' days', n: v.raw.n,
    raw: v.raw.mean, adj: v.adjusted.mean,
    tip: '<b>' + k + ' days out</b>, ' + v.raw.n + ' polls<br>as published ' + fmtErr(v.raw.mean) + ' · as read ' + fmtErr(v.adjusted.mean)
      + '<br>avg miss ' + f1(v.raw.mae) })), { compact: true });
  const ages = Object.values(P.by_age);
  const sameWay = ages.every(v => Math.sign(v.raw.mean) === Math.sign(ages[0].raw.mean));
  note(ag, 'Average miss ' + f1(ages[0].raw.mae) + ' in the final week against ' + f1(ages[ages.length - 1].raw.mae)
    + ' two months out' + (sameWay ? '; every bin leaned ' + (ages[0].raw.mean < 0 ? 'Republican' : 'Democratic') + '.' : '.'));

  // Every poll, filterable.
  const box = el('div');
  box.id = 'rv-polls';
  host.append(box);
  h4(box, 'Every poll');
  const ctl2 = bar(box);
  const sel = el('select', 'rv-select');
  sel.setAttribute('aria-label', 'Pollster');
  const names = [...d3.rollup(scoredPolls, v => v.length, p => p.p)].sort((a, b) => b[1] - a[1]);
  for (const [k, lab] of [['all', 'All pollsters'], ...names.map(([p, n]) => [p, p + ' (' + n + ')'])]) {
    const o = el('option', null, lab); o.value = k; if (k === S.shop) o.selected = true; sel.append(o);
  }
  sel.addEventListener('change', () => { S.shop = sel.value; redraw.pollsters(); document.getElementById('rv-polls')?.scrollIntoView({ block: 'start' }); });
  ctl2.append(sel);
  toggle(ctl2, [['all', 'All'], ...ORDER.map(c => [c, chamberName(c)])], S.pch, k => { S.pch = k; redraw.pollsters(); }, 'Chamber');
  chip(ctl2, 'Final 3 weeks', S.late, () => { S.late = !S.late; redraw.pollsters(); });
  toggle(ctl2, [['miss', 'Largest miss'], ['new', 'Newest']], S.sort, k => { S.sort = k; redraw.pollsters(); }, 'Sort');
  const chOf = id => byId.get(id)?.ch;
  const rows = scoredPolls.filter(p => (S.shop === 'all' || p.p === S.shop) && (S.pch === 'all' || chOf(p.r) === S.pch)
    && (!S.late || p.do <= 21));
  const st = stats(rows.map(p => p.e)), sa = stats(rows.map(p => p.ea));
  note(box, '<b>' + st.n + '</b> polls: mean error <b>' + fmtErr(st.mean) + '</b> as published, ' + fmtErr(sa.mean)
    + ' as read; average miss ' + f1(st.mae) + ' → ' + f1(sa.mae) + '.');
  const shown = rows.slice().sort(S.sort === 'miss' ? (a, b) => Math.abs(b.e) - Math.abs(a.e) : (a, b) => b.d.localeCompare(a.d)).slice(0, 60);
  const wrap = el('div', 'rv-scroll');
  box.append(wrap);
  table(wrap, [['Race', 0], ['Ended', 0], ['Pollster', 0], ['Poll', 1], ['Count', 1], ['Error', 1], ['As read', 1]],
    shown.map(p => ({ onClick: () => pick(p.r), cells: [
      '<b>' + esc(p.r) + '</b>' + (byId.get(p.r)?.tw ? ' <span class="rv-tag" title="Three-way race: the poll and count are D−R while a third candidate took a large share">3-way</span>' : ''),
      p.d.slice(5), esc(p.p.length > 30 ? p.p.slice(0, 28) + '…' : p.p), fmtMargin(p.m),
      fmtMargin(byId.get(p.r)?.count), '<b>' + fmtErr(p.e) + '</b>', fmtErr(p.ea)] })));
  if (rows.length > shown.length) note(box, 'Showing ' + shown.length + ' of ' + rows.length + '. Narrow by pollster or chamber for the rest.');
}

function dumbbell(host, items, { ref = null, refLabel = '', title = 'Mean error, as published and as read', compact = false } = {}) {
  const narrow = narrowOf(host);
  const W = compact || narrow ? 380 : 720, rowH = compact ? 24 : 20, m = { t: 20, r: 14, b: 34, l: compact ? 140 : narrow ? 150 : 230 };
  if (narrow && !compact) items = items.map(i => ({ ...i, label: i.label.length > 16 ? i.label.slice(0, 15) + '…' : i.label }));
  const H = m.t + items.length * rowH + m.b;
  const ext = d3.extent(items.flatMap(i => [i.raw, i.adj]).concat([0, ref ?? 0]));
  const x = d3.scaleLinear().domain([Math.floor(ext[0] - 1), Math.ceil(ext[1] + 1)]).range([m.l, W - m.r]);
  const s = svg(host, W, H, title);
  s.node().parentNode.style.maxWidth = (W + 40) + 'px';
  for (const t of x.ticks(compact ? 5 : 8)) {
    s.append('line').attr('x1', x(t)).attr('x2', x(t)).attr('y1', m.t).attr('y2', H - m.b).attr('stroke', t === 0 ? C.faint : C.line)
      .attr('stroke-width', t === 0 ? 1.4 : 1);
    s.append('text').attr('x', x(t)).attr('y', H - m.b + 14).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 10).text(tickE(t));
  }
  s.append('text').attr('x', x(0)).attr('y', m.t - 8).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 10).text('count');
  s.append('text').attr('x', (m.l + W - m.r) / 2).attr('y', H - 4).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 10.5)
    .text(W < 500 ? '← too R · error, points · too D →' : '← too Republican · error, points · too Democratic →');
  if (ref != null) {
    s.append('line').attr('x1', x(ref)).attr('x2', x(ref)).attr('y1', m.t).attr('y2', H - m.b).attr('stroke', C.accent).attr('stroke-dasharray', '4 3');
    s.append('text').attr('x', x(ref) + (ref < 0 ? -5 : 5)).attr('y', m.t - 8).attr('text-anchor', ref < 0 ? 'end' : 'start')
      .attr('fill', C.accent).attr('font-size', 10).text(refLabel);
  }
  items.forEach((it, i) => {
    const cy = m.t + i * rowH + rowH / 2;
    const g = s.append('g').attr('tabindex', 0).style('cursor', it.onClick ? 'pointer' : null)
      .on('pointerenter pointermove', e => showTip(e, it.tip)).on('pointerleave', hideTip);
    if (it.onClick) g.on('click', () => { hideTip(); it.onClick(); }).on('keydown', e => { if (e.key === 'Enter') it.onClick(); });
    g.append('rect').attr('x', 0).attr('y', cy - rowH / 2).attr('width', W).attr('height', rowH).attr('fill', 'transparent');
    g.append('text').attr('x', m.l - 10).attr('y', cy + 4).attr('text-anchor', 'end').attr('fill', C.dim).attr('font-size', 11)
      .text(it.label + (compact ? '' : '  ' + it.n));
    g.append('line').attr('x1', x(it.raw)).attr('x2', x(it.adj)).attr('y1', cy).attr('y2', cy).attr('stroke', C.faint).attr('stroke-width', 2);
    g.append('circle').attr('cx', x(it.adj)).attr('cy', cy).attr('r', 4).attr('fill', C.ink);
    g.append('circle').attr('cx', x(it.raw)).attr('cy', cy).attr('r', 4.5).attr('fill', C.bg).attr('stroke', C.ink).attr('stroke-width', 1.5);
  });
}

// ---- 5. were the odds honest ------------------------------------------------

export function rvOdds(host) {
  host.replaceChildren();
  const A = R.margins, G = R.given_national, nat = G.realized_national;
  cards(host, [
    ['Brier score', R.calls.brier.toFixed(3), 'the model expected <b>' + R.calls.brier_expected.toFixed(3) + '</b> of itself'],
    ['…with the national miss known', G.calls.brier.toFixed(3), 'expected ' + G.calls.brier_expected.toFixed(3)],
    ['80% ranges that held', pct(A.coverage['0.8']), 'with the miss known <b>' + pct(G.margins.coverage['0.8']) + '</b>'],
    ['National miss', fmtErr(nat), 'z = ' + R.decomposition.national.z.toFixed(2) + ' against its σ ' + R.decomposition.national.sigma.toFixed(2)],
  ]);
  h4(host, 'Where each count fell in its race\'s 20,000 draws');
  const two = el('div', 'after-two');
  host.append(two);
  const ymax = Math.max(d3.max(A.deciles), d3.max(G.margins.deciles));
  const a = el('div'); two.append(a);
  pitChart(a, A.deciles, ymax, 'As published');
  const b = el('div'); two.append(b);
  pitChart(b, G.margins.deciles, ymax, 'With the national miss (' + fmtErr(nat) + ') known');
  const gd = G.margins.deciles;
  const flat = d3.max(gd) <= 2 * d3.min(gd);
  note(host, 'A calibrated forecast puts the same number of counts in every tenth (the dashed line, ' + Math.round(A.n / 10) + '). As published, <b>'
    + A.deciles[9] + '</b> of ' + A.n + ' counts fell in the top tenth: bluer than 90% of their own draws. With every draw\'s '
    + 'national term set to the realized ' + fmtErr(nat) + ', the tenths hold ' + d3.min(gd) + ' to ' + d3.max(gd)
    + (flat ? ': close to flat. The structure held; the environment was wrong.' : '.'));

  h4(host, 'Did the favourites win as often as the model said?');
  const two2 = el('div', 'after-two');
  host.append(two2);
  const c = el('div'); two2.append(c);
  relChart(c, R.calls.reliability, 'As published');
  const d = el('div'); two2.append(d);
  relChart(d, G.calls.reliability, 'With the national miss known');
  note(host, 'Races binned by the forecast\'s P(D); the dot is the share Democrats actually won, its size the number of races. '
    + 'On the diagonal, a 30% chance came in 30% of the time.');

  h4(host, 'One miss or many?');
  const D = R.decomposition;
  table(host, [['Layer', 0], ['Realized', 1], ['Modelled σ', 1], ['', 0]], [
    { cells: ['National', '<b>' + fmtErr(D.national.realized) + '</b>', D.national.sigma.toFixed(2),
      'z = ' + D.national.z.toFixed(2) + '; ' + pct(D.national.share_of_draws_at_or_above, 1) + ' of draws this large'] },
    { cells: ['Regional', 'sd ' + D.regional.sd.toFixed(2), D.regional.sigma.toFixed(2),
      Object.entries(D.regional.terms).map(([k, v]) => k + ' ' + fmtErr(v.term)).join(', ')] },
    { cells: ['State', 'sd ' + D.state.sd_states_with_3plus.toFixed(2), D.state.sigma.toFixed(2),
      'largest ' + D.state.largest.slice(0, 4).map(v => v.state + ' ' + fmtErr(v.term)).join(', ')] },
    { cells: ['Race', 'sd ' + D.race.sd.toFixed(2), D.race.rms_sigma_idio.toFixed(2), D.race.z_sd.toFixed(2) + '× its own σ'] },
  ]);
  note(host, 'The residual count − forecast, split the way the simulation drew it: <code>margin = μ + national + region + state + race</code>.');

  h4(host, 'The ' + R.calls.upsets + ' upsets');
  const ups = R.races.filter(r => r.upset).sort((a, b) => Math.abs(b.p - 0.5) - Math.abs(a.p - 0.5));
  const wrap = el('div', 'rv-chips');
  for (const r of ups) {
    const b = chip(wrap, r.id + ' ' + pct(Math.max(r.p, 1 - r.p)), r.id === S.race, () => pick(r.id),
      (r.p < 0.5 ? 'Republican' : 'Democrat') + ' favoured ' + pct(Math.max(r.p, 1 - r.p), 1) + '; ' + (r.wn || r.win) + ' won');
    b.style.borderColor = r.win === 'D' ? C.dem : C.rep;
  }
  host.append(wrap);
  const ud = R.calls.upset_count_in_draws;
  const inside = ud.share_of_draws_at_or_above_actual >= 0.05;
  note(host, 'Each labelled with the chance the forecast gave the candidate who lost. ' + pct(ud.share_of_draws_at_or_above_actual)
    + ' of the model\'s own draws produced ' + ud.actual + ' or more upsets (median ' + ud.median + '), so the number was '
    + (inside ? 'inside' : 'outside') + ' its range. ' + R.calls.upsets_dem + ' went to Democrats and ' + R.calls.upsets_rep
    + ' to Republicans: the direction is the national miss.');
}

function pitChart(host, deciles, ymax, title) {
  const W = 360, H = 200, m = { t: 26, r: 10, b: 32, l: 34 };
  const n = d3.sum(deciles);
  const x = d3.scaleBand().domain(d3.range(10)).range([m.l, W - m.r]).padding(0.12);
  const y = d3.scaleLinear().domain([0, ymax]).nice().range([H - m.b, m.t]);
  const s = svg(host, W, H, title + ': counts by percentile of the forecast');
  s.append('text').attr('x', m.l).attr('y', 12).attr('fill', C.ink).attr('font-size', 12).attr('font-weight', 600).text(title);
  for (const t of y.ticks(4)) {
    s.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(t)).attr('y2', y(t)).attr('stroke', C.line);
    s.append('text').attr('x', m.l - 5).attr('y', y(t) + 3).attr('text-anchor', 'end').attr('fill', C.muted).attr('font-size', 10).text(t);
  }
  s.append('g').selectAll('rect').data(deciles).join('rect')
    .attr('x', (d, i) => x(i)).attr('width', x.bandwidth()).attr('y', d => y(d)).attr('height', d => y(0) - y(d)).attr('rx', 2)
    .attr('fill', (d, i) => (i >= 5 ? C.dem : C.rep)).attr('fill-opacity', 0.75)
    .on('pointerenter pointermove', (e, d) => {
      const i = deciles.indexOf(d);
      showTip(e, '<b>' + d + '</b> counts between the ' + (i * 10) + 'th and ' + (i * 10 + 10) + 'th percentile');
    }).on('pointerleave', hideTip);
  s.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(n / 10)).attr('y2', y(n / 10)).attr('stroke', C.ink)
    .attr('stroke-dasharray', '4 3');
  s.append('text').attr('x', m.l).attr('y', H - m.b + 14).attr('fill', C.muted).attr('font-size', 10).text('redder than forecast');
  s.append('text').attr('x', W - m.r).attr('y', H - m.b + 14).attr('text-anchor', 'end').attr('fill', C.muted).attr('font-size', 10).text('bluer than forecast');
  s.append('text').attr('x', (m.l + W - m.r) / 2).attr('y', H - 4).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 10)
    .text('percentile of the race\'s draws');
}

function relChart(host, bins, title) {
  const W = 300, H = 280, m = { t: 26, r: 12, b: 40, l: 42 };
  const x = d3.scaleLinear().domain([0, 1]).range([m.l, W - m.r]);
  const y = d3.scaleLinear().domain([0, 1]).range([H - m.b, m.t]);
  const r = d3.scaleSqrt().domain([0, d3.max(bins, b => b.n)]).range([2, 14]);
  const s = svg(host, W, H, title + ': forecast probability against how often Democrats won');
  s.append('text').attr('x', m.l).attr('y', 12).attr('fill', C.ink).attr('font-size', 12).attr('font-weight', 600).text(title);
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    s.append('line').attr('x1', x(t)).attr('x2', x(t)).attr('y1', m.t).attr('y2', H - m.b).attr('stroke', C.line);
    s.append('line').attr('y1', y(t)).attr('y2', y(t)).attr('x1', m.l).attr('x2', W - m.r).attr('stroke', C.line);
    s.append('text').attr('x', x(t)).attr('y', H - m.b + 14).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 10).text(pct(t));
    s.append('text').attr('x', m.l - 5).attr('y', y(t) + 3).attr('text-anchor', 'end').attr('fill', C.muted).attr('font-size', 10).text(pct(t));
  }
  s.append('line').attr('x1', x(0)).attr('y1', y(0)).attr('x2', x(1)).attr('y2', y(1)).attr('stroke', C.faint).attr('stroke-dasharray', '4 3');
  s.append('g').selectAll('circle').data(bins).join('circle')
    .attr('cx', b => x(b.mean_p)).attr('cy', b => y(b.observed)).attr('r', b => r(b.n))
    .attr('fill', C.ink).attr('fill-opacity', 0.75).attr('stroke', C.bg)
    .on('pointerenter pointermove', (e, b) => showTip(e, '<b>' + b.n + '</b> races forecast ' + pct(b.bin[0]) + '–' + pct(b.bin[1])
      + '<br>mean P(D) ' + pct(b.mean_p, 1) + ' · Democrats won <b>' + pct(b.observed, 1) + '</b>'))
    .on('pointerleave', hideTip);
  s.append('text').attr('x', (m.l + W - m.r) / 2).attr('y', H - 6).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 10)
    .text('forecast P(D)');
  s.append('text').attr('transform', 'translate(10,' + ((m.t + H - m.b) / 2) + ') rotate(-90)').attr('text-anchor', 'middle')
    .attr('fill', C.muted).attr('font-size', 10).text('share D won');
}

// ---- 6. other forecasters ---------------------------------------------------

export function rvOthers(host) {
  host.replaceChildren();
  const O = R.others, SC = O.scores;
  const NAME = { electindex: 'ElectIndex', ddhq: 'DDHQ / The Hill', polymarket: 'Polymarket', kalshi: 'Kalshi' };
  const rows = Object.keys(NAME).filter(k => SC[k] && SC[k].probabilities).map(k => ({ k, name: NAME[k], ...SC[k].probabilities }));
  h4(host, 'Brier score on the races both priced (lower is better)');
  const narrow = narrowOf(host);
  const W = narrow ? 360 : 720, rowH = 34, m = { t: 22, r: 16, b: 34, l: narrow ? 120 : 170 };
  const H = m.t + rows.length * rowH + m.b;
  const vals = rows.flatMap(r => [r.ours.brier, r.theirs.brier]);
  const x = d3.scaleLinear().domain([0, Math.ceil(d3.max(vals) * 100 + 1) / 100]).range([m.l, W - m.r]);
  const s = svg(host, W, H, 'Brier score, ours against each other forecaster');
  s.node().parentNode.style.maxWidth = (W + 40) + 'px';
  for (const t of x.ticks(6)) {
    s.append('line').attr('x1', x(t)).attr('x2', x(t)).attr('y1', m.t).attr('y2', H - m.b).attr('stroke', C.line);
    s.append('text').attr('x', x(t)).attr('y', H - m.b + 14).attr('text-anchor', 'middle').attr('fill', C.muted).attr('font-size', 10).text(t.toFixed(2));
  }
  rows.forEach((r, i) => {
    const cy = m.t + i * rowH + rowH / 2;
    const g = s.append('g').attr('tabindex', 0)
      .on('pointerenter pointermove', e => showTip(e, '<b>' + r.name + '</b>, ' + r.n + ' races<br>theirs <b>' + r.theirs.brier.toFixed(4)
        + '</b> · ours ' + r.ours.brier.toFixed(4) + '<br>favourites won: theirs ' + r.theirs.favourite_won + ' of ' + r.theirs.favourites
        + ', ours ' + r.ours.favourite_won + ' of ' + r.ours.favourites
        + (r.competitive ? '<br><span class="tip-dim">competitive (' + r.competitive.n + '): theirs ' + r.competitive.theirs.brier.toFixed(3)
          + ', ours ' + r.competitive.ours.brier.toFixed(3) + '</span>' : '')))
      .on('pointerleave', hideTip);
    g.append('rect').attr('x', 0).attr('y', cy - rowH / 2).attr('width', W).attr('height', rowH).attr('fill', 'transparent');
    g.append('text').attr('x', m.l - 12).attr('y', cy + 4).attr('text-anchor', 'end').attr('fill', C.dim).attr('font-size', 12)
      .text(narrow ? r.name.split(' /')[0] : r.name + '  (' + r.n + ')');
    g.append('line').attr('x1', x(r.ours.brier)).attr('x2', x(r.theirs.brier)).attr('y1', cy).attr('y2', cy).attr('stroke', C.faint).attr('stroke-width', 2);
    g.append('circle').attr('cx', x(r.ours.brier)).attr('cy', cy).attr('r', 5.5).attr('fill', C.bg).attr('stroke', C.ink).attr('stroke-width', 2);
    g.append('circle').attr('cx', x(r.theirs.brier)).attr('cy', cy).attr('r', 5.5).attr('fill', C.accent);
    if (i === 0) {
      g.append('text').attr('x', x(r.ours.brier)).attr('y', cy - 10).attr('text-anchor', 'middle').attr('fill', C.ink).attr('font-size', 10).text('ours');
      g.append('text').attr('x', x(r.theirs.brier)).attr('y', cy - 10).attr('text-anchor', 'middle').attr('fill', C.accent).attr('font-size', 10).text('theirs');
    }
  });
  const OM = R.ladder.others_margins || {};
  const better = rows.filter(r => r.theirs.brier < r.ours.brier).map(r => r.name);
  note(host, (better.length === rows.length ? 'All ' + rows.length + ' scored better than ours. '
      : better.length ? better.join(', ') + ' scored better than ours. ' : 'None scored better than ours. ')
    + 'The race errors share one national draw, so whoever leaned further toward the Democrats scored better'
    + (OM.electindex ? ': ElectIndex\'s margins were ' + f1(OM.electindex.theirs.mean_error) + ' points too Republican on average, ours '
      + f1(OM.electindex.ours.mean_error) : '') + '. Other forecasters are compared, never fitted to.');

  h4(host, 'Chance of Democratic control, election morning');
  const ch = O.chambers;
  const srcs = ['ours', 'electindex', 'ddhq', 'polymarket', 'kalshi'].filter(k => ch.house && ch.house[k] != null);
  table(host, [['', 0], ...srcs.map(k => [k === 'ours' ? 'Ours' : NAME[k], 1])],
    ['house', 'senate'].filter(c => ch[c]).map(c => ({ cells: [chamberName(c), ...srcs.map(k => (k === 'ours' ? '<b>' : '') + pct(ch[c][k]) + (k === 'ours' ? '</b>' : ''))] })));
  const won = ['house', 'senate'].filter(c => ch[c] && ch[c].outcome_d_controls === 1).map(chamberName);
  note(host, (won.length ? 'Democrats won ' + won.join(' and ') + '. ' : '') + 'As of ' + esc(String(O.target).replace('T', ' ').replace(':00Z', ' UTC')) + '.');
}
