/* OLKD Admin – users and groups (munimap/admin/accounts.py).
 *
 * Renders into #accounts-view; admin.js switches to it for the sections
 * 'users' and 'groups' and forwards the topbar search. Uses apiFetch() from
 * admin.js (session + CSRF token).
 */
var Accounts = (function() {
  var view = document.getElementById('accounts-view');
  var currentUserId = Number(document.getElementById('app').dataset.userId);

  var state = {
    section: null,
    users: [],
    groups: [],
    query: '',
    dirty: false
  };

  // ── Helpers ───────────────────────────────────────────────────────────────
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

  function fullName(u) {
    return [u.firstname, u.lastname].filter(Boolean).join(' ');
  }

  function statusBadges(u) {
    var out = [];
    if (!u.active) out.push('<span class="badge badge-muted">inaktiv</span>');
    if (u.expired) out.push('<span class="badge badge-warning">abgelaufen</span>');
    if (u.locked) out.push('<span class="badge badge-danger">gesperrt</span>');
    return out.join(' ');
  }

  function confirmLeave() {
    if (state.dirty && !confirm('Ungespeicherte Änderungen verwerfen?')) return false;
    state.dirty = false;
    return true;
  }

  // ── Dual list: „Zugewiesen" / „Verfügbar" ────────────────────────────────
  // items: [{key, label, sub}], assigned: array of keys.
  // onAdd/onRemove(key) return a promise of {ok, message}; the message shows
  // right below the lists, where the click happened (the page flash may be
  // scrolled out of view above a long form).
  function dualList(container, opts) {
    var assigned = new Set(opts.assigned);
    var filters = { assigned: '', available: '' };
    var note = { text: '', ok: true };

    function column(which, title, keys, arrow) {
      var items = opts.items.filter(function(it) {
        return keys.has(it.key) && matches(filters[which], [it.label, it.sub]);
      });
      var rows = items.map(function(it) {
        return '<li><span class="dual-label">' + esc(it.label) +
          (it.sub ? ' <span class="text-muted">' + esc(it.sub) + '</span>' : '') + '</span>' +
          '<button type="button" class="btn btn-default btn-xs" data-key="' + esc(it.key) + '" title="' +
          (which === 'assigned' ? 'Zuweisung aufheben' : 'Zuweisen') + '">' + icon(arrow) + '</button></li>';
      }).join('');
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
            var key = isNaN(Number(btn.dataset.key)) ? btn.dataset.key : Number(btn.dataset.key);
            btn.disabled = true;
            var result = which === 'assigned' ? await opts.onRemove(key) : await opts.onAdd(key);
            if (!result) return;
            if (result.ok) {
              if (which === 'assigned') assigned.delete(key); else assigned.add(key);
            }
            note = { text: result.message, ok: result.ok };
            render();
          });
        });
      });
    }

    render();
  }

  async function setMembership(groupId, userId, member) {
    var r = await api(member ? 'PUT' : 'DELETE', '/admin/api/groups/' + groupId + '/users/' + userId);
    if (!r) return null;
    return { ok: r.ok, message: r.data.message || r.data.error };
  }

  // ── Users: list ───────────────────────────────────────────────────────────
  async function loadUsers() {
    var r = await api('GET', '/admin/api/users');
    if (r && r.ok) state.users = r.data.users;
  }

  async function loadGroups() {
    var r = await api('GET', '/admin/api/groups');
    if (r && r.ok) state.groups = r.data.groups;
  }

  function renderUserList() {
    var q = state.query;
    var rows = state.users.filter(function(u) {
      return matches(q, [u.name, u.firstname, u.lastname, u.email, u.department]);
    }).map(function(u) {
      var self = u.id === currentUserId;
      var groups = u.groups.map(function(g) {
        return '<span class="chip">' + esc(g.name) + '</span>';
      }).join(' ');
      return '<tr data-id="' + u.id + '">' +
        '<td><a href="#" data-action="edit">' + esc(u.name) + '</a>' + (self ? ' <span class="text-muted">(Sie)</span>' : '') + '</td>' +
        '<td>' + esc(fullName(u)) + '</td>' +
        '<td>' + esc(u.email) + '</td>' +
        '<td>' + esc(u.department) + '</td>' +
        '<td>' + groups + '</td>' +
        '<td>' + statusBadges(u) + '</td>' +
        '<td class="actions">' +
          (u.locked ? '<button class="btn btn-default btn-xs" data-action="unlock">' + icon('unlock') + ' Entsperren</button>' : '') +
          '<button class="btn btn-default btn-xs" data-action="edit">' + icon('pencil') + ' Bearbeiten</button>' +
          '<button class="btn btn-default btn-xs" data-action="duplicate">' + icon('copy') + ' Duplizieren</button>' +
          '<button class="btn btn-danger btn-xs" data-action="delete"' + (self ? ' disabled title="Eigenes Konto"' : '') + '>' +
            icon('trash') + ' Löschen</button>' +
        '</td></tr>';
    }).join('');

    view.innerHTML =
      '<div class="accounts-flash hidden"></div>' +
      '<table class="table"><thead><tr>' +
        '<th>Benutzername</th><th>Name</th><th>E-Mail</th><th>Abteilung</th><th>Gruppen</th><th>Status</th>' +
        '<th class="actions"><button class="btn btn-default btn-xs" id="add-user-btn">' + icon('plus') +
          ' Benutzer hinzufügen</button></th>' +
      '</tr></thead><tbody>' +
      (rows || '<tr><td colspan="7" class="text-muted">Keine Benutzer gefunden.</td></tr>') +
      '</tbody></table>';

    view.querySelector('#add-user-btn').addEventListener('click', function() { openUserForm(null); });
    view.querySelectorAll('tr[data-id]').forEach(function(tr) {
      var user = state.users.find(function(u) { return u.id === Number(tr.dataset.id); });
      tr.querySelectorAll('[data-action]').forEach(function(el) {
        el.addEventListener('click', function(e) {
          e.preventDefault();
          var action = el.dataset.action;
          if (action === 'edit') openUserForm(user.id);
          if (action === 'duplicate') openUserForm(null, user.id);
          if (action === 'unlock') unlockUser(user);
          if (action === 'delete') deleteUser(user);
        });
      });
    });
  }

  async function unlockUser(user) {
    var r = await api('POST', '/admin/api/users/' + user.id + '/unlock');
    if (!r) return;
    await loadUsers();
    renderUserList();
    flash(r.data.message || r.data.error, r.ok ? 'success' : 'error');
  }

  async function deleteUser(user) {
    if (!confirm('Benutzer „' + user.name + '“ wirklich löschen? Seine gespeicherten Einstellungen werden ebenfalls gelöscht.')) return;
    var r = await api('DELETE', '/admin/api/users/' + user.id);
    if (!r) return;
    await loadUsers();
    renderUserList();
    flash(r.data.message || r.data.error, r.ok ? 'success' : 'error');
  }

  // ── Users: form ───────────────────────────────────────────────────────────
  // [key, label, required, input type]
  var USER_FIELDSETS = [
    ['Konto', [['name', 'Benutzername', true, 'text']]],
    ['Person', [['academictitle', 'Titel', false, 'text'], ['firstname', 'Vorname', true, 'text'],
                ['lastname', 'Nachname', true, 'text']]],
    ['Kontakt', [['email', 'E-Mail', true, 'email'], ['phone', 'Telefon', false, 'text'],
                 ['facsimile', 'Fax', false, 'text']]],
    ['Adresse', [['street', 'Straße', false, 'text'], ['housenumber', 'Hausnummer', false, 'text'],
                 ['deliveryPoint', 'Adresszusatz', false, 'text'], ['postalCode', 'PLZ', false, 'text'],
                 ['city', 'Ort', false, 'text'], ['country', 'Land', false, 'text']]],
    ['Organisation', [['organisationName', 'Organisation', false, 'text'], ['department', 'Abteilung', false, 'text'],
                      ['positionName', 'Position', false, 'text'], ['dienstkey', 'Dienstkey', false, 'text'],
                      ['description', 'Beschreibung', false, 'text']]]
  ];

  function fieldHtml(key, label, required, type, value) {
    return '<div class="form-group" data-field="' + key + '">' +
      '<label for="f-' + key + '">' + esc(label) + (required ? ' *' : '') + '</label>' +
      '<input class="form-control" id="f-' + key + '" name="' + key + '" type="' + type + '" value="' + esc(value) + '">' +
      '<div class="field-error"></div></div>';
  }

  // userId: edit an existing user; duplicateOf: prefill a new one from that user
  async function openUserForm(userId, duplicateOf) {
    var user = null;
    var source = null;
    if (userId != null || duplicateOf != null) {
      var r = await api('GET', '/admin/api/users/' + (userId != null ? userId : duplicateOf));
      if (!r || !r.ok) { flash((r && r.data.error) || 'Fehler beim Laden', 'error'); return; }
      if (userId != null) user = r.data.user; else source = r.data.user;
    }
    var values = user || source || { active: true };
    if (source) {
      // As in the AngularJS app: personal data is not copied
      ['name', 'email', 'firstname', 'lastname'].forEach(function(k) { values[k] = ''; });
    }
    var isNew = !user;
    var self = user && user.id === currentUserId;
    state.section = 'user-form';
    hideSearch(true);
    setTitle(isNew ? (source ? 'Benutzer duplizieren' : 'Neuer Benutzer') : 'Benutzer „' + user.name + '“');

    var accountExtras =
      '<div class="form-group" data-field="password">' +
        '<label for="f-password">Passwort' + (isNew ? ' *' : '') + '</label>' +
        '<input class="form-control" id="f-password" name="password" type="password" autocomplete="new-password"' +
          (isNew ? '' : ' placeholder="Leer lassen, um es nicht zu ändern"') + '>' +
        '<div class="field-error"></div></div>' +
      '<div class="form-group" data-field="validTo">' +
        '<label for="f-validTo">Gültig bis</label>' +
        '<input class="form-control" id="f-validTo" name="validTo" type="date" value="' + esc(values.validTo || '') + '">' +
        '<div class="field-error"></div></div>' +
      '<div class="form-group form-check">' +
        '<label><input type="checkbox" name="active"' + (values.active ? ' checked' : '') + (self ? ' disabled' : '') + '> Aktiv</label>' +
        (self ? '<div class="text-muted small">Ihr eigenes Konto können Sie nicht deaktivieren.</div>' : '') +
      '</div>' +
      (user ? '<div class="form-group"><label>Status</label><div>' +
        (statusBadges(user) || '<span class="text-muted">aktiv</span>') +
        (user.locked ? ' <button type="button" class="btn btn-default btn-xs" id="unlock-btn">' + icon('unlock') + ' Entsperren</button>' : '') +
        ' <span class="text-muted small">Fehlversuche: ' + user.loginCount +
        (user.validFrom ? ' · angelegt ' + esc(new Date(user.validFrom).toLocaleDateString('de-DE')) : '') + '</span>' +
        '</div></div>' : '');

    var fieldsets = USER_FIELDSETS.map(function(fs, i) {
      return '<fieldset><legend>' + esc(fs[0]) + '</legend><div class="form-grid">' +
        fs[1].map(function(f) { return fieldHtml(f[0], f[1], f[2], f[3], values[f[0]]); }).join('') +
        (i === 0 ? accountExtras : '') +
        '</div></fieldset>';
    }).join('');

    var groupsSection;
    if (user) {
      groupsSection = '<fieldset><legend>Gruppen</legend><div id="user-groups"></div></fieldset>';
    } else if (source && source.groups.length) {
      groupsSection = '<fieldset><legend>Gruppen</legend><p>Die Gruppen von „' + esc(source.name) +
        '“ werden übernommen: ' + source.groups.map(function(g) { return '<span class="chip">' + esc(g.name) + '</span>'; }).join(' ') +
        '</p></fieldset>';
    } else {
      groupsSection = '<fieldset><legend>Gruppen</legend><p class="text-muted">Gruppen können nach dem Speichern zugewiesen werden.</p></fieldset>';
    }

    view.innerHTML =
      '<div class="accounts-flash hidden"></div>' +
      '<form class="account-form" novalidate>' + fieldsets +
        '<div class="button-bar">' +
          '<button type="button" class="btn btn-default btn-sm" data-action="back">' + icon('chevron-left') + ' Zurück</button>' +
          '<button type="submit" class="btn btn-success btn-sm">' + icon('save') + ' Speichern</button>' +
        '</div>' +
      '</form>' + groupsSection;

    var form = view.querySelector('form');
    form.addEventListener('input', function() { state.dirty = true; });
    form.querySelector('[data-action="back"]').addEventListener('click', backToUsers);
    var unlockBtn = view.querySelector('#unlock-btn');
    if (unlockBtn) unlockBtn.addEventListener('click', async function() {
      var r = await api('POST', '/admin/api/users/' + user.id + '/unlock');
      if (r && r.ok) { state.dirty = false; openUserForm(user.id).then(function() { flash(r.data.message, 'success'); }); }
    });

    form.addEventListener('submit', async function(e) {
      e.preventDefault();
      var body = {};
      USER_FIELDSETS.forEach(function(fs) { fs[1].forEach(function(f) { body[f[0]] = form.elements[f[0]].value; }); });
      body.password = form.elements.password.value;
      body.validTo = form.elements.validTo.value || null;
      body.active = self ? true : form.elements.active.checked;
      if (source) body.groups = source.groups.map(function(g) { return g.id; });

      var r = isNew
        ? await api('POST', '/admin/api/users', body)
        : await api('PUT', '/admin/api/users/' + user.id, body);
      if (!r) return;
      form.querySelectorAll('.form-group').forEach(function(g) { g.classList.remove('has-error'); });
      form.querySelectorAll('.field-error').forEach(function(el) { el.textContent = ''; });
      if (!r.ok) {
        Object.keys(r.data.errors || {}).forEach(function(key) {
          var group = form.querySelector('[data-field="' + key + '"]');
          if (group) {
            group.classList.add('has-error');
            group.querySelector('.field-error').textContent = r.data.errors[key];
          }
        });
        flash(r.data.error, 'error');
        return;
      }
      state.dirty = false;
      // Reopen as the saved user, so new users get their groups section
      await openUserForm(r.data.user.id);
      flash(r.data.message, 'success');
    });

    if (user) {
      await loadGroups();
      dualList(view.querySelector('#user-groups'), {
        items: state.groups.map(function(g) { return { key: g.id, label: g.name, sub: g.title }; }),
        assigned: user.groups.map(function(g) { return g.id; }),
        onAdd: function(groupId) { return setMembership(groupId, user.id, true); },
        onRemove: function(groupId) { return setMembership(groupId, user.id, false); }
      });
    }
  }

  async function backToUsers() {
    if (!confirmLeave()) return;
    await open('users');
  }

  // ── Groups: list ──────────────────────────────────────────────────────────
  function renderGroupList() {
    var q = state.query;
    var rows = state.groups.filter(function(g) {
      return matches(q, [g.name, g.title, g.description]);
    }).map(function(g) {
      return '<tr data-id="' + g.id + '">' +
        '<td><a href="#" data-action="edit">' + esc(g.name) + '</a></td>' +
        '<td>' + esc(g.title) + '</td>' +
        '<td>' + esc(g.description) + '</td>' +
        '<td>' + g.users.length + '</td>' +
        '<td class="actions">' +
          '<button class="btn btn-default btn-xs" data-action="edit">' + icon('pencil') + ' Bearbeiten</button>' +
          '<button class="btn btn-danger btn-xs" data-action="delete">' + icon('trash') + ' Löschen</button>' +
        '</td></tr>';
    }).join('');

    view.innerHTML =
      '<div class="accounts-flash hidden"></div>' +
      '<table class="table"><thead><tr>' +
        '<th>Name</th><th>Titel</th><th>Beschreibung</th><th>Mitglieder</th>' +
        '<th class="actions"><button class="btn btn-default btn-xs" id="add-group-btn">' + icon('plus') +
          ' Gruppe hinzufügen</button></th>' +
      '</tr></thead><tbody>' +
      (rows || '<tr><td colspan="5" class="text-muted">Keine Gruppen gefunden.</td></tr>') +
      '</tbody></table>';

    view.querySelector('#add-group-btn').addEventListener('click', function() { openGroupForm(null); });
    view.querySelectorAll('tr[data-id]').forEach(function(tr) {
      var group = state.groups.find(function(g) { return g.id === Number(tr.dataset.id); });
      tr.querySelectorAll('[data-action]').forEach(function(el) {
        el.addEventListener('click', function(e) {
          e.preventDefault();
          if (el.dataset.action === 'edit') openGroupForm(group.id);
          if (el.dataset.action === 'delete') deleteGroup(group);
        });
      });
    });
  }

  async function deleteGroup(group) {
    var members = group.users.length ? ' Sie hat ' + group.users.length + ' Mitglied(er).' : '';
    if (!confirm('Gruppe „' + group.name + '“ wirklich löschen?' + members)) return;
    var r = await api('DELETE', '/admin/api/groups/' + group.id);
    if (!r) return;
    await loadGroups();
    renderGroupList();
    flash(r.data.message || r.data.error, r.ok ? 'success' : 'error');
  }

  // ── Groups: form ──────────────────────────────────────────────────────────
  async function openGroupForm(groupId) {
    var group = null;
    if (groupId != null) {
      var r = await api('GET', '/admin/api/groups/' + groupId);
      if (!r || !r.ok) { flash((r && r.data.error) || 'Fehler beim Laden', 'error'); return; }
      group = r.data.group;
    }
    var values = group || {};
    state.section = 'group-form';
    hideSearch(true);
    setTitle(group ? 'Gruppe „' + group.name + '“' : 'Neue Gruppe');

    view.innerHTML =
      '<div class="accounts-flash hidden"></div>' +
      '<form class="account-form" novalidate><fieldset><legend>Gruppe</legend><div class="form-grid">' +
        fieldHtml('name', 'Name', true, 'text', values.name) +
        fieldHtml('title', 'Titel', true, 'text', values.title) +
        fieldHtml('description', 'Beschreibung', false, 'text', values.description) +
      '</div></fieldset>' +
      '<div class="button-bar">' +
        '<button type="button" class="btn btn-default btn-sm" data-action="back">' + icon('chevron-left') + ' Zurück</button>' +
        '<button type="submit" class="btn btn-success btn-sm">' + icon('save') + ' Speichern</button>' +
      '</div></form>' +
      (group
        ? '<fieldset><legend>Benutzer</legend><div id="group-users"></div></fieldset>'
        : '<fieldset><legend>Benutzer</legend><p class="text-muted">Benutzer können nach dem Speichern zugewiesen werden.</p></fieldset>');

    var form = view.querySelector('form');
    form.addEventListener('input', function() { state.dirty = true; });
    form.querySelector('[data-action="back"]').addEventListener('click', async function() {
      if (!confirmLeave()) return;
      await open('groups');
    });
    form.addEventListener('submit', async function(e) {
      e.preventDefault();
      var body = {
        name: form.elements.name.value,
        title: form.elements.title.value,
        description: form.elements.description.value
      };
      var r = group
        ? await api('PUT', '/admin/api/groups/' + group.id, body)
        : await api('POST', '/admin/api/groups', body);
      if (!r) return;
      form.querySelectorAll('.form-group').forEach(function(g) { g.classList.remove('has-error'); });
      form.querySelectorAll('.field-error').forEach(function(el) { el.textContent = ''; });
      if (!r.ok) {
        Object.keys(r.data.errors || {}).forEach(function(key) {
          var fg = form.querySelector('[data-field="' + key + '"]');
          if (fg) { fg.classList.add('has-error'); fg.querySelector('.field-error').textContent = r.data.errors[key]; }
        });
        flash(r.data.error, 'error');
        return;
      }
      state.dirty = false;
      await openGroupForm(r.data.group.id);
      flash(r.data.message, 'success');
    });

    if (group) {
      await loadUsers();
      dualList(view.querySelector('#group-users'), {
        items: state.users.map(function(u) { return { key: u.id, label: u.name, sub: fullName(u) }; }),
        assigned: group.users.map(function(u) { return u.id; }),
        onAdd: function(userId) { return setMembership(group.id, userId, true); },
        onRemove: function(userId) { return setMembership(group.id, userId, false); }
      });
    }
  }

  // ── Section entry points (called by admin.js) ─────────────────────────────
  var TITLES = { users: 'Benutzer', groups: 'Gruppen' };

  function setTitle(text) {
    document.getElementById('section-title').textContent = text;
  }

  function hideSearch(hidden) {
    document.getElementById('search-form').classList.toggle('hidden', hidden);
  }

  async function open(section) {
    state.section = section;
    state.query = '';
    state.dirty = false;
    document.getElementById('search-input').value = '';
    hideSearch(false);
    setTitle(TITLES[section]);
    if (section === 'users') {
      await loadUsers();
      renderUserList();
    } else {
      await loadGroups();
      renderGroupList();
    }
  }

  function search(query) {
    state.query = query.toLowerCase();
    if (state.section === 'users') renderUserList();
    if (state.section === 'groups') renderGroupList();
  }

  return {
    sections: Object.keys(TITLES),
    open: open,
    search: search,
    isDirty: function() { return state.dirty; },
    discard: function() { state.dirty = false; }
  };
})();
