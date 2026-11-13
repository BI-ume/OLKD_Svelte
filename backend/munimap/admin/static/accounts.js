/* OLKD Admin – users and groups (munimap/admin/accounts.py).
 *
 * Renders into #accounts-view; admin.js switches to it for the sections
 * 'users' and 'groups' and forwards the topbar search. Building blocks come
 * from ui.js; layers/projects and the access overview from protection.js.
 */
var Accounts = (function() {
  var U = AdminUI;
  var esc = U.esc;
  var icon = U.icon;
  var currentUserId = Number(document.getElementById('app').dataset.userId);

  var state = {
    section: null,
    users: [],
    groups: [],
    query: '',
    dirty: false
  };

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

  function showFieldErrors(form, r) {
    form.querySelectorAll('.form-group').forEach(function(g) { g.classList.remove('has-error'); });
    form.querySelectorAll('.field-error').forEach(function(el) { el.textContent = ''; });
    Object.keys(r.data.errors || {}).forEach(function(key) {
      var fg = form.querySelector('[data-field="' + key + '"]');
      if (fg) {
        fg.classList.add('has-error');
        fg.querySelector('.field-error').textContent = r.data.errors[key];
      }
    });
  }

  async function setMembership(groupId, userId, member) {
    var r = await U.api(member ? 'PUT' : 'DELETE', '/admin/api/groups/' + groupId + '/users/' + userId);
    if (!r) return null;
    return { ok: r.ok, message: r.data.message || r.data.error };
  }

  async function loadUsers() {
    var r = await U.api('GET', '/admin/api/users');
    if (r && r.ok) state.users = r.data.users;
  }

  async function loadGroups() {
    var r = await U.api('GET', '/admin/api/groups');
    if (r && r.ok) state.groups = r.data.groups;
  }

  // ── Users: list ───────────────────────────────────────────────────────────
  function renderUserList() {
    var q = state.query;
    var rows = state.users.filter(function(u) {
      return U.matches(q, [u.name, u.firstname, u.lastname, u.email, u.department]);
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
          '<button class="btn btn-default btn-xs" data-action="access" title="Geschützte Layer und Projekte dieses Benutzers">' +
            icon('key') + ' Zugriff</button>' +
          '<button class="btn btn-default btn-xs" data-action="edit">' + icon('pencil') + ' Bearbeiten</button>' +
          '<button class="btn btn-default btn-xs" data-action="duplicate">' + icon('copy') + ' Duplizieren</button>' +
          '<button class="btn btn-danger btn-xs" data-action="delete"' + (self ? ' disabled title="Eigenes Konto"' : '') + '>' +
            icon('trash') + ' Löschen</button>' +
        '</td></tr>';
    }).join('');

    U.view.innerHTML =
      '<div class="accounts-flash hidden"></div>' +
      '<table class="table"><thead><tr>' +
        '<th>Benutzername</th><th>Name</th><th>E-Mail</th><th>Abteilung</th><th>Gruppen</th><th>Status</th>' +
        '<th class="actions"><button class="btn btn-default btn-xs" id="add-user-btn">' + icon('plus') +
          ' Benutzer hinzufügen</button></th>' +
      '</tr></thead><tbody>' +
      (rows || '<tr><td colspan="7" class="text-muted">Keine Benutzer gefunden.</td></tr>') +
      '</tbody></table>';

    U.view.querySelector('#add-user-btn').addEventListener('click', function() { openUserForm(null); });
    U.view.querySelectorAll('tr[data-id]').forEach(function(tr) {
      var user = state.users.find(function(u) { return u.id === Number(tr.dataset.id); });
      tr.querySelectorAll('[data-action]').forEach(function(el) {
        el.addEventListener('click', function(e) {
          e.preventDefault();
          var action = el.dataset.action;
          if (action === 'edit') openUserForm(user.id);
          if (action === 'duplicate') openUserForm(null, user.id);
          if (action === 'access') Protection.showAccess(user.id);
          if (action === 'unlock') unlockUser(user);
          if (action === 'delete') deleteUser(user);
        });
      });
    });
  }

  async function unlockUser(user) {
    var r = await U.api('POST', '/admin/api/users/' + user.id + '/unlock');
    if (!r) return;
    await loadUsers();
    renderUserList();
    U.flash(r.data.message || r.data.error, r.ok ? 'success' : 'error');
  }

  async function deleteUser(user) {
    if (!confirm('Benutzer „' + user.name + '“ wirklich löschen? Seine gespeicherten Einstellungen werden ebenfalls gelöscht.')) return;
    var r = await U.api('DELETE', '/admin/api/users/' + user.id);
    if (!r) return;
    await loadUsers();
    renderUserList();
    U.flash(r.data.message || r.data.error, r.ok ? 'success' : 'error');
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

  function fieldHtml(key, label, required, type, value, readonly) {
    return '<div class="form-group" data-field="' + key + '">' +
      '<label for="f-' + key + '">' + esc(label) + (required ? ' *' : '') + '</label>' +
      '<input class="form-control" id="f-' + key + '" name="' + key + '" type="' + type + '" value="' + esc(value) + '"' +
        (readonly ? ' readonly' : '') + '>' +
      '<div class="field-error"></div></div>';
  }

  // userId: edit an existing user; duplicateOf: prefill a new one from that user
  async function openUserForm(userId, duplicateOf) {
    var user = null;
    var source = null;
    if (userId != null || duplicateOf != null) {
      var r = await U.api('GET', '/admin/api/users/' + (userId != null ? userId : duplicateOf));
      if (!r || !r.ok) { U.flash((r && r.data.error) || 'Fehler beim Laden', 'error'); return; }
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
    U.hideSearch(true);
    U.setTitle(isNew ? (source ? 'Benutzer duplizieren' : 'Neuer Benutzer') : 'Benutzer „' + user.name + '“');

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
      groupsSection = '<fieldset><legend>Gruppen</legend>' +
        '<p><button type="button" class="btn btn-default btn-xs" id="access-btn">' + icon('key') +
          ' Zugriff anzeigen</button> <span class="text-muted small">Geschützte Layer und Projekte, die ' +
          'dieser Benutzer über seine Gruppen sieht</span></p>' +
        '<div id="user-groups"></div></fieldset>';
    } else if (source && source.groups.length) {
      groupsSection = '<fieldset><legend>Gruppen</legend><p>Die Gruppen von „' + esc(source.name) +
        '“ werden übernommen: ' + source.groups.map(function(g) { return '<span class="chip">' + esc(g.name) + '</span>'; }).join(' ') +
        '</p></fieldset>';
    } else {
      groupsSection = '<fieldset><legend>Gruppen</legend><p class="text-muted">Gruppen können nach dem Speichern zugewiesen werden.</p></fieldset>';
    }

    U.view.innerHTML =
      '<div class="accounts-flash hidden"></div>' +
      '<form class="account-form" novalidate>' + fieldsets +
        '<div class="button-bar">' +
          '<button type="button" class="btn btn-default btn-sm" data-action="back">' + icon('chevron-left') + ' Zurück</button>' +
          '<button type="submit" class="btn btn-success btn-sm">' + icon('save') + ' Speichern</button>' +
        '</div>' +
      '</form>' + groupsSection;

    var form = U.view.querySelector('form');
    form.addEventListener('input', function() { state.dirty = true; });
    form.querySelector('[data-action="back"]').addEventListener('click', async function() {
      if (!confirmLeave()) return;
      await open('users');
    });
    var unlockBtn = U.view.querySelector('#unlock-btn');
    if (unlockBtn) unlockBtn.addEventListener('click', async function() {
      var r = await U.api('POST', '/admin/api/users/' + user.id + '/unlock');
      if (r && r.ok) { state.dirty = false; openUserForm(user.id).then(function() { U.flash(r.data.message, 'success'); }); }
    });
    var accessBtn = U.view.querySelector('#access-btn');
    if (accessBtn) accessBtn.addEventListener('click', function() { Protection.showAccess(user.id); });

    form.addEventListener('submit', async function(e) {
      e.preventDefault();
      var body = {};
      USER_FIELDSETS.forEach(function(fs) { fs[1].forEach(function(f) { body[f[0]] = form.elements[f[0]].value; }); });
      body.password = form.elements.password.value;
      body.validTo = form.elements.validTo.value || null;
      body.active = self ? true : form.elements.active.checked;
      if (source) body.groups = source.groups.map(function(g) { return g.id; });

      var r = isNew
        ? await U.api('POST', '/admin/api/users', body)
        : await U.api('PUT', '/admin/api/users/' + user.id, body);
      if (!r) return;
      showFieldErrors(form, r);
      if (!r.ok) { U.flash(r.data.error, 'error'); return; }
      state.dirty = false;
      // Reopen as the saved user, so new users get their groups section
      await openUserForm(r.data.user.id);
      U.flash(r.data.message, 'success');
    });

    if (user) {
      // Taken before waiting: the user may have moved on when the answer arrives
      var groupsContainer = U.view.querySelector('#user-groups');
      await loadGroups();
      U.dualList(groupsContainer, {
        numericKeys: true,
        items: state.groups.map(function(g) { return { key: g.id, label: g.name, sub: g.title }; }),
        assigned: user.groups.map(function(g) { return g.id; }),
        onAdd: function(groupId) { return setMembership(groupId, user.id, true); },
        onRemove: function(groupId) { return setMembership(groupId, user.id, false); }
      });
    }
  }

  // ── Groups: list ──────────────────────────────────────────────────────────
  function renderGroupList() {
    var q = state.query;
    var rows = state.groups.filter(function(g) {
      return U.matches(q, [g.name, g.title, g.description]);
    }).map(function(g) {
      return '<tr data-id="' + g.id + '">' +
        '<td><a href="#" data-action="edit">' + esc(g.name) + '</a>' +
          (g.isAdminGroup ? ' <span class="badge badge-protected">Admin-Gruppe</span>' : '') + '</td>' +
        '<td>' + esc(g.title) + '</td>' +
        '<td>' + esc(g.description) + '</td>' +
        '<td>' + g.users.length + '</td>' +
        '<td>' + g.layers.length + ' / ' + g.projects.length + '</td>' +
        '<td class="actions">' +
          '<button class="btn btn-default btn-xs" data-action="edit">' + icon('pencil') + ' Bearbeiten</button>' +
          '<button class="btn btn-danger btn-xs" data-action="delete"' +
            (g.isAdminGroup ? ' disabled title="Die Admin-Gruppe kann nicht gelöscht werden"' : '') + '>' +
            icon('trash') + ' Löschen</button>' +
        '</td></tr>';
    }).join('');

    U.view.innerHTML =
      '<div class="accounts-flash hidden"></div>' +
      '<table class="table"><thead><tr>' +
        '<th>Name</th><th>Titel</th><th>Beschreibung</th><th>Mitglieder</th><th>Layer / Projekte</th>' +
        '<th class="actions"><button class="btn btn-default btn-xs" id="add-group-btn">' + icon('plus') +
          ' Gruppe hinzufügen</button></th>' +
      '</tr></thead><tbody>' +
      (rows || '<tr><td colspan="6" class="text-muted">Keine Gruppen gefunden.</td></tr>') +
      '</tbody></table>';

    U.view.querySelector('#add-group-btn').addEventListener('click', function() { openGroupForm(null); });
    U.view.querySelectorAll('tr[data-id]').forEach(function(tr) {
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
    var r = await U.api('DELETE', '/admin/api/groups/' + group.id);
    if (!r) return;
    await loadGroups();
    renderGroupList();
    U.flash(r.data.message || r.data.error, r.ok ? 'success' : 'error');
  }

  // ── Groups: form with tabs Benutzer | Layer | Projekte ────────────────────
  var GROUP_TABS = [['users', 'Benutzer'], ['layers', 'Layer'], ['projects', 'Projekte']];

  async function openGroupForm(groupId) {
    var group = null;
    if (groupId != null) {
      var r = await U.api('GET', '/admin/api/groups/' + groupId);
      if (!r || !r.ok) { U.flash((r && r.data.error) || 'Fehler beim Laden', 'error'); return; }
      group = r.data.group;
    }
    var values = group || {};
    var isAdminGroup = group && group.isAdminGroup;
    state.section = 'group-form';
    U.hideSearch(true);
    U.setTitle(group ? 'Gruppe „' + group.name + '“' : 'Neue Gruppe');

    var tabs = group
      ? '<div class="tabs">' + GROUP_TABS.map(function(t, i) {
          return '<button type="button" class="tab' + (i === 0 ? ' active' : '') + '" data-tab="' + t[0] + '">' +
            t[1] + ' <span class="text-muted">(' + group[t[0]].length + ')</span></button>';
        }).join('') + '</div><div id="group-tab"></div>' +
        (isAdminGroup ? '<p class="text-muted small">Mitglieder der Admin-Gruppe sehen ohnehin alle geschützten ' +
          'Layer und Projekte.</p>' : '')
      : '<p class="text-muted">Benutzer, Layer und Projekte können nach dem Speichern zugewiesen werden.</p>';

    U.view.innerHTML =
      '<div class="accounts-flash hidden"></div>' +
      '<form class="account-form" novalidate><fieldset><legend>Gruppe</legend><div class="form-grid">' +
        fieldHtml('name', 'Name', true, 'text', values.name, isAdminGroup) +
        fieldHtml('title', 'Titel', true, 'text', values.title) +
        fieldHtml('description', 'Beschreibung', false, 'text', values.description) +
      '</div>' +
      (isAdminGroup ? '<p class="text-muted small">Der Name der Admin-Gruppe ist in der Konfiguration ' +
        '(ADMIN_GROUP) festgelegt und kann hier nicht geändert werden.</p>' : '') +
      '</fieldset>' +
      '<div class="button-bar">' +
        '<button type="button" class="btn btn-default btn-sm" data-action="back">' + icon('chevron-left') + ' Zurück</button>' +
        '<button type="submit" class="btn btn-success btn-sm">' + icon('save') + ' Speichern</button>' +
      '</div></form>' +
      '<fieldset><legend>Zuweisungen</legend>' + tabs + '</fieldset>';

    var form = U.view.querySelector('form');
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
        ? await U.api('PUT', '/admin/api/groups/' + group.id, body)
        : await U.api('POST', '/admin/api/groups', body);
      if (!r) return;
      showFieldErrors(form, r);
      if (!r.ok) { U.flash(r.data.error, 'error'); return; }
      state.dirty = false;
      await openGroupForm(r.data.group.id);
      U.flash(r.data.message, 'success');
    });

    if (group) {
      U.view.querySelectorAll('.tab').forEach(function(tab) {
        tab.addEventListener('click', function() {
          U.view.querySelectorAll('.tab').forEach(function(t) { t.classList.toggle('active', t === tab); });
          showGroupTab(group, tab.dataset.tab);
        });
      });
      await showGroupTab(group, 'users');
    }
  }

  async function showGroupTab(group, tab) {
    // Each tab renders into a fresh element: if the user switches tabs while
    // this one is still loading, the late result lands in the detached element
    // instead of overwriting the newer tab.
    var target = document.createElement('div');
    U.view.querySelector('#group-tab').replaceChildren(target);
    if (tab !== 'users') {
      await Protection.groupResources(target, group, tab);
      return;
    }
    await loadUsers();
    U.dualList(target, {
      numericKeys: true,
      items: state.users.map(function(u) { return { key: u.id, label: u.name, sub: fullName(u) }; }),
      assigned: group.users.map(function(u) { return u.id; }),
      onAdd: function(userId) { return setMembership(group.id, userId, true); },
      onRemove: function(userId) { return setMembership(group.id, userId, false); }
    });
  }

  // ── Section entry points (called by admin.js) ─────────────────────────────
  var TITLES = { users: 'Benutzer', groups: 'Gruppen' };

  async function open(section) {
    state.section = section;
    state.query = '';
    state.dirty = false;
    document.getElementById('search-input').value = '';
    U.hideSearch(false);
    U.setTitle(TITLES[section]);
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
    openGroup: openGroupForm,
    isDirty: function() { return state.dirty; },
    discard: function() { state.dirty = false; }
  };
})();
