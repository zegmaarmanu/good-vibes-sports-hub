// Health analysis from fixed rules (2027-01-02): the last 30 days against the 30 before and the
// year, and against a few well-known references for the person's age, sex, height and weight.
// Pure functions: the numbers come from health.js (one row per day) and the activities table.
// An overview of the figures, not medical advice; the page says so.

const nf0 = new Intl.NumberFormat('nl-BE');
const nf1 = new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const hm = (s) => { s = Math.round(s || 0); return `${Math.floor(s / 3600)}u${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`; };
const MIN_DAYS = 5;   // fewer measured days in a window: say nothing about it

/** The values of `key` above zero, with their average. */
function mean(rows, key) {
  const v = rows.map((r) => Number(r[key])).filter((x) => x > 0);
  return { n: v.length, avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null };
}

/** What a form sent, cleaned: { birthYear, sex: 'm' | 'v' | '', heightCm, weightKg }; odd values are dropped. */
export function cleanProfile(b, year = new Date().getFullYear()) {
  const num = (v, lo, hi, dec = 0) => {
    const n = Number(String(v ?? '').replace(',', '.'));
    if (!Number.isFinite(n) || n < lo || n > hi) return null;
    return dec ? Math.round(n * 10) / 10 : Math.round(n);
  };
  return {
    birthYear: num(b?.birthYear, year - 110, year - 5),
    sex: ['m', 'v'].includes(b?.sex) ? b.sex : '',
    heightCm: num(b?.heightCm, 100, 230),
    weightKg: num(b?.weightKg, 25, 300, 1),
  };
}

/** Age in years from the year of birth (the birthday itself is not known: at most one year off). */
export const ageOf = (profile, today) => (profile?.birthYear ? Number(today.slice(0, 4)) - profile.birthYear : null);
export const bmiOf = (p) => (p?.heightCm && p?.weightKg ? p.weightKg / (p.heightCm / 100) ** 2 : null);
/** Resting energy use per day in kcal (Mifflin-St Jeor); needs the whole profile. */
export function bmrOf(p, today) {
  const age = ageOf(p, today);
  if (!p?.heightCm || !p?.weightKg || age == null || !p.sex) return null;
  return Math.round(10 * p.weightKg + 6.25 * p.heightCm - 5 * age + (p.sex === 'm' ? 5 : -161));
}

/**
 * The findings for the 30 days up to `today`. rows: one per day, oldest first, at least 60 for
 * the comparison with the 30 days before ({ day, steps, sleep, rest_hr, kcal, active_s, spo2 }).
 * sport: { now, before } with { n, seconds, km } of recorded activities in both windows.
 * maxHr: the maximum the heart rate zones use; peakHr: the heart rate reached on at least three
 * days of sport in the last two years (one odd peak of a wrist sensor does not count).
 * Each finding: { key, title, value, text, tone } with tone 'good' | 'note' | ''.
 */
export function analyse({ rows, profile = {}, today, sport = null, maxHr = null, peakHr = null }) {
  const now = rows.slice(-30), before = rows.slice(-60, -30), year = rows;
  const age = ageOf(profile, today);
  const out = [];
  const add = (key, title, value, parts, tone = '') => out.push({ key, title, value, text: parts.filter(Boolean).join(' '), tone });

  // How much of the 30 days has anything at all.
  const measured = now.filter((r) => r.steps > 0 || r.sleep > 0 || r.rest_hr != null).length;
  if (measured < 20) {
    add('dekking', 'Gemeten dagen', `${measured} van de ${now.length}`,
      [measured ? 'Met zo weinig dagen zeggen de gemiddelden hieronder minder. Draag de watch elke dag en nacht voor een betrouwbaarder beeld.'
        : 'Er zijn geen gegevens in deze 30 dagen. Open de Sports HUB-app op je watch zodat de telefoon ze ophaalt.'], 'note');
  }

  // Sleep: 7 to 9 hours for adults, 7 to 8 from 65.
  const sl = mean(now, 'sleep'), slB = mean(before, 'sleep');
  if (sl.n >= MIN_DAYS) {
    const hi = age != null && age >= 65 ? 8 : 9, h = sl.avg / 3600;
    const short = now.filter((r) => r.sleep > 0 && r.sleep < 6 * 3600).length;
    const d = slB.n >= MIN_DAYS ? (sl.avg - slB.avg) / 60 : 0;
    add('slaap', 'Slaap', `${hm(sl.avg)} per nacht`, [
      h < 7 ? `Dat is minder dan de 7 tot ${hi} uur die voor ${age != null && age >= 65 ? 'jouw leeftijd' : 'volwassenen'} wordt aangeraden.`
        : h > hi ? `Dat is meer dan de aangeraden 7 tot ${hi} uur.` : `Dat zit binnen de aangeraden 7 tot ${hi} uur.`,
      short ? `${short} van de ${sl.n} gemeten nachten ${short === 1 ? 'was' : 'waren'} korter dan 6 uur.` : '',
      Math.abs(d) >= 15 ? `Je slaapt gemiddeld ${Math.abs(d) >= 60 ? hm(Math.abs(d) * 60) : `${Math.round(Math.abs(d))} minuten`} ${d > 0 ? 'meer' : 'minder'} dan in de 30 dagen ervoor.` : '',
    ], h < 7 ? 'note' : h <= hi ? 'good' : '');
  }

  // Steps: studies see most of the gain up to about 8,000-10,000 a day under 60, 6,000-8,000 from 60.
  const st = mean(now, 'steps'), stB = mean(before, 'steps'), stY = mean(year, 'steps');
  if (st.n >= MIN_DAYS) {
    const lo = age != null && age >= 60 ? 6000 : 8000, hi = lo + 2000;
    const pct = stB.n >= MIN_DAYS ? (st.avg - stB.avg) / stB.avg * 100 : 0;
    add('stappen', 'Stappen', `${nf0.format(Math.round(st.avg))} per dag`, [
      st.avg >= lo ? `Dat haalt de ${nf0.format(lo)} tot ${nf0.format(hi)} stappen waar onderzoek de meeste gezondheidswinst ziet${age != null ? ' voor jouw leeftijd' : ''}.`
        : `Onderzoek ziet de meeste gezondheidswinst tot ongeveer ${nf0.format(lo)} à ${nf0.format(hi)} stappen per dag${age != null ? ' voor jouw leeftijd' : ''}; je zit daar ${nf0.format(Math.round(lo - st.avg))} onder.`,
      Math.abs(pct) >= 10 ? `Dat is ${Math.abs(Math.round(pct))} % ${pct > 0 ? 'meer' : 'minder'} dan de 30 dagen ervoor.` : '',
      stY.n >= 60 ? `Over het hele jaar was het ${nf0.format(Math.round(stY.avg))} per dag.` : '',
    ], st.avg >= lo ? 'good' : 'note');
  }

  // Resting heart rate: 60-100 is usual for adults, lower for trained people; a rise is the signal.
  const hr = mean(now, 'rest_hr'), hrB = mean(before, 'rest_hr'), hrY = mean(year, 'rest_hr');
  if (hr.n >= MIN_DAYS) {
    const dB = hrB.n >= MIN_DAYS ? hr.avg - hrB.avg : 0, dY = hrY.n >= 60 ? hr.avg - hrY.avg : 0;
    const up = dB >= 3 || dY >= 3;
    add('rusthartslag', 'Rusthartslag', `${Math.round(hr.avg)} slagen per minuut`, [
      hr.avg < 60 ? 'Onder de 60 is gewoon bij mensen die veel bewegen.' : hr.avg <= 80 ? 'Dat is een gewone waarde voor een volwassene (60 tot 100).' : 'Dat ligt aan de hoge kant van wat gewoon is (60 tot 100).',
      Math.abs(dB) >= 2 ? `${Math.abs(Math.round(dB))} ${dB > 0 ? 'hoger' : 'lager'} dan de 30 dagen ervoor.` : '',
      Math.abs(dY) >= 2 ? `${Math.abs(Math.round(dY))} ${dY > 0 ? 'hoger' : 'lager'} dan je gemiddelde over het jaar (${Math.round(hrY.avg)}).` : '',
      up ? 'Een stijging kan komen door vermoeidheid, stress, ziekte, alcohol of te weinig slaap.' : '',
    ], up || hr.avg > 80 ? 'note' : dB <= -2 || dY <= -2 || hr.avg < 60 ? 'good' : '');
  }

  // Movement: the WHO asks for at least 150 minutes of moderate activity a week.
  const ac = mean(now, 'active_s');
  if (ac.n >= MIN_DAYS) {
    const week = ac.avg * 7 / 60;
    add('actief', 'Actieve tijd', `${hm(ac.avg * 7)} per week`, [
      week >= 150 ? 'Dat is meer dan de 150 minuten per week die de Wereldgezondheidsorganisatie als minimum geeft.'
        : `De Wereldgezondheidsorganisatie geeft 150 minuten per week als minimum; je zit daar ${Math.round(150 - week)} minuten onder.`,
      'De watch telt alle beweging mee, ook rustig wandelen.',
    ], week >= 150 ? 'good' : 'note');
  }

  // Recorded activities (rides, runs, walks).
  if (sport && (sport.now.n || sport.before.n)) {
    const d = sport.now.seconds - sport.before.seconds;
    add('sport', 'Opgenomen activiteiten', `${sport.now.n} in 30 dagen`, [
      sport.now.n ? `Samen ${hm(sport.now.seconds)} en ${nf0.format(Math.round(sport.now.km))} km.` : 'Geen opgenomen rit, loop of wandeling in deze 30 dagen.',
      sport.before.n ? `In de 30 dagen ervoor: ${sport.before.n} activiteiten, ${hm(sport.before.seconds)}${Math.abs(d) >= 1800 ? ` (${hm(Math.abs(d))} ${d > 0 ? 'minder' : 'meer'} dan nu)` : ''}.` : '',
    ], sport.now.n >= 8 ? 'good' : sport.now.n ? '' : 'note');
  }

  // Energy: what the watch estimates against the resting use from the formula.
  const kc = mean(now, 'kcal'), bmr = bmrOf(profile, today);
  if (kc.n >= MIN_DAYS) {
    const pal = bmr ? Math.round(kc.avg / bmr * 10) / 10 : null;   // rounded first, so the word fits the number shown
    add('calorieen', 'Verbruik', `${nf0.format(Math.round(kc.avg))} kcal per dag`, [
      bmr ? `Je rustverbruik is volgens de formule van Mifflin-St Jeor ongeveer ${nf0.format(bmr)} kcal.` : 'Vul je profiel in bij Instellingen om dit met je rustverbruik te vergelijken.',
      pal ? `Je verbruikt dus ${nf1.format(pal)} keer je rustverbruik: ${pal < 1.4 ? 'weinig beweging' : pal < 1.7 ? 'licht actief' : pal < 2 ? 'actief' : 'zeer actief'}.` : '',
      'Een watch schat verbruik; reken op een marge van 10 tot 20 %.',
    ]);
  }

  const bmi = bmiOf(profile);
  if (bmi) {
    const cat = bmi < 18.5 ? 'ondergewicht' : bmi < 25 ? 'gezond gewicht' : bmi < 30 ? 'overgewicht' : 'obesitas';
    add('bmi', 'BMI', nf1.format(bmi), [
      `Dat valt in de groep ${cat} (gezond: 18,5 tot 25).`,
      bmi >= 25 ? 'Bij gespierde mensen overschat de BMI het vetgehalte; je buikomtrek zegt dan meer.' : '',
    ], bmi >= 18.5 && bmi < 25 ? 'good' : 'note');
  }

  const ox = mean(now, 'spo2');
  if (ox.n >= 3) {
    add('zuurstof', 'Zuurstof in het bloed', `${Math.round(ox.avg)} %`,
      [ox.avg >= 95 ? 'Vanaf 95 % is gewoon.' : 'Onder 95 % is lager dan gewoon. Een polsmeting is onnauwkeurig; blijft het laag, bespreek het met je arts.'], ox.avg >= 95 ? 'good' : 'note');
  }

  // The maximum heart rate the zones use. What was measured goes before the estimate for the age
  // (Tanaka), which can be 10 to 20 beats off for one person. A measured value is a lower limit:
  // the real maximum is at least that, so the estimate still counts when it is higher.
  if (maxHr && (age != null || peakHr)) {
    const est = age != null ? Math.round(208 - 0.7 * age) : null;
    const best = Math.max(est ?? 0, peakHr ?? 0);
    const reached = `Je hartslag haalde in de laatste twee jaar op minstens drie dagen ${peakHr} of meer tijdens het sporten.`;
    const formula = `Voor ${age} jaar geeft de formule van Tanaka ongeveer ${est}`;
    const set = `${maxHr} ingesteld`;
    if (peakHr && peakHr - maxHr >= 5) {
      add('maxhartslag', 'Maximale hartslag', set, [reached,
        `Je hartslagzones gebruiken ${maxHr}, dus die staan waarschijnlijk te laag. Zet je maximum bij Instellingen › Profiel op ongeveer ${peakHr}, tenzij je weet dat de meting aan je pols er tijdens het sporten naast zat.`], 'note');
    } else if (est != null && Math.abs(best - maxHr) >= 8) {
      add('maxhartslag', 'Maximale hartslag', set, [
        peakHr && peakHr < maxHr ? `Je hartslag kwam in de laatste twee jaar op hoogstens twee dagen boven ${peakHr} tijdens het sporten.` : '', `${formula}.`,
        `Je hartslagzones gebruiken ${maxHr}; heb je nooit een maximaaltest gedaan, dan ligt ${best} dichter bij wat te verwachten is.`]);
    } else if (peakHr && est != null && Math.abs(est - maxHr) >= 8) {
      add('maxhartslag', 'Maximale hartslag', set, [reached, `${maxHr} past daarbij.`,
        `${formula}, maar je eigen metingen zeggen meer dan een formule.`], 'good');
    }
  }

  if (age == null || !profile.sex || !profile.heightCm || !profile.weightKg) {
    add('profiel', 'Profiel', 'niet volledig',
      ['Vul geboortejaar, geslacht, lengte en gewicht in bij Instellingen › Profiel: dan vergelijkt de analyse je cijfers met wat bij jou past.'], 'note');
  }
  return out;
}

/**
 * The figures a language model gets for the written analysis: no name, no dates of birth, no
 * places. The profile, the findings above, the last 30 days per day and every month on record.
 */
export function modelInput({ rows, profile = {}, today, findings, months = [], sportMonths = [], maxHr = null, peakHr = null }) {
  const bmi = bmiOf(profile);
  const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
  return {
    vandaag: today,
    profiel: {
      leeftijd: ageOf(profile, today), geslacht: profile.sex === 'm' ? 'man' : profile.sex === 'v' ? 'vrouw' : null,
      lengte_cm: profile.heightCm ?? null, gewicht_kg: profile.weightKg ?? null, bmi: bmi ? r1(bmi) : null,
      rustverbruik_kcal: bmrOf(profile, today), ingestelde_max_hartslag: maxHr,
      hartslag_gehaald_op_minstens_3_sportdagen_in_2_jaar: peakHr,
    },
    berekende_bevindingen: findings.map((f) => ({ onderwerp: f.title, waarde: f.value, uitleg: f.text })),
    laatste_30_dagen: rows.slice(-30).map((r) => ({
      dag: r.day, stappen: r.steps || null, slaap_uur: r.sleep ? r1(r.sleep / 3600) : null, rusthartslag: r.rest_hr ?? null,
      kcal: r.kcal ?? null, actief_min: r.active_s ? Math.round(r.active_s / 60) : null, spo2: r.spo2 ?? null,
    })),
    per_maand: months,
    activiteiten_per_maand: sportMonths,
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** The model's text as safe HTML: "## " headings, "- " lists, **bold**, the rest paragraphs. */
export function proseHtml(text) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  const out = [];
  let list = false;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    const item = /^[-*•]\s+(.*)$/.exec(line);
    if (list && !item) { out.push('</ul>'); list = false; }
    if (!line) continue;
    const head = /^#{1,4}\s+(.*)$/.exec(line);
    if (head) out.push(`<h3>${inline(head[1])}</h3>`);
    else if (item) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(item[1])}</li>`); }
    else out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push('</ul>');
  return out.join('');
}
