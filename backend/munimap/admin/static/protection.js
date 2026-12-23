/* OLKD Admin – protected layers and projects (munimap/admin/protection.py).
 *
 * Sections 'protected-layers' and 'protected-projects' in #accounts-view
 * ('layers' alone is the YAML editor's section), the Layer/Projekte tabs
 * of the group form (groupResources) and the access overview of a user
 * (showAccess). Members of the admin group see everything; the views say so.
 */
var Protection = (function() {
  var U = AdminUI;

  var KINDS = {
    layers: { section: 'protected-layers', title: 'Layer', one: 'Layer', none: 'Keine Layer gefunden.' },
    projects: { section: 'protected-projects', title: 'Projekte', one: 'Projekt', none: 'Keine Projekte gefunden.' }
  };

  // admin.js section name → kind key (API path segment)
  var SECTIONS = { 'protected-layers': 'layers', 'protected-projects': 'projects' };

  // state.section holds the kind key while a list is shown
  var state = { section: null, items: [], query: '' };

  async function fetchItems(kindKey) {
    var r = await U.api('GET', '/admin/api/' + kindKey);
    return r && r.ok ? r.data[kindKey] : [];
  }

  function statusBadges(item) {
    var out = [];
    if (item.protected) out.push('<span class="badge badge-protected">geschützt</span>');
    if (item.protected && item.directAccess) {
      out.push('<span class="badge badge-warning" title="Der Browser lädt diesen Layer direkt vom ' +
        'Kartendienst, nicht über unseren Server. Er wird Unberechtigten nicht angezeigt, die ' +
        'Daten bleiben unter der Adresse des Dienstes aber erreichbar.">Direktzugriff – nur ' +
        'ausgeblendet, nicht gesichert</span>');
    }
    if (item.missingConfig) {
      out.push('<span class="badge badge-warning" title="In der Datenbank geschützt, aber in keiner ' +
        'Konfiguration vorhanden">Konfiguration fehlt</span>');
    }
    return out.join(' ');
  }

  // ── List ──────────────────────────────────────────────────────────────────
  function renderList() {
    var kindKey = state.section;
    var kind = KINDS[kindKey];
    var q = state.query;
    var rows = state.items.filter(function(it) {
      return U.matches(q, [it.name, it.title].concat(it.groups));
    }).map(function(it) {
      var groups = it.groups.map(function(g) { return '<span class="chip">' + U.esc(g) + '</span>'; }).join(' ');
      var url = Router.path(kind.section, 'edit', it.name);
      var actions = it.protected
        ? '<a class="btn btn-default btn-xs" href="' + U.esc(url) + '">' + U.icon('pencil') + ' Zugriff bearbeiten</a>' +
          '<button class="btn btn-default btn-xs" data-action="unprotect">' + U.icon('unlock') + ' Schutz aufheben</button>'
        : '<button class="btn btn-default btn-xs" data-action="protect">' + U.icon('lock') + ' Schützen</button>';
      if (kindKey === 'projects' && !it.missingConfig) {
        actions = '<a class="btn btn-default btn-xs" target="_blank" rel="noopener" href="/app/' +
          encodeURIComponent(it.name) + '/">' + U.icon('marker') + ' Karte</a>' + actions;
      }
      return '<tr data-name="' + U.esc(it.name) + '"' + (it.protected ? '' : ' class="row-public"') + '>' +
        '<td>' + (it.protected ? '<a href="' + U.esc(url) + '">' + U.esc(it.name) + '</a>' : U.esc(it.name)) + '</td>' +
        '<td>' + U.esc(it.title !== it.name ? it.title : '') + '</td>' +
        '<td>' + statusBadges(it) + '</td>' +
        '<td>' + groups + '</td>' +
        '<td class="actions">' + actions + '</td></tr>';
    }).join('');

    var protectedCount = state.items.filter(function(it) { return it.protected; }).length;
    U.view.innerHTML =
      '<div class="accounts-flash hidden"></div>' +
      '<p class="text-muted">' + protectedCount + ' von ' + state.items.length + ' ' + kind.title +
        ' geschützt. Geschützte ' + kind.title + ' sehen nur die zugewiesenen Gruppen und die Admin-Gruppe; ' +
        'alle anderen sind öffentlich.</p>' +
      '<table class="table"><thead><tr>' +
        '<th>Name</th><th>Titel</th><th>Status</th><th>Gruppen</th><th class="actions"></th>' +
      '</tr></thead><tbody>' +
      (rows || '<tr><td colspan="5" class="text-muted">' + kind.none + '</td></tr>') +
      '</tbody></table>';

    U.view.querySelectorAll('tr[data-name]').forEach(function(tr) {
      var item = state.items.find(function(it) { return it.name === tr.dataset.name; });
      tr.querySelectorAll('[data-action]').forEach(function(el) {
        el.addEventListener('click', function() {
          if (el.dataset.action === 'protect') protect(kindKey, item);
          if (el.dataset.action === 'unprotect') unprotect(kindKey, item);
        });
      });
    });
  }

  async function reloadList(message, ok) {
    state.items = await fetchItems(state.section);
    renderList();
    if (message) U.flash(message, ok ? 'success' : 'error');
  }

  async function protect(kindKey, item) {
    var r = await U.api('POST', '/admin/api/' + kindKey + '/' + encodeURIComponent(item.name) + '/protection');
    if (!r) return;
    await reloadList(r.data.message || r.data.error, r.ok);
  }

  async function unprotect(kindKey, item) {
    var kind = KINDS[kindKey];
    var question = 'Schutz für ' + kind.one + ' „' + item.name + '“ aufheben? Er ist dann für alle sichtbar.';
    if (item.groups.length) {
      question += '\n\nDie Zuweisungen an folgende Gruppen werden dabei entfernt:\n' + item.groups.join(', ');
    }
    if (!confirm(question)) return;
    var r = await U.api('DELETE', '/admin/api/' + kindKey + '/' + encodeURIComponent(item.name) + '/protection');
    if (!r) return;
    if (state.section === kindKey && document.querySelector('#accounts-view table')) {
      await reloadList(r.data.message || r.data.error, r.ok);
    } else {
      await Router.go(Router.path(kind.section));
      U.flash(r.data.message || r.data.error, r.ok ? 'success' : 'error');
    }
  }

  // ── Detail: who has access, which groups ──────────────────────────────────
  function accessSummaryHtml(item) {
    var admin = item.adminGroup;
    var adminNote = 'Zusätzlich die Admin-Gruppe „' + U.esc(admin.name) + '“ (' + admin.memberCount +
      ' Benutzer), die alles sieht.';
    if (!item.groups.length) {
      return '<p>Noch keine Gruppe zugewiesen. ' + adminNote + '</p>';
    }
    var groups = item.groups.map(function(g) {
      return '<a href="' + Router.path('groups', 'edit', g.id) + '">' + U.esc(g.name) + '</a> (' + g.memberCount + ' Benutzer)';
    }).join(' · ');
    return '<p>Zugriff über: ' + groups + ' — insgesamt <strong>' + item.userCount +
      '</strong> verschiedene Benutzer.</p><p class="text-muted">' + adminNote + '</p>';
  }

  async function openDetail(kindKey, name) {
    var kind = KINDS[kindKey];
    var url = '/admin/api/' + kindKey + '/' + encodeURIComponent(name);
    var outdated = Router.guard();
    var r = await U.api('GET', url);
    if (outdated()) return;
    if (!r || !r.ok) { await U.openFailed(kind.section, r); return; }
    var item = r.data.item;
    if (!item.protected) {
      await U.openFailed(kind.section, { data: { error: kind.one + ' „' + item.name + '“ ist nicht geschützt' } });
      return;
    }

    state.section = kindKey + '-detail';
    U.hideSearch(true);
    U.setTitle(kind.one + ' „' + item.name + '“');
    U.view.innerHTML =
      '<div class="accounts-flash hidden"></div>' +
      '<p>' + (item.title !== item.name ? U.esc(item.title) + ' ' : '') + statusBadges(item) + '</p>' +
      '<fieldset><legend>Wer hat Zugriff?</legend><div id="access-summary">' + accessSummaryHtml(item) + '</div></fieldset>' +
      '<fieldset><legend>Gruppen</legend><div id="item-groups"></div></fieldset>' +
      '<div class="button-bar detail-bar">' +
        '<button type="button" class="btn btn-default btn-sm" data-action="back">' + U.icon('chevron-left') + ' Zurück</button>' +
        '<button type="button" class="btn btn-default btn-sm" data-action="unprotect">' + U.icon('unlock') + ' Schutz aufheben</button>' +
      '</div>';
    U.view.querySelector('[data-action="back"]').addEventListener('click', function() { Router.go(Router.path(kind.section)); });
    U.view.querySelector('[data-action="unprotect"]').addEventListener('click', function() {
      unprotect(kindKey, { name: item.name, groups: item.groups.map(function(g) { return g.name; }) });
    });

    // Taken before waiting: the user may have moved on when the answer arrives
    var groupsContainer = U.view.querySelector('#item-groups');
    var groupsRes = await U.api('GET', '/admin/api/groups');
    // The admin group sees everything; assigning it would change nothing
    var groups = (groupsRes && groupsRes.ok ? groupsRes.data.groups : [])
      .filter(function(g) { return !g.isAdminGroup; });
    U.dualList(groupsContainer, {
      numericKeys: true,
      items: groups.map(function(g) { return { key: g.id, label: g.name, sub: g.title }; }),
      assigned: item.groups.map(function(g) { return g.id; }),
      onAdd: function(groupId) { return setAccess(kindKey, groupId, item.name, true); },
      onRemove: function(groupId) { return setAccess(kindKey, groupId, item.name, false); },
      onChange: async function() {
        var fresh = await U.api('GET', url);
        if (!fresh || !fresh.ok) return;
        var summary = U.view.querySelector('#access-summary');
        if (!summary) return;
        summary.innerHTML = accessSummaryHtml(fresh.data.item);
      }
    });
  }

  async function setAccess(kindKey, groupId, name, granted) {
    var r = await U.api(granted ? 'PUT' : 'DELETE',
      '/admin/api/groups/' + groupId + '/' + kindKey + '/' + encodeURIComponent(name));
    if (!r) return null;
    return { ok: r.ok, message: r.data.message || r.data.error };
  }

  // ── Group form tabs (called by accounts.js) ───────────────────────────────
  async function groupResources(container, group, kindKey) {
    var kind = KINDS[kindKey];
    var items = (await fetchItems(kindKey)).filter(function(it) { return it.protected; });
    if (!items.length) {
      container.innerHTML = '<p class="text-muted">Es gibt noch keine geschützten ' + kind.title +
        '. Schützen unter „Zugriff → ' + kind.title + '“.</p>';
      return;
    }
    container.innerHTML = '<p class="text-muted small">Zuweisen lassen sich nur geschützte ' + kind.title +
      '; öffentliche sieht ohnehin jeder.</p><div class="group-resources"></div>';
    U.dualList(container.querySelector('.group-resources'), {
      items: items.map(function(it) {
        return { key: it.name, label: it.name, sub: it.title !== it.name ? it.title : '' };
      }),
      assigned: group[kindKey],
      onAdd: function(name) { return setAccess(kindKey, group.id, name, true); },
      onRemove: function(name) { return setAccess(kindKey, group.id, name, false); }
    });
  }

  // ── Access overview of a user (called by accounts.js) ─────────────────────
  function accessTable(entries, kindKey) {
    var kind = KINDS[kindKey];
    if (!entries.length) {
      return '<p class="text-muted">Keine geschützten ' + kind.title + ' über Gruppen.</p>';
    }
    return '<table class="table table-compact"><thead><tr><th>Name</th><th>Titel</th><th>über Gruppe</th></tr></thead><tbody>' +
      entries.map(function(e) {
        return '<tr><td>' + U.esc(e.name) + (e.missingConfig ? ' <span class="badge badge-warning">Konfiguration fehlt</span>' : '') +
          '</td><td>' + U.esc(e.title !== e.name ? e.title : '') + '</td><td>' +
          e.via.map(function(g) { return '<span class="chip">' + U.esc(g) + '</span>'; }).join(' ') + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  async function showAccess(userId) {
    var r = await U.api('GET', '/admin/api/users/' + userId + '/access');
    if (!r || !r.ok) { U.flash((r && r.data.error) || 'Fehler beim Laden', 'error'); return; }
    var a = r.data;
    var html =
      (a.isAdmin
        ? '<div class="alert alert-success">Mitglied der Admin-Gruppe: sieht <strong>alle</strong> geschützten ' +
          'Layer (' + a.layersTotal + ') und Projekte (' + a.projectsTotal + '). Die Listen unten zeigen ' +
          'zusätzlich, was die übrigen Gruppen freigeben.</div>'
        : '') +
      '<h4>Geschützte Layer <span class="text-muted">(' + a.layers.length + ' von ' + a.layersTotal + ')</span></h4>' +
      accessTable(a.layers, 'layers') +
      '<h4>Geschützte Projekte <span class="text-muted">(' + a.projects.length + ' von ' + a.projectsTotal + ')</span></h4>' +
      accessTable(a.projects, 'projects') +
      '<p class="text-muted small">Sowie alle öffentlichen Layer und Projekte – die sieht jeder.</p>';
    U.dialog('Zugriff von „' + a.user + '“', html);
  }

  // ── Section entry points (called by admin.js) ─────────────────────────────
  async function openKind(kindKey) {
    state.section = kindKey;
    state.query = '';
    document.getElementById('search-input').value = '';
    U.hideSearch(false);
    U.setTitle('Geschützte ' + KINDS[kindKey].title);
    var outdated = Router.guard();
    var items = await fetchItems(kindKey);
    if (outdated()) return;
    state.items = items;
    renderList();
  }

  function search(query) {
    state.query = query.toLowerCase();
    if (KINDS[state.section]) renderList();
  }

  return {
    sections: Object.keys(SECTIONS),
    open: function(section, action, name) {
      return action === 'edit' ? openDetail(SECTIONS[section], name) : openKind(SECTIONS[section]);
    },
    search: search,
    isDirty: function() { return false; },
    discard: function() {},
    groupResources: groupResources,
    showAccess: showAccess
  };
})();
