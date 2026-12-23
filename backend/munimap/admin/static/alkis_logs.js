/* OLKD Admin – ALKIS search log (munimap/admin/alkis_logs.py).
 *
 * Section 'alkis-logs' in #accounts-view: filter, page through, download as
 * CSV. Read only — the log is legally required, entries cannot be deleted.
 */
var AlkisLogs = (function() {
  var U = AdminUI;

  var TYPE_LABELS = {
    flurstuecksnachweis: 'Flurstücksnachweis',
    eigentuemerInfo: 'Flurstücksnachweis mit Eigentümern',
    eigentuemerSuche: 'Eigentümersuche'
  };

  // Kept while the admin page is open, so switching sections keeps the filter
  var filter = { from: '', to: '', user: '', type: '', q: '' };
  var page = 1;
  var requestTypes = [];

  function query(extra) {
    var params = new URLSearchParams();
    Object.keys(filter).forEach(function(k) { if (filter[k]) params.set(k, filter[k]); });
    Object.keys(extra || {}).forEach(function(k) { params.set(k, extra[k]); });
    return params.toString();
  }

  function typeLabel(type) {
    return TYPE_LABELS[type] || type || '';
  }

  function formatDate(iso) {
    // 2026-12-11T09:26:52 → 11.12.2026 09:26:52 (as stored, no time zone conversion)
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2}:\d{2})/.exec(iso || '');
    return m ? m[3] + '.' + m[2] + '.' + m[1] + ' ' + m[4] : U.esc(iso);
  }

  function resultHtml(result) {
    if (!result.length) return '<span class="text-muted">–</span>';
    if (result.length === 1) return U.esc(result[0]);
    var shown = result.slice(0, 50).join('\n') + (result.length > 50 ? '\n…' : '');
    return '<span title="' + U.esc(shown) + '">' + result.length + ' Flurstücke</span>';
  }

  function legitimationHtml(e) {
    var parts = [];
    if (e.firma) parts.push(U.esc(e.firma));
    if (e.sachbearbeiter) parts.push(U.esc(e.sachbearbeiter));
    if (e.aktenzeichen) parts.push('Az. ' + U.esc(e.aktenzeichen));
    var out = parts.join(' · ');
    if (e.art_interesse) out += (out ? '<br>' : '') + '<span class="text-muted">' + U.esc(e.art_interesse) + '</span>';
    return out || '<span class="text-muted">–</span>';
  }

  function filterFormHtml() {
    var types = requestTypes.slice();
    if (filter.type && types.indexOf(filter.type) < 0) types.push(filter.type);
    var options = '<option value="">alle</option>' + types.map(function(t) {
      return '<option value="' + U.esc(t) + '"' + (t === filter.type ? ' selected' : '') + '>' +
        U.esc(typeLabel(t)) + '</option>';
    }).join('');
    return '<form class="log-filter">' +
      '<label>Von<input type="date" class="form-control" name="from" value="' + U.esc(filter.from) + '"></label>' +
      '<label>Bis<input type="date" class="form-control" name="to" value="' + U.esc(filter.to) + '"></label>' +
      '<label>Benutzer<input class="form-control" name="user" value="' + U.esc(filter.user) + '"></label>' +
      '<label>Abfrage<select class="form-control" name="type">' + options + '</select></label>' +
      '<label>Suche<input class="form-control" name="q" value="' + U.esc(filter.q) + '" ' +
        'title="Suchbegriff, Flurstück, Firma, Sachbearbeiter oder Aktenzeichen"></label>' +
      '<button type="submit" class="btn btn-default btn-sm">' + U.icon('search') + ' Filtern</button>' +
      '<button type="button" class="btn btn-default btn-sm" data-action="reset">Zurücksetzen</button>' +
      '<a class="btn btn-success btn-sm" data-action="csv" href="/admin/api/alkis-logs.csv?' + query() + '">' +
        U.icon('save') + ' CSV herunterladen</a>' +
      '</form>';
  }

  function render(data) {
    var pages = Math.max(Math.ceil(data.total / data.pageSize), 1);
    var rows = data.entries.map(function(e) {
      return '<tr>' +
        '<td class="nowrap">' + formatDate(e.datum) + '</td>' +
        '<td>' + U.esc(e.username) + '</td>' +
        '<td>' + U.esc(typeLabel(e.requesttype)) + '</td>' +
        '<td>' + U.esc(e.search) + '</td>' +
        '<td class="nowrap">' + resultHtml(e.result) + '</td>' +
        '<td>' + legitimationHtml(e) + '</td>' +
        '</tr>';
    }).join('');

    U.view.innerHTML =
      '<div class="accounts-flash hidden"></div>' +
      '<p class="text-muted">Protokoll der Flurstücksnachweise und Eigentümersuchen, aus dieser ' +
        'Anwendung und aus QGIS. Gesetzlich vorgeschrieben – Einträge können nicht gelöscht werden.</p>' +
      filterFormHtml() +
      '<table class="table log-table"><thead><tr>' +
        '<th>Zeitpunkt</th><th>Benutzer</th><th>Abfrage</th><th>Suchbegriff</th><th>Ergebnis</th>' +
        '<th>Berechtigtes Interesse</th>' +
      '</tr></thead><tbody>' +
      (rows || '<tr><td colspan="6" class="text-muted">Keine Einträge gefunden.</td></tr>') +
      '</tbody></table>' +
      '<div class="log-pager">' +
        '<button class="btn btn-default btn-xs" data-page="' + (data.page - 1) + '"' +
          (data.page <= 1 ? ' disabled' : '') + '>' + U.icon('chevron-left') + ' Neuere</button>' +
        '<span>Seite ' + data.page + ' von ' + pages + ' · ' + data.total + ' Einträge</span>' +
        '<button class="btn btn-default btn-xs" data-page="' + (data.page + 1) + '"' +
          (data.page >= pages ? ' disabled' : '') + '>Ältere ' + U.icon('chevron-right') + '</button>' +
      '</div>';

    var form = U.view.querySelector('.log-filter');
    form.addEventListener('submit', function(e) {
      e.preventDefault();
      Object.keys(filter).forEach(function(k) { filter[k] = form.elements[k].value.trim(); });
      load(1);
    });
    form.querySelector('[data-action="reset"]').addEventListener('click', function() {
      Object.keys(filter).forEach(function(k) { filter[k] = ''; });
      load(1);
    });
    // The download uses the filter as last applied, not unsubmitted edits
    form.querySelector('[data-action="csv"]').addEventListener('click', function(e) {
      var edited = Object.keys(filter).some(function(k) { return form.elements[k].value.trim() !== filter[k]; });
      if (edited && !confirm('Der Filter wurde geändert, aber noch nicht angewendet. ' +
                             'Trotzdem mit dem bisherigen Filter herunterladen?')) {
        e.preventDefault();
      }
    });
    U.view.querySelectorAll('.log-pager [data-page]').forEach(function(b) {
      b.addEventListener('click', function() { load(Number(b.dataset.page)); });
    });
  }

  async function load(newPage) {
    var outdated = Router.guard();
    var r = await U.api('GET', '/admin/api/alkis-logs?' + query({ page: newPage }));
    if (!r || outdated()) return;
    if (!r.ok) {
      render({ entries: [], total: 0, page: 1, pageSize: 1 });
      U.flash(r.data.error || 'Das Protokoll konnte nicht geladen werden.', 'error');
      return;
    }
    page = r.data.page;
    requestTypes = r.data.requestTypes;
    render(r.data);
  }

  async function open() {
    U.setTitle('ALKIS-Protokoll');
    U.hideSearch(true);
    U.view.innerHTML = '<p class="text-muted">Wird geladen …</p>';
    await load(page);
  }

  return {
    sections: ['alkis-logs'],
    open: open,
    search: function() {},
    isDirty: function() { return false; },
    discard: function() {}
  };
})();
