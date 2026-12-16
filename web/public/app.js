// Confirmation before destructive forms (inline handlers are blocked by the CSP).
document.addEventListener('submit', function (e) {
  var msg = e.target.getAttribute('data-confirm');
  if (msg && !window.confirm(msg)) e.preventDefault();
});

// Rides and routes lists: "Selecteren" switches check boxes on; the bar merges (rides) or
// deletes the chosen ones. data-one / data-many: "rit"/"ritten" or "route"/"routes".
(function () {
  var form = document.querySelector('form.rideselect');
  if (!form) return;
  var one = form.dataset.one || 'rit', many = form.dataset.many || 'ritten';
  var start = document.getElementById('selstart'), bar = document.getElementById('selbar');
  var count = document.getElementById('selcount'), merge = document.getElementById('selmerge'), del = document.getElementById('seldelete');
  function boxes() { return Array.prototype.slice.call(form.querySelectorAll('input[name=ids]')); }
  function chosen() { return boxes().filter(function (b) { return b.checked; }).length; }
  function update() {
    var n = chosen();
    count.textContent = n === 0 ? 'Niets gekozen' : n === 1 ? '1 ' + one + ' gekozen' : n + ' ' + many + ' gekozen';
    if (merge) merge.disabled = n < 2;
    del.disabled = n < 1;
    del.textContent = n > 1 ? n + ' verwijderen' : 'Verwijderen';
  }
  function setMode(on) {
    form.classList.toggle('selecting', on);
    bar.hidden = !on;
    start.setAttribute('aria-pressed', on ? 'true' : 'false');
    start.textContent = on ? 'Stoppen met selecteren' : 'Selecteren';
    if (!on) boxes().forEach(function (b) { b.checked = false; });
    update();
  }
  start.addEventListener('click', function () { setMode(!form.classList.contains('selecting')); });
  document.getElementById('seldone').addEventListener('click', function () { setMode(false); });
  form.addEventListener('change', update);
  // While selecting, tapping a ride chooses it instead of opening it.
  form.addEventListener('click', function (e) {
    if (!form.classList.contains('selecting')) return;
    var a = e.target.closest('ul.list a');
    if (!a) return;
    e.preventDefault();
    var box = a.parentNode.querySelector('input[name=ids]');
    box.checked = !box.checked;
    update();
  });
  form.addEventListener('submit', function (e) {
    var n = chosen(), what = e.submitter && e.submitter.value;
    if (what === 'delete' && !window.confirm(n === 1 ? 'Deze ' + one + ' definitief verwijderen?' : 'Deze ' + n + ' ' + many + ' definitief verwijderen?')) e.preventDefault();
    if (what === 'merge' && !window.confirm(n + ' ritten samenvoegen tot één nieuwe rit? De losse ritten blijven staan.')) e.preventDefault();
  });
})();

// Forms that save themselves: the title (on Enter or when leaving the field) and the sport menu.
document.querySelectorAll('form[data-autosave]').forEach(function (f) {
  f.querySelectorAll('input[name=name]').forEach(function (inp) {
    var was = inp.value;
    inp.addEventListener('keydown', function (e) { if (e.key === 'Escape') { inp.value = was; inp.blur(); } });
    inp.addEventListener('change', function () {
      inp.value = inp.value.trim();
      if (!inp.value) { inp.value = was; return; }
      if (inp.value !== was) f.requestSubmit();
    });
  });
  f.querySelectorAll('select').forEach(function (s) { s.addEventListener('change', function () { f.requestSubmit(); }); });
});

// Tabs (views.js panes()): one panel at a time, so a page fits on one screen. Remembers the
// last tab per kind for this visit; a link to #something inside a panel opens that panel.
document.querySelectorAll('[data-panes]').forEach(function (box) {
  var name = box.getAttribute('data-panes');
  var tabs = Array.prototype.slice.call(box.querySelectorAll('.panetabs [role=tab]'));
  function show(tab, focus) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    });
    if (focus) tab.focus();
    try { sessionStorage.setItem('pane:' + name, tab.id); } catch (e) { /* private mode */ }
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { show(t); });
    t.addEventListener('keydown', function (e) {
      var to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
      if (to === null) return;
      e.preventDefault();
      show(tabs[(to + tabs.length) % tabs.length], true);
    });
  });
  var target = location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  var pane = target && target.closest('.pane');
  var want = null;
  if (pane && box.contains(pane)) want = document.getElementById(pane.getAttribute('aria-labelledby'));
  else { try { want = document.getElementById(sessionStorage.getItem('pane:' + name)); } catch (e) { /* private mode */ } }
  if (want && tabs.indexOf(want) >= 0) show(want);
});
