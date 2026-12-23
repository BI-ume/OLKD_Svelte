/* OLKD Admin – building blocks shared by accounts.js and protection.js.
 * Both render into #accounts-view; API calls go through apiFetch() from
 * admin.js (session + CSRF token). */
var AdminUI = (function() {
  var view = document.getElementById('accounts-view');

  // A dual list shows at most this many entries per column; more need the filter.
  // Production has ~1100 users.
  var MAX_LIST_ITEMS = 100;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function icon(name) {
    return '<svg class="icon"><use href="#i-' + name + '"/></svg>';
  }

  async function api(method, url, body) {
    var opts = { method: method, headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    var res = await apiFetch(url, opts);
    if (!res) return null;
    var data = await res.json().catch(function() { return {}; });
    return { ok: res.ok, data: data };
  }

  function flash(message, kind) {
    var box = view.querySelector('.accounts-flash');
    if (!box) return;
    box.className = 'accounts-flash alert ' + (kind === 'error' ? 'alert-warning' : 'alert-success');
    box.textContent = message;
    if (kind !== 'error') {
      setTimeout(function() { box.classList.add('hidden'); }, 4000);
    }
  }

  function matches(query, values) {
    if (!query) return true;
    return values.some(function(v) { return String(v || '').toLowerCase().indexOf(query) > -1; });
  }

  // The entry behind a URL cannot be opened (deleted, outdated bookmark):
  // show the section's list with the reason. r: failed api() result, or null
  // if the page is about to reload anyway.
  async function openFailed(section, r) {
    if (!r) return;
    await Router.go(Router.path(section), true);
    flash(r.data.error || 'Fehler beim Laden', 'error');
  }

  function hideSearch(hidden) {
    document.getElementById('search-form').classList.toggle('hidden', hidden);
  }

  // ── Dual list: „Zugewiesen" / „Verfügbar" ────────────────────────────────
  // items: [{key, label, sub}], assigned: array of keys.
  // onAdd/onRemove(key) return a promise of {ok, message}; the message shows
  // right below the lists, where the click happened (the page flash may be
  // scrolled out of view above a long form). onChange() runs after a
  // successful change.
  function dualList(container, opts) {
    var assigned = new Set(opts.assigned);
    var filters = { assigned: '', available: '' };
    var note = { text: '', ok: true };

    function column(which, title, keys, arrow) {
      var items = opts.items.filter(function(it) {
        return keys.has(it.key) && matches(filters[which], [it.label, it.sub]);
      });
      var shown = items.slice(0, MAX_LIST_ITEMS);
      var rows = shown.map(function(it) {
        return '<li><span class="dual-label">' + esc(it.label) +
          (it.sub ? ' <span class="text-muted">' + esc(it.sub) + '</span>' : '') + '</span>' +
          '<button type="button" class="btn btn-default btn-xs" data-key="' + esc(it.key) + '" title="' +
          (which === 'assigned' ? 'Zuweisung aufheben' : 'Zuweisen') + '">' + icon(arrow) + '</button></li>';
      }).join('');
      if (items.length > shown.length) {
        rows += '<li class="text-muted dual-more">… weitere ' + (items.length - shown.length) +
          ' – bitte Filter verwenden</li>';
      }
      return '<div class="dual-column" data-which="' + which + '">' +
        '<h4>' + esc(title) + ' <span class="text-muted">(' + keys.size + ')</span></h4>' +
        '<input class="form-control input-sm" placeholder="Filtern" value="' + esc(filters[which]) + '">' +
        '<ul>' + (rows || '<li class="text-muted dual-empty">–</li>') + '</ul></div>';
    }

    function render() {
      var available = new Set(opts.items.map(function(it) { return it.key; })
        .filter(function(k) { return !assigned.has(k); }));
      container.innerHTML = '<div class="dual-list">' +
        column('assigned', opts.assignedTitle || 'Zugewiesen', assigned, 'chevron-right') +
        column('available', opts.availableTitle || 'Verfügbar', available, 'chevron-left') +
        '</div>' +
        (note.text ? '<div class="dual-message alert ' + (note.ok ? 'alert-success' : 'alert-warning') + '">' +
          esc(note.text) + '</div>' : '');

      container.querySelectorAll('.dual-column').forEach(function(col) {
        var which = col.dataset.which;
        var input = col.querySelector('input');
        input.addEventListener('input', function() {
          filters[which] = input.value.toLowerCase();
          render();
          var again = container.querySelector('.dual-column[data-which="' + which + '"] input');
          again.focus();
          again.setSelectionRange(again.value.length, again.value.length);
        });
        col.querySelectorAll('button[data-key]').forEach(function(btn) {
          btn.addEventListener('click', async function() {
            var raw = btn.dataset.key;
            var key = opts.numericKeys ? Number(raw) : raw;
            btn.disabled = true;
            var result = which === 'assigned' ? await opts.onRemove(key) : await opts.onAdd(key);
            if (!result) return;
            if (result.ok) {
              if (which === 'assigned') assigned.delete(key); else assigned.add(key);
              if (opts.onChange) opts.onChange();
            }
            note = { text: result.message, ok: result.ok };
            render();
          });
        });
      });
    }

    render();
  }

  // ── Modal dialog ──────────────────────────────────────────────────────────
  function dialog(title, bodyHtml) {
    var el = document.createElement('dialog');
    el.className = 'admin-dialog';
    el.innerHTML =
      '<div class="dialog-header"><h3>' + esc(title) + '</h3>' +
        '<button type="button" class="btn btn-default btn-xs" data-close>Schließen</button></div>' +
      '<div class="dialog-body">' + bodyHtml + '</div>';
    document.body.appendChild(el);
    el.querySelector('[data-close]').addEventListener('click', function() { el.close(); });
    el.addEventListener('click', function(e) { if (e.target === el) el.close(); });
    el.addEventListener('close', function() { el.remove(); });
    el.showModal();
    return el;
  }

  return {
    view: view,
    esc: esc,
    icon: icon,
    api: api,
    flash: flash,
    matches: matches,
    setTitle: setTitle,
    openFailed: openFailed,
    hideSearch: hideSearch,
    dualList: dualList,
    dialog: dialog
  };
})();
