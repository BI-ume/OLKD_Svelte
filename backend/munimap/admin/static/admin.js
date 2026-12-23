/* OLKD Admin – client logic for the YAML config editor and section switching.
   Users and groups live in accounts.js, the URLs of the views in router.js. */

// ── State ─────────────────────────────────────────────────────────────────
var activeSection = 'app';
var files         = [];
var activeFile    = null;
var dirty         = false;
var loading       = false;
var editor        = null;

// ── DOM ───────────────────────────────────────────────────────────────────
var listView    = document.getElementById('list-view');
var editView     = document.getElementById('edit-view');
var fileBody     = document.getElementById('file-table-body');
var searchInput  = document.getElementById('search-input');
var editTitle    = document.getElementById('edit-title');
var errorAlert   = document.getElementById('error-alert');
var errorMsg     = document.getElementById('error-msg');
var successAlert = document.getElementById('success-alert');
var successMsg   = document.getElementById('success-msg');
var sectionTitle = document.getElementById('section-title');
var saveBtn      = document.getElementById('save-btn');
var saveLabel    = document.getElementById('save-label');
var backBtn      = document.getElementById('back-btn');
var addBtn       = document.getElementById('add-btn');

function show(el) { el.classList.remove('hidden'); }
function hide(el) { el.classList.add('hidden'); }

// ── API ───────────────────────────────────────────────────────────────────
// The session cookie authenticates; the CSRF token (csrfHeaders() in
// session.js) proves the request comes from this page.
async function apiFetch(url, opts) {
  opts = opts || {};
  opts.headers = csrfHeaders(opts.headers);
  var res = await fetch(url, opts);
  // Session expired, logged out in another tab, admin rights revoked, or the
  // token changed (login/logout elsewhere): the server renders the right
  // page, with a fresh token, on reload.
  if (res.status === 401 || res.status === 403) {
    window.location.reload();
    return null;
  }
  return res;
}

// ── Section switching ─────────────────────────────────────────────────────
// 'app' and 'layers' are the YAML editors below; the access sections are
// rendered into #accounts-view by accounts.js (users, groups),
// protection.js (protected layers, projects) and alkis_logs.js (ALKIS log).
var accountsView = document.getElementById('accounts-view');

function accessModule(section) {
  return [Accounts, Protection, AlkisLogs].find(function(m) { return m.sections.indexOf(section) > -1; });
}

function isAccountsSection(section) {
  return !!accessModule(section);
}

// tabTitle: name for the browser tab and bookmarks, if it differs from the topbar
function setTitle(text, tabTitle) {
  sectionTitle.textContent = text;
  document.title = (tabTitle || text) + ' – Admin';
}

// Called by router.js with the parts of the current URL. id: file name
// (.yaml may be missing), user/group id or layer/project name, depending on the section.
async function loadSection(section, action, id) {
  activeSection = section;
  activeFile = null;

  document.querySelectorAll('.sidebar-nav li[data-section]').forEach(function(li) {
    li.classList.toggle('active', li.dataset.section === section);
  });
  searchInput.value = '';
  hide(listView);
  hide(editView);

  if (isAccountsSection(section)) {
    show(accountsView);
    await accessModule(section).open(section, action, id);
    return;
  }

  hide(accountsView);
  var label = { app: 'App-Konfigurationen', layers: 'Layer-Konfigurationen' }[section];
  if (action === 'edit') {
    var name = withExtension(id);
    setTitle(label, name);
    await openEdit(name);
    return;
  }
  setTitle(label);
  showListView();
  await fetchFileList();
}

function withExtension(name) {
  return name.endsWith('.yaml') ? name : name + '.yaml';
}

function fileUrl(name) {
  return Router.path(activeSection, 'edit', withExtension(name));
}

function onSearch() {
  if (isAccountsSection(activeSection)) accessModule(activeSection).search(searchInput.value);
  else renderTable();
}

// ── List view ─────────────────────────────────────────────────────────────
function showListView() {
  show(listView);
  hide(editView);
  show(document.getElementById('search-form'));
}

async function fetchFileList() {
  var outdated = Router.guard();
  var res = await apiFetch('/admin/api/configs/' + activeSection);
  if (!res) return;
  var data = await res.json();
  if (outdated()) return;
  files = data.files || [];
  renderTable();
}

function renderTable() {
  var query = searchInput.value.toLowerCase();
  var filtered = files.filter(function(f) { return f.toLowerCase().indexOf(query) > -1; });
  fileBody.innerHTML = '';
  filtered.forEach(function(name) {
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td><a href="' + fileUrl(name) + '">' + escHtml(name) + '</a></td>' +
      '<td class="actions">' +
        '<a class="btn btn-default btn-xs" href="' + fileUrl(name) + '">' +
          '<svg class="icon"><use href="#i-pencil"/></svg> Bearbeiten' +
        '</a>' +
        '<button class="btn btn-danger btn-xs">' +
          '<svg class="icon"><use href="#i-trash"/></svg> Löschen' +
        '</button>' +
      '</td>';
    tr.querySelector('button').addEventListener('click', function() { deleteFile(name); });
    fileBody.appendChild(tr);
  });
}

addBtn.addEventListener('click', function() {
  var name = prompt('Dateiname (ohne .yaml):');
  if (!name || !name.trim()) return;
  createFile(name.trim());
});

async function createFile(name) {
  var res = await apiFetch(
    '/admin/api/configs/' + activeSection + '/' + encodeURIComponent(name),
    { method: 'POST', body: '', headers: { 'Content-Type': 'text/plain' } }
  );
  if (!res) return;
  var data = await res.json();
  if (!res.ok) { alert(data.error); return; }
  await Router.go(fileUrl(name));
}

async function deleteFile(name) {
  if (!confirm('"' + name + '" wirklich löschen?')) return;
  var res = await apiFetch(
    '/admin/api/configs/' + activeSection + '/' + encodeURIComponent(name),
    { method: 'DELETE' }
  );
  if (!res) return;
  var data = await res.json();
  if (!res.ok) { alert(data.error); return; }
  if (activeSection === 'layers') await apiFetch('/admin/api/reload', { method: 'POST' });
  await fetchFileList();
}

// ── Edit view ─────────────────────────────────────────────────────────────
function showEditView() {
  hide(listView);
  show(editView);
  hide(document.getElementById('search-form'));
  hideAlerts();
}

async function openEdit(name) {
  var outdated = Router.guard();
  var res = await apiFetch('/admin/api/configs/' + activeSection + '/' + encodeURIComponent(name));
  if (!res) return;
  var data = await res.json();
  if (outdated()) return;
  if (data.error) {
    alert(name + ': ' + data.error);
    await Router.go(Router.path(activeSection), true);
    return;
  }

  activeFile = name;
  dirty = false;
  editTitle.textContent = name;
  setEditorContent(data.content);
  showEditView();
  editor.refresh();
}

backBtn.addEventListener('click', function() { Router.go(Router.path(activeSection)); });

// ── Editor ────────────────────────────────────────────────────────────────
function initEditor() {
  editor = CodeMirror(document.getElementById('editor-container'), {
    mode: 'yaml',
    lineNumbers: true,
    indentWithTabs: false,
    tabSize: 2,
    indentUnit: 2,
    value: ''
  });
  editor.on('change', function() {
    if (!loading) dirty = true;
  });
}

function setEditorContent(content) {
  loading = true;
  editor.setValue(content);
  editor.clearHistory();
  loading = false;
}

// ── Save ──────────────────────────────────────────────────────────────────
saveBtn.addEventListener('click', saveFile);

async function saveFile() {
  if (!activeFile) return;
  hideAlerts();
  saveBtn.disabled = true;
  saveLabel.textContent = 'Speichern…';

  var outdated = Router.guard();
  var section = activeSection;
  var content = editor.getValue();
  var res = await apiFetch(
    '/admin/api/configs/' + section + '/' + encodeURIComponent(activeFile),
    { method: 'PUT', body: content, headers: { 'Content-Type': 'text/plain' } }
  );
  saveBtn.disabled = false;
  saveLabel.textContent = 'Speichern';
  if (!res) return;

  var data = await res.json();
  if (!res.ok) {
    if (outdated()) return;
    errorMsg.textContent = data.error || 'Unbekannter Fehler';
    show(errorAlert);
    return;
  }

  if (section === 'layers') await apiFetch('/admin/api/reload', { method: 'POST' });
  // Another file may be open by now; its changes are not saved
  if (outdated()) return;

  dirty = false;
  successMsg.textContent = data.message;
  show(successAlert);
  setTimeout(function() { hide(successAlert); }, 4000);
  await fetchFileList();
}

// ── Keyboard shortcut ─────────────────────────────────────────────────────
document.addEventListener('keydown', function(e) {
  if ((e.ctrlKey || e.metaKey) && e.key === 's' && !editView.classList.contains('hidden')) {
    e.preventDefault();
    if (!saveBtn.disabled) saveFile();
  }
});

// ── Helpers ───────────────────────────────────────────────────────────────
function hideAlerts() {
  hide(errorAlert);
  hide(successAlert);
}

function escHtml(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

// ── Start ─────────────────────────────────────────────────────────────────
// Router.start() runs from admin_index.html once all admin scripts are loaded
initEditor();
