/* /projects: the user's saved map profiles per project.
 *
 * Account profiles (mm_project_settings) are rendered by the server; this
 * script deletes them, sets the project's default and imports files into the
 * account (/api/v1/settings, CSRF token via csrfHeaders() in session.js).
 * Profiles still in this browser (localStorage, see src/lib/profiles.ts) are
 * listed below; the map offers to move them into the account. */

var STORAGE_KEY = 'olkd_map_profiles';
var importInput = document.getElementById('import-input');
var importTargetProject = null;

function loadProfiles() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
  } catch (e) {
    return [];
  }
}

function saveProfiles(profiles) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles));
}

function escHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function formatDate(iso) {
  var d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleDateString('de-DE', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
}

async function api(method, url, body) {
  var res = await fetch(url, {
    method: method,
    headers: csrfHeaders({ 'Content-Type': 'application/json' }),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  var data = await res.json().catch(function() { return {}; });
  if (!res.ok) throw new Error(data.error || 'Fehler ' + res.status);
  return data;
}

// ── Account profiles (server-rendered) ──────────────────────────────────────

document.querySelectorAll('.profile-date[data-date]').forEach(function(el) {
  el.textContent = formatDate(el.dataset.date);
});

document.querySelectorAll('.account-list li').forEach(function(li) {
  var project = li.closest('.project-panel').dataset.project;
  var id = Number(li.dataset.id);
  var name = li.dataset.name;

  var del = li.querySelector('[data-action="delete"]');
  del.addEventListener('click', async function() {
    if (!confirm('Profil „' + name + '“ wirklich löschen?')) return;
    try {
      await api('DELETE', '/api/v1/settings/' + id);
      window.location.reload();
    } catch (e) {
      alert(e.message);
    }
  });

  var star = li.querySelector('[data-action="default"]');
  if (star) {
    star.addEventListener('click', async function() {
      var isDefault = star.classList.contains('is-default');
      try {
        await api('PUT', '/api/v1/settings/default', { project: project, id: isDefault ? null : id });
        window.location.reload();
      } catch (e) {
        alert(e.message);
      }
    });
  }
});

// ── Browser profiles (localStorage) ─────────────────────────────────────────

function renderBrowserProfiles() {
  var profiles = loadProfiles();
  var panels = document.querySelectorAll('.project-panel');
  var knownProjects = [];
  panels.forEach(function(panel) {
    if (panel.dataset.project) knownProjects.push(panel.dataset.project);
  });

  panels.forEach(function(panel) {
    var project = panel.dataset.project;
    var part = panel.querySelector('.browser-part');
    var list = panel.querySelector('.browser-list');
    list.innerHTML = '';

    var mine = profiles.filter(function(p) {
      // Old profiles have no configId and are treated as belonging to 'default'.
      var owner = p.configId || 'default';
      if (project) return owner === project;
      // Orphan panel: profiles whose project no longer exists
      return knownProjects.indexOf(owner) === -1;
    });

    if (panel.id === 'orphan-panel') {
      panel.classList.toggle('hidden', mine.length === 0);
    } else {
      part.classList.toggle('hidden', mine.length === 0);
    }

    var total = mine.length + Number(panel.dataset.accountCount || 0);
    var count = panel.querySelector('.profile-count');
    if (count) {
      count.textContent = total === 1 ? '1 Profil' : total + ' Profile';
    }

    mine.forEach(function(profile) {
      var li = document.createElement('li');
      var openUrl = '/app/' + encodeURIComponent(profile.configId || 'default') +
                    '/?profile=' + encodeURIComponent(profile.name);
      li.innerHTML =
        '<span class="profile-name">' + escHtml(profile.name) + '</span>' +
        '<span class="profile-date">' + escHtml(formatDate(profile.savedAt)) + '</span>' +
        '<span>' +
          '<a class="btn btn-success btn-xs" href="' + openUrl + '">' +
            '<svg class="icon"><use href="#i-marker"/></svg> Öffnen</a>' +
          '<button type="button" class="btn btn-default btn-xs export-profile">' +
            '<svg class="icon"><use href="#i-download"/></svg> Exportieren</button>' +
          '<button type="button" class="btn btn-danger btn-xs delete-profile">' +
            '<svg class="icon"><use href="#i-trash"/></svg> Löschen</button>' +
        '</span>';
      li.querySelector('.export-profile').addEventListener('click', function() {
        exportBrowserProfile(profile);
      });
      li.querySelector('.delete-profile').addEventListener('click', function() {
        deleteBrowserProfile(profile);
      });
      list.appendChild(li);
    });
  });
}

function exportBrowserProfile(profile) {
  var blob = new Blob([JSON.stringify(profile, null, 2)], { type: 'application/json' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'profil-' + profile.name.replace(/[^\w\-]+/g, '_') + '.json';
  a.click();
  URL.revokeObjectURL(a.href);
}

function deleteBrowserProfile(profile) {
  if (!confirm('Profil „' + profile.name + '“ wirklich löschen?')) return;
  var project = profile.configId || 'default';
  saveProfiles(loadProfiles().filter(function(p) {
    return !(p.name === profile.name && (p.configId || 'default') === project);
  }));
  renderBrowserProfiles();
}

// ── Panels and import ───────────────────────────────────────────────────────

// Profile lists start collapsed; each heading toggles its own panel.
document.querySelectorAll('.panel-toggle').forEach(function(toggle) {
  var panel = toggle.closest('.project-panel');
  panel.classList.add('collapsed');
  toggle.addEventListener('click', function() {
    var collapsed = panel.classList.toggle('collapsed');
    toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
  });
});

document.querySelectorAll('.import-btn').forEach(function(btn) {
  btn.addEventListener('click', function() {
    importTargetProject = btn.closest('.project-panel').dataset.project;
    importInput.value = '';
    importInput.click();
  });
});

// Imports go into the account, in either format: the backend converts files
// exported from the AngularJS app when they are loaded.
importInput.addEventListener('change', function() {
  var file = importInput.files[0];
  if (!file) return;
  var reader = new FileReader();
  reader.onload = async function() {
    var imported;
    try {
      imported = JSON.parse(reader.result);
    } catch (e) {
      alert('Ungültige Datei: kein JSON.');
      return;
    }
    var list = Array.isArray(imported) ? imported : [imported];
    var failed = [];
    for (var i = 0; i < list.length; i++) {
      try {
        await api('POST', '/api/v1/settings/import', { project: importTargetProject, profile: list[i] });
      } catch (e) {
        failed.push(e.message);
      }
    }
    if (failed.length) alert('Nicht importiert: ' + failed.join('; '));
    window.location.reload();
  };
  reader.readAsText(file);
});

renderBrowserProfiles();
