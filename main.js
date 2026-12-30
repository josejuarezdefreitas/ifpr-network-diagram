import {iniciar} from './fisico.js?v=20261230-3'
// ===================================================================================
// ARQUIVO: main.js (Versão Melhorada com Autenticação)
// ===================================================================================

// --- IMPORTAÇÕES DO FIREBASE ---
import { initializeApp } from "https://www.gstatic.com/firebasejs/9.15.0/firebase-app.js";
import { getDatabase, ref, onValue, runTransaction, get } from "https://www.gstatic.com/firebasejs/9.15.0/firebase-database.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/9.15.0/firebase-auth.js";


// ===================================================================================
//           ATENÇÃO: COLE AQUI O SEU OBJETO `firebaseConfig`
// ===================================================================================
const firebaseConfig = {
		apiKey: "AIzaSyB86gSMm-DhX0J6iZaskJ9slGIrrlgSoAQ",
		authDomain: "ifpr-network-diagram.firebaseapp.com",
		projectId: "ifpr-network-diagram",
		storageBucket: "ifpr-network-diagram.firebasestorage.app",
		messagingSenderId: "60399535580",
		appId: "1:60399535580:web:d2a64c5fd1a527b747bb19",
		measurementId: "G-6Q55PQTFFF"
};

import { clone, equal, normalizeState, mergeChanges, safeUrl, searchText, connectionKey } from './model.mjs';

// --- INICIALIZAÇÃO DO FIREBASE ---
const app = initializeApp(firebaseConfig);
const database = getDatabase(app);
const auth = getAuth(app);
let physical = null, seatSaving = false
const diagramStateRef = ref(database, 'diagramState');

// --- ELEMENTOS DO DOM ---
const authOverlay = document.getElementById('auth-overlay');
const loginForm = document.getElementById('login-form');
const loginError = document.getElementById('login-error');
const mainContent = document.getElementById('main-content');
const userStatus = document.getElementById('user-status');
const userEmailEl = document.getElementById('user-email');
const logoutBtn = document.getElementById('btn-logout');
const diagram = document.getElementById('networkDiagram');
const canvas = document.getElementById('canvas');
const connectionsSvg = document.getElementById('connections-svg');
const svgNS = "http://www.w3.org/2000/svg";
const editModal = document.getElementById('edit-modal');
const editForm = document.getElementById('edit-form');
const customFieldsContainer = document.getElementById('modal-custom-fields');

// --- VARIÁVEIS GLOBAIS ---
let devices = [];
let connections = [];
let selectedDeviceIds = [];
let connectionStartId = null;
let scale = 1.0, panX = 0, panY = 0;
let isPanning = false, isSpacebarDown = false;
let currentlyEditingDeviceId = null;
let isAppInitialized = false;
let loaded = false, connected = false, editing = false, saving = false, busyInteraction = false;
let baseline = { devices: [], connections: [] }, remoteState = null, pending = null;
let unsubscribeState, unsubscribeConnection, loadTimer;
let undoStack = [], redoStack = [], editingConnection = null;
const $ = id => document.getElementById(id);
const currentState = () => clone({ devices, connections });
const canEdit = () => loaded && connected && editing && !saving && !pending && !!auth.currentUser;

function status(message, error = false) {
    $('sync-status').textContent = message;
    $('sync-status').classList.toggle('error', error);
}
function refreshControls() {
    $('btn-fisico').disabled=!loaded || !auth.currentUser || !physical?.catalog;
    document.body.classList.toggle('edit-mode', editing);
    document.querySelectorAll('.template-item, #btn-import, #btn-clear').forEach(el => el.disabled = !canEdit());
    $('btn-mode').disabled = !loaded || saving || !!pending;
    $('btn-mode').textContent = editing ? 'Concluir edição' : 'Editar mapa';
    $('btn-mode').setAttribute('aria-pressed', String(editing));
    $('mode-label').textContent = editing ? 'Modo de edição' : 'Modo de consulta';
    $('btn-export').disabled = !loaded && !pending;
    $('btn-undo').disabled = !canEdit() || !undoStack.length;
    $('btn-redo').disabled = !canEdit() || !redoStack.length;
    $('btn-retry-save').hidden = !pending || saving;
    $('btn-server').hidden = !pending || saving;
    $('btn-logout').disabled = saving || seatSaving;
    $('connection-status').textContent = connected ? '● Conectado' : '○ Sem conexão';
    $('connection-status').classList.toggle('offline', !connected);
}
function stopListening() {
    unsubscribeState?.(); unsubscribeConnection?.(); clearTimeout(loadTimer);
    unsubscribeState = unsubscribeConnection = null;
}
function loadState() {
    stopListening();
    status('Carregando mapa…');
    $('empty-message').textContent = 'Carregando equipamentos…';
    loadTimer = setTimeout(() => {
        if (!loaded) {
            status('Não foi possível carregar o mapa. Verifique a conexão ou a ativação do banco Firebase e tente novamente.', true);
            $('empty-message').textContent = 'Dados indisponíveis. Nenhum equipamento foi apagado pelo aplicativo.';
        }
    }, 15000);
    unsubscribeConnection = onValue(ref(database, '.info/connected'), snap => {
        connected = snap.val() === true;
        if ($('fisico').open) mostrarFisico(devices,physical,connected);
        if (loaded && !saving && !pending) status(connected ? 'Mapa sincronizado.' : 'Sem conexão. Edição pausada; os dados exibidos podem estar desatualizados.', !connected);
        refreshControls();
    });
    unsubscribeState = onValue(diagramStateRef, snap => {
        try {
            const raw = snap.val();
            const previous=physical;
            physical = raw?.physicalV1 || null;
            if(loaded && previous && physical && previous.health?.at!==physical.health?.at &&
                equal(previous.layout,physical.layout) && equal(previous.seats,physical.seats) &&
                equal(remoteState,normalizeState(raw)) && previous.catalog && physical.catalog){
                mostrarFisico?.health(physical.health);
                return;
            }
            remoteState = normalizeState(raw);
            if ($('fisico').open) mostrarFisico(devices,physical,connected);
            const firstLoad = !loaded;
            loaded = true; clearTimeout(loadTimer);
            if (!saving && !pending && !busyInteraction && !currentlyEditingDeviceId && !editingConnection) {
                applyRemote();
                if (firstLoad) { fitView(); offerDraft(); }
                if (!pending) status(connected ? 'Mapa sincronizado.' : 'Mapa carregado; aguardando conexão.');
            }
            refreshControls();
        } catch (error) {
            loaded = false; clearTimeout(loadTimer); status(`Falha ao ler o mapa: ${error.message} Os dados do servidor foram preservados.`, true); refreshControls();
        }
    }, error => {
        loaded = false; clearTimeout(loadTimer);
        status(`Falha ao carregar (${error.code || 'conexão'}). Verifique suas permissões e o banco Firebase.`, true);
        $('empty-message').textContent = 'Não foi possível acessar os dados. Tente carregar novamente.';
        refreshControls();
    });
}
function applyRemote() {
    if (!remoteState || saving || pending || busyInteraction || currentlyEditingDeviceId || editingConnection) return;
    if (!equal(baseline, remoteState)) { undoStack = []; redoStack = []; }
    baseline = clone(remoteState); devices = clone(baseline.devices); connections = clone(baseline.connections);
    selectedDeviceIds = selectedDeviceIds.filter(id => devices.some(d => d.id === id));
    render();
}
function draftKey() { return auth.currentUser ? `ifpr-diagram-draft-${auth.currentUser.uid}` : null; }
function preserveDraft() {
    try { const key = draftKey(); if (key) { if (pending) localStorage.setItem(key, JSON.stringify(pending)); else localStorage.removeItem(key); } }
    catch { status('A cópia local não pôde ser armazenada. Exporte o JSON antes de sair.', true); }
}
function offerDraft() {
    try {
        const raw = localStorage.getItem(draftKey()); if (!raw) return;
        const draft = JSON.parse(raw); draft.base = normalizeState(draft.base); draft.local = normalizeState(draft.local);
        if (confirm('Há uma edição não confirmada neste navegador. Recuperar a cópia local para exportar ou tentar salvar?')) {
            pending = draft; devices = clone(draft.local.devices); connections = clone(draft.local.connections);
            status('Cópia local recuperada. Exporte ou tente salvar; nenhuma gravação automática foi feita.', true); render();
        }
    } catch { status('Não foi possível recuperar a cópia local.', true); }
}
async function saveState({ history = true } = {}) {
    if (saving) return;
    if (!pending) {
        if (!loaded || !editing || !auth.currentUser) { applyRemote(); return; }
        const local = normalizeState(currentState());
        if (equal(local, baseline)) {
            if (remoteState && !equal(remoteState, baseline)) applyRemote();
            return;
        }
        if (history) { undoStack.push(clone(baseline)); undoStack = undoStack.slice(-30); redoStack = []; }
        pending = { base: clone(baseline), local };
        preserveDraft();
    }
    render();
    if (!connected) { status('Sem conexão. A edição está preservada nesta máquina. Reconecte e use Tentar salvar.', true); refreshControls(); return; }
    saving = true; refreshControls(); status('Salvando…');
    const draft = clone(pending), uid = auth.currentUser.uid;
    let conflict;
    const timer = setTimeout(() => status('Aguardando confirmação do servidor. Sua edição está preservada; você pode exportá-la.', true), 15000);
    try {
        // O callback pode rodar mais de uma vez. Não altera a interface nem o rascunho.
        const result = await runTransaction(diagramStateRef, raw => {
            if (auth.currentUser?.uid !== uid) return;
            try {
                const merged = mergeChanges(draft.base, draft.local, raw);
                conflict = null;
                return { ...(raw || {}), ...merged };
            } catch (error) { conflict = error; return; }
        }, { applyLocally: false });
        if (!result.committed) throw conflict || new Error('Gravação cancelada.');
        baseline = normalizeState(result.snapshot.val()); remoteState = clone(baseline);
        if (!equal(draft.local, baseline)) { undoStack = []; redoStack = []; }
        devices = clone(baseline.devices); connections = clone(baseline.connections);
        pending = null; preserveDraft();
        status(`Salvo às ${new Date().toLocaleTimeString('pt-BR')}.`);
    } catch (error) {
        status(`Não foi salvo: ${error.message} Sua cópia local foi preservada.`, true);
    } finally { clearTimeout(timer); saving = false; render(); }
}
function exportState() {
    if (!loaded && !pending) return;
    const blob = new Blob([JSON.stringify({ ...currentState(), exportedAt: new Date().toISOString(), schemaVersion: 1 }, null, 2)], {type:'application/json'});
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = `layout-rede-ifpr-${new Date().toISOString().replace(/[:.]/g, '-')}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function refreshFilters() {
    for (const [id, values, allLabel] of [
        ['filter-type', devices.map(d => d.type), 'Todos os tipos'],
        ['filter-location', devices.map(d => d.location || ''), 'Todos os locais']
    ]) {
        const select = $(id), selected = select.value; select.replaceChildren(new Option(allLabel, ''));
        for (const value of [...new Set(values)].filter(Boolean).sort((a,b) => a.localeCompare(b,'pt-BR'))) select.add(new Option(value, value));
        if ([...select.options].some(o => o.value === selected)) select.value = selected;
    }
}
function applyFilters() {
    const query = $('search').value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const matches = [];
    for (const device of devices) {
        const visible = (!query || searchText(device).includes(query)) && (!$('filter-type').value || device.type === $('filter-type').value) && (!$('filter-location').value || device.location === $('filter-location').value);
        const el = document.getElementById(device.id); if (el) el.hidden = !visible;
        if (visible) matches.push(device);
    }
    $('device-count').textContent = `${matches.length} de ${devices.length} equipamentos · ${connections.length} conexões`;
    const results = $('search-results'); results.replaceChildren();
    results.hidden = !query;
    if (query) {
        if (!matches.length) results.textContent = 'Nenhum equipamento encontrado.';
        for (const d of matches.slice(0, 50)) {
            const button = document.createElement('button'); button.type = 'button'; button.textContent = `${d.name} · ${d.ip || 'sem IP'}${d.location ? ' · ' + d.location : ''}`;
            button.addEventListener('click', () => focusDevice(d.id)); results.append(button);
        }
    }
    if (loaded) $('empty-message').textContent = !devices.length ? 'Nenhum equipamento cadastrado. Ative Editar mapa para começar ou importar um JSON.' : 'Nenhum equipamento corresponde aos filtros.';
    $('empty-message').hidden = matches.length > 0;
    updateAllConnections();
}
function focusDevice(id) {
    const d = devices.find(d => d.id === id); if (!d) return;
    const el = document.getElementById(id); scale = 1;
    panX = diagram.clientWidth / 2 - d.x - el.offsetWidth / 2;
    panY = diagram.clientHeight / 2 - d.y - el.offsetHeight / 2;
    selectedDeviceIds = [id]; applyViewTransform(); updateSelectionVisuals(); el.focus({preventScroll:true});
}
async function saveSeat(key, before, xy, layout=false) {
    const user = auth.currentUser;
    if (!user || !connected || !loaded || pending || saving || seatSaving) throw Error('Conecte-se e conclua as alterações pendentes antes de posicionar.');
    const path = ref(database,layout?'diagramState/physicalV1/layout':'diagramState/physicalV1/seats/'+key);
    const revision = crypto.randomUUID();
    seatSaving = true;
    refreshControls();
    try {
        const result = await runTransaction(path, current => {
            if (auth.currentUser?.uid !== user.uid || !equal(current,before)) return;
            if(layout)return {...xy,revision};
            return xy ? {x:xy[0],y:xy[1],revision} : null;
        }, {applyLocally:false});
        if (!result.committed) throw Error('Outra sessão alterou o mapa. Confira os dados atuais e tente novamente.');
    } finally { seatSaving=false;refreshControls(); }
}
let mostrarFisico
function setupToolbar() {
    mostrarFisico=iniciar($('fisico'),id=>{$('btn-filters-clear').click();focusDevice(id)},saveSeat)
    $('btn-fisico').onclick=()=>{if(loaded&&auth.currentUser){mostrarFisico(devices,physical,connected);$('fisico').showModal()}}

    $('btn-mode').addEventListener('click', () => { editing = !editing; cancelConnectionMode(); refreshControls(); });
    $('btn-reload').addEventListener('click', () => { if (!saving) loadState(); });
    $('btn-retry-save').addEventListener('click', () => saveState({history:false}));
    $('btn-server').addEventListener('click', async () => {
        if (saving || !connected || !confirm('Descartar a edição local e carregar a versão do servidor? Exporte o JSON antes se quiser guardar sua cópia.')) return;
        try {
            const snapshot = await get(diagramStateRef);
            physical=snapshot.val()?.physicalV1 || null;remoteState = normalizeState(snapshot.val());
            pending = null; preserveDraft(); undoStack=[]; redoStack=[]; applyRemote(); status('Versão do servidor carregada.');
        } catch (error) { status(`Não foi possível carregar: ${error.message}. Sua edição local foi preservada.`, true); }
    });
    for (const [id, source, target] of [['btn-undo', () => undoStack, () => redoStack], ['btn-redo', () => redoStack, () => undoStack]]) {
        $(id).addEventListener('click', () => {
            if (!canEdit() || !source().length) return;
            target().push(currentState()); const state = source().pop(); devices=state.devices; connections=state.connections; saveState({history:false});
        });
    }
    $('btn-fullscreen').addEventListener('click', async () => {
        try { if (document.fullscreenElement) await document.exitFullscreen(); else await mainContent.requestFullscreen(); }
        catch { status('Tela cheia não está disponível neste navegador.', true); }
    });
    $('search').addEventListener('input', applyFilters);
    $('search').addEventListener('keydown', e => { if (e.key === 'Enter') { const first=$('search-results').querySelector('button'); first?.click(); } });
    for (const id of ['filter-type','filter-location']) $(id).addEventListener('change', () => { applyFilters(); fitView(); });
    $('btn-filters-clear').addEventListener('click', () => { $('search').value=''; $('filter-type').value=''; $('filter-location').value=''; applyFilters(); fitView(); });
    $('link-cancel').addEventListener('click', closeConnection);
    $('link-form').addEventListener('submit', e => {
        e.preventDefault(); if (!canEdit() || !editingConnection) return;
        for (const field of ['fromPort','toPort','medium','speed','vlans']) editingConnection[field] = $('link-'+field).value.trim();
        editingConnection = null; $('connection-modal').hidden=true; saveState();
    });
    $('link-delete').addEventListener('click', () => {
        if (!canEdit() || !editingConnection || !confirm('Excluir esta conexão? Você poderá desfazer nesta sessão.')) return;
        const key = connectionKey(editingConnection); connections=connections.filter(c => connectionKey(c)!==key);
        editingConnection=null; $('connection-modal').hidden=true; saveState();
    });
    $('btn-link-list').addEventListener('click', () => {
        const list = $('link-list'); list.hidden=!list.hidden; list.replaceChildren();
        for (const c of connections) {
            const b=document.createElement('button'); b.type='button';
            b.textContent = `${devices.find(d=>d.id===c.from)?.name} → ${devices.find(d=>d.id===c.to)?.name}`;
            b.addEventListener('click',()=>openConnection(c)); list.append(b);
        }
        if (!connections.length) list.textContent='Nenhuma conexão cadastrada.';
    });
    window.addEventListener('beforeunload', e => { if (saving || pending) { e.preventDefault(); e.returnValue=''; } });
    window.addEventListener('blur', () => { isSpacebarDown=false; diagram.classList.remove('panning'); });
    refreshControls();
}
function openConnection(conn) {
    editingConnection = conn;
    $('link-title').textContent = `${devices.find(d=>d.id===conn.from)?.name} → ${devices.find(d=>d.id===conn.to)?.name}`;
    for (const field of ['fromPort','toPort','medium','speed','vlans']) { const el=$('link-'+field); el.value=conn[field]||''; el.disabled=!canEdit(); }
    $('link-save').hidden=!canEdit(); $('link-delete').hidden=!canEdit(); $('connection-modal').hidden=false; $('link-fromPort').focus();
}
function closeConnection() { editingConnection=null; $('connection-modal').hidden=true; applyRemote(); }

const deviceIcons = {
    router: '📡', switch: '🔀', server: '🖥️', firewall: '🔥',
    endpoint: '💻', opnsense: '🛡️', printer: '🖨️', printer3d: '🧊',
    nvr: '📹', camera: '📷', tv: '📺', ap: '📶'
};


// ===================================================================================
// --- SEÇÃO DE AUTENTICAÇÃO ---
// ===================================================================================

onAuthStateChanged(auth, user => {
    if (user) {
        authOverlay.style.display = 'none';
        mainContent.style.display = 'block';
        userEmailEl.textContent = user.email;
        userStatus.style.display = 'block';
        if (!isAppInitialized) {
            startDiagramApp();
        }
    } else {
        physical=null;mostrarFisico?.reset();$('fisico').close();authOverlay.style.display = 'flex';
        mainContent.style.display = 'none';
        userStatus.style.display = 'none';
        isAppInitialized = false;
        stopListening(); devices = []; connections = []; baseline = {devices: [], connections: []}; remoteState = null; pending = null; loaded = false; connected = false; editing = false; undoStack = []; redoStack = []; closeEditModal(); closeConnection(); render(); refreshControls();
    }
});

loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value;
    const password = document.getElementById('login-password').value;
    loginError.textContent = '';
    try {
        await signInWithEmailAndPassword(auth, email, password);
    } catch (error) {
        loginError.textContent = "E-mail ou senha inválidos.";
    }
});

logoutBtn.addEventListener('click', async () => {
    try {
        await signOut(auth);
    } catch (error) {
        console.error("Erro no logout:", error);
    }
});

// ===================================================================================
// --- LÓGICA PRINCIPAL DO DIAGRAMA ---
// ===================================================================================

function startDiagramApp() {
    loadState();
    applyViewTransform();
    setupEventListeners();
    isAppInitialized = true;
}

function setupEventListeners() {
    if (diagram.dataset.listenersAttached === 'true') return;

    diagram.addEventListener('mousedown', handleDiagramMouseDown);
    diagram.addEventListener('wheel', e => {
        e.preventDefault();
        const rect = diagram.getBoundingClientRect();
        zoom(-e.deltaY * 0.001, e.clientX - rect.left, e.clientY - rect.top);
    });

    document.addEventListener('keydown', (e) => {
        if ($('fisico').open) return;
        const activeEl = document.activeElement.closest('input, textarea, select, [contenteditable=true], [role=dialog]') ? 'INPUT' : '';
        if (e.code === 'Space' && !isSpacebarDown && activeEl !== 'INPUT') {
            e.preventDefault(); isSpacebarDown = true;
            if (!isPanning) diagram.classList.add('panning');
        }
        if ((e.key === 'Delete' || e.key === 'Backspace') && activeEl !== 'INPUT') {
            e.preventDefault(); deleteSelectedDevices();
        }
        if (e.key === 'Escape') {
            selectedDeviceIds = [];
            cancelConnectionMode();
            closeEditModal();
            closeConnection();
            updateSelectionVisuals();
        }
    });
    document.addEventListener('keyup', (e) => {
        if (e.code === 'Space') {
            isSpacebarDown = false;
            if (!isPanning) diagram.classList.remove('panning');
        }
    });

    document.getElementById('zoom-in').addEventListener('click', () => zoom(0.15, diagram.clientWidth / 2, diagram.clientHeight / 2));
    document.getElementById('zoom-out').addEventListener('click', () => zoom(-0.15, diagram.clientWidth / 2, diagram.clientHeight / 2));
    document.getElementById('zoom-reset').addEventListener('click', resetView);
    document.getElementById('zoom-fit').addEventListener('click', fitView);

    document.getElementById('btn-clear').addEventListener('click', () => {
        if (canEdit() && confirm('Limpar todo o diagrama? Uma cópia será baixada antes. Você também poderá desfazer nesta sessão.')) {
            exportState();
            devices = [];
            connections = [];
            selectedDeviceIds = [];
            saveState();
        }
    });

    document.getElementById('btn-export').addEventListener('click', exportState);

    const importFileEl = document.getElementById('import-file');
    document.getElementById('btn-import').addEventListener('click', () => importFileEl.click());
    importFileEl.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file || !canEdit()) return;
        if (file.size > 5_000_000) { alert('O arquivo deve ter até 5 MB.'); return; }
        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const raw = JSON.parse(event.target.result);
                if (!raw || !Array.isArray(raw.devices) || !Array.isArray(raw.connections)) throw new Error('Use um arquivo exportado pelo mapa.');
                const importedState = normalizeState(raw);
                if (!canEdit() || !confirm(`Substituir o mapa por ${importedState.devices.length} equipamentos? Uma cópia do mapa atual será baixada.`)) return;
                exportState();
                devices = importedState.devices;
                connections = importedState.connections;
                selectedDeviceIds = [];
                saveState();
                fitView();
            } catch (error) {
                alert('Erro ao ler o arquivo: ' + error.message);
            }
        };
        reader.readAsText(file);
        importFileEl.value = '';
    });

    document.getElementById('add-router').addEventListener('click', () => addDevice('router'));
    document.getElementById('add-switch').addEventListener('click', () => addDevice('switch'));
    document.getElementById('add-server').addEventListener('click', () => addDevice('server'));
    document.getElementById('add-firewall').addEventListener('click', () => addDevice('firewall'));
    document.getElementById('add-endpoint').addEventListener('click', () => addDevice('endpoint'));
    document.getElementById('add-printer').addEventListener('click', () => addDevice('printer'));
    document.getElementById('add-printer3d').addEventListener('click', () => addDevice('printer3d'));
    document.getElementById('add-nvr').addEventListener('click', () => addDevice('nvr'));
    document.getElementById('add-camera').addEventListener('click', () => addDevice('camera'));
    document.getElementById('add-tv').addEventListener('click', () => addDevice('tv'));
    document.getElementById('add-custom').addEventListener('click', addCustomDevice);

    setupToolbar();
    document.getElementById('add-ap').addEventListener('click', () => addDevice('ap'));
    editForm.addEventListener('submit', handleFormSubmit);
    document.getElementById('modal-cancel').addEventListener('click', closeEditModal);
    editModal.addEventListener('click', (e) => {
        if (e.target === editModal) {
            closeEditModal();
        }
    });

    diagram.dataset.listenersAttached = 'true';
}

function render() {
    if($('fisico').open)mostrarFisico(devices,physical,connected);
    if (!canvas || !connectionsSvg) return;
    canvas.querySelectorAll('.network-device').forEach(el => el.remove());
    (devices || []).forEach(device => {
        const deviceEl = createDeviceElement(device);
        addDeviceEvents(deviceEl);
        canvas.appendChild(deviceEl);
    });
    updateAllConnections();
    updateSelectionVisuals();
    refreshFilters();
    applyFilters();
    refreshControls();
}

function createDeviceElement(device) {
    const deviceEl = document.createElement('div');
    const typeClass = device.isCustom ? 'custom-device' : device.type.replace(/[^a-z0-9_-]/gi, '-');
    deviceEl.className = `network-device ${typeClass}`;
    deviceEl.id = device.id;
    deviceEl.style.left = `${device.x}px`;
    deviceEl.style.top = `${device.y}px`;
    if (device.isCustom && device.customColor) {
        deviceEl.style.borderColor = device.customColor;
    }
    const icon = device.isCustom ? device.customIcon : (deviceIcons[device.type] || '❓');
    deviceEl.setAttribute('role', 'button');
    deviceEl.tabIndex = 0;
    deviceEl.setAttribute('aria-label', `${device.name}, ${device.ip || 'sem IP'}`);
    const iconEl = document.createElement('div'); iconEl.className = 'device-icon'; iconEl.textContent = icon;
    deviceEl.append(iconEl);
    if (safeUrl(device.photoUrl, true)) {
        const img = document.createElement('img'); img.src = safeUrl(device.photoUrl, true); img.className = 'device-photo'; img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('load', () => { iconEl.hidden = true; updateAllConnections(); });
        img.addEventListener('error', () => { img.hidden = true; iconEl.hidden = false; });
        deviceEl.prepend(img);
    }
    if (safeUrl(device.websiteUrl)) {
        const link = document.createElement('a'); link.href = safeUrl(device.websiteUrl); link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.className = 'device-website-link'; link.textContent = '🔗'; link.title = 'Abrir gerenciamento';
        link.addEventListener('mousedown', e => e.stopPropagation()); link.addEventListener('click', e => e.stopPropagation()); deviceEl.append(link);
    }
    for (const [className, value] of [['device-name', device.name], ['device-ip', device.ip || 'IP não informado'], ['device-info', device.location || device.info || ''], ['device-group', device.location ? device.info : '']]) {
        if (!value) continue;
        const el = document.createElement('div'); el.className = className; el.textContent = value; deviceEl.append(el);
    }
    if (device.isCustom && device.customColor) deviceEl.querySelector('.device-name').style.color = device.customColor;
    return deviceEl;
}

function addDevice(type, isCustom = false, customProps = {}) {
    if (!canEdit()) return;
    const diagramRect = diagram.getBoundingClientRect();
    const centerXInView = (diagramRect.width / 2) - panX;
    const centerYInView = (diagramRect.height / 2) - panY;
    const newDevice = {
        id: `device-${crypto.randomUUID()}`, type, x: (centerXInView / scale) - 80, y: (centerYInView / scale) - 60, name: type.charAt(0).toUpperCase() + type.slice(1), ip: '', info: '', location: '', mac: '', patrimony: '', ssid: '', vlans: '', uplink: '', photoUrl: '', websiteUrl: '', isCustom, ...customProps
    };
    if (!devices) devices = [];
    devices.push(newDevice);
    saveState();
}

function addCustomDevice() {
    if (!canEdit()) return;
    const typeName = prompt("Nome do novo tipo de equipamento?", "Access Point");
    if (!typeName) return;
    const icon = prompt("Ícone para este tipo (ex: 📶):", "✨");
    if (!icon) return;
    const color = prompt("Cor para a borda (hex):", "#00bcd4");
    if (!color) return;
    addDevice(typeName, true, { customIcon: icon, customColor: color });
}

function openEditModal(deviceId) {
    const device = devices.find(d => d.id === deviceId);
    if (!device) return;
    currentlyEditingDeviceId = deviceId;
    document.getElementById('modal-title').textContent = `Editar ${device.name}`;
    document.getElementById('modal-name').value = device.name;
    document.getElementById('modal-ip').value = device.ip;
    document.getElementById('modal-info').value = device.info;
    for (const field of ['location', 'mac', 'patrimony', 'ssid', 'vlans', 'uplink']) document.getElementById('modal-' + field).value = device[field] || '';
    document.getElementById('modal-photo').value = device.photoUrl || '';
    document.getElementById('modal-website').value = device.websiteUrl || '';
    if (device.isCustom) {
        customFieldsContainer.style.display = 'block';
        document.getElementById('modal-custom-icon').value = device.customIcon || '';
        document.getElementById('modal-custom-color').value = device.customColor || '#000000';
    } else {
        customFieldsContainer.style.display = 'none';
    }
    editModal.style.display = 'flex';
    editForm.querySelectorAll('input').forEach(el => el.readOnly = !canEdit());
    document.getElementById('modal-save').hidden = !canEdit();
    document.getElementById('modal-title').textContent = `${canEdit() ? 'Editar' : 'Consultar'} ${device.name}`;
    document.getElementById('modal-name').focus();
}

function closeEditModal() {
    currentlyEditingDeviceId = null;
    editModal.style.display = 'none';
    applyRemote();
}

function handleFormSubmit(e) {
    e.preventDefault();
    if (!currentlyEditingDeviceId || !canEdit()) return;
    const device = devices.find(d => d.id === currentlyEditingDeviceId);
    if (!device) return;
    for (const field of ['location', 'mac', 'patrimony', 'ssid', 'vlans', 'uplink']) device[field] = document.getElementById('modal-' + field).value.trim();
    device.name = document.getElementById('modal-name').value;
    device.ip = document.getElementById('modal-ip').value;
    device.info = document.getElementById('modal-info').value;
    device.photoUrl = document.getElementById('modal-photo').value.trim();
    device.websiteUrl = document.getElementById('modal-website').value.trim();
    if (device.isCustom) {
        device.customIcon = document.getElementById('modal-custom-icon').value;
        device.customColor = document.getElementById('modal-custom-color').value;
    }
    currentlyEditingDeviceId = null; editModal.style.display = 'none';
    saveState();
}

function applyViewTransform() {
    if (canvas) canvas.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
    if (document.getElementById('zoom-level')) document.getElementById('zoom-level').textContent = `${Math.round(scale * 100)}%`;
}

function zoom(delta, mouseX, mouseY) {
    const oldScale = scale;
    scale = Math.max(0.05, Math.min(2, scale * (1 + delta)));
    if (oldScale === scale) return;
    panX = mouseX - (mouseX - panX) * (scale / oldScale);
    panY = mouseY - (mouseY - panY) * (scale / oldScale);
    applyViewTransform();
}

function resetView() {
    scale = 1.0;
    panX = 0;
    panY = 0;
    applyViewTransform();
}

function fitView() {
    const visibleDevices = devices.filter(d => !document.getElementById(d.id)?.hidden);
    if (!diagram || visibleDevices.length === 0) { resetView(); return; }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    visibleDevices.forEach(d => {
        minX = Math.min(minX, d.x); minY = Math.min(minY, d.y);
        const el = document.getElementById(d.id);
        maxX = Math.max(maxX, d.x + (el?.offsetWidth || 160)); maxY = Math.max(maxY, d.y + (el?.offsetHeight || 120));
    });
    const contentWidth = maxX - minX; const contentHeight = maxY - minY;
    if (contentWidth <= 0 || contentHeight <= 0) { resetView(); return; }
    const viewWidth = diagram.clientWidth; const viewHeight = diagram.clientHeight;
    scale = Math.max(0.05, Math.min(1.4, Math.min(viewWidth / contentWidth, viewHeight / contentHeight) * 0.9));
    panX = (viewWidth - (contentWidth * scale)) / 2 - (minX * scale);
    panY = (viewHeight - (contentHeight * scale)) / 2 - (minY * scale);
    applyViewTransform();
}

function updateSelectionVisuals() {
    canvas.querySelectorAll('.network-device').forEach(el => {
        el.classList.toggle('selected', selectedDeviceIds.includes(el.id));
        el.classList.toggle('connection-start', connectionStartId === el.id);
    });
}

function deleteSelectedDevices() {
    if (!canEdit() || selectedDeviceIds.length === 0) return;
    if (!confirm(`Excluir ${selectedDeviceIds.length} equipamento(s) e suas conexões? Você poderá desfazer nesta sessão.`)) return;
    devices = devices.filter(d => !selectedDeviceIds.includes(d.id));
    connections = connections.filter(c => !selectedDeviceIds.includes(c.from) && !selectedDeviceIds.includes(c.to));
    selectedDeviceIds = [];
    saveState();
}

function startConnection(id) {
    connectionStartId = id;
    diagram.classList.add('connecting');
    updateSelectionVisuals();
}

function finishConnection(endId) {
    if (connectionStartId && connectionStartId !== endId) {
        const exists = connections.some(c => (c.from === connectionStartId && c.to === endId) || (c.from === endId && c.to === connectionStartId));
        if (!exists) {
            if (!connections) connections = [];
            connections.push({ from: connectionStartId, to: endId });
            saveState();
        }
    }
    cancelConnectionMode();
}

function cancelConnectionMode() {
    connectionStartId = null;
    if (diagram) diagram.classList.remove('connecting');
    updateSelectionVisuals();
}

function updateConnectionsForDevice() { updateAllConnections(); }

function updateAllConnections() {
    connectionsSvg.replaceChildren();
    connections.forEach(conn => {
        const fromEl = document.getElementById(conn.from), toEl = document.getElementById(conn.to);
        if (!fromEl || !toEl || fromEl.hidden || toEl.hidden) return;
        const center = el => ({ x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2 });
        const start = center(fromEl), end = center(toEl);
        const group = document.createElementNS(svgNS, 'g');
        const line = document.createElementNS(svgNS, 'line');
        for (const [k,v] of Object.entries({x1:start.x,y1:start.y,x2:end.x,y2:end.y})) line.setAttribute(k,v);
        line.setAttribute('class', `connection-line ${conn.medium === 'Fibra' ? 'fiber' : ''}`);
        group.append(line);
        const hit = line.cloneNode(); hit.setAttribute('class','connection-hit'); group.append(hit);
        const title = document.createElementNS(svgNS, 'title');
        title.textContent = `${fromEl.querySelector('.device-name').textContent} → ${toEl.querySelector('.device-name').textContent}. Clique para consultar a conexão.`; group.append(title);
        const label = [conn.fromPort && `P${conn.fromPort}`, conn.toPort && `P${conn.toPort}`, conn.speed, conn.medium, conn.vlans && `VLAN ${conn.vlans}`].filter(Boolean).join(' · ');
        if (label) {
            const text = document.createElementNS(svgNS, 'text'); text.setAttribute('x',(start.x+end.x)/2); text.setAttribute('y',(start.y+end.y)/2-8); text.setAttribute('class','connection-label'); text.textContent=label; group.append(text);
        }
        group.addEventListener('mousedown', e => e.stopPropagation());
        group.addEventListener('click', () => openConnection(conn));
        connectionsSvg.append(group);
    });
}

function addDeviceEvents(deviceEl) {
    deviceEl.addEventListener('mousedown', handleDeviceMouseDown);
    deviceEl.addEventListener('keydown', e => { if (e.key === 'Enter') { e.stopPropagation(); openEditModal(deviceEl.id); } });
    deviceEl.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        openEditModal(e.currentTarget.id);
    });
}

function handleDiagramMouseDown(e) {
    if (isSpacebarDown || e.button === 1) {
        isPanning = true;
        diagram.classList.add('panning');
        let lastX = e.clientX, lastY = e.clientY;
        function onPanMove(moveEvent) {
            panX += moveEvent.clientX - lastX; panY += moveEvent.clientY - lastY;
            lastX = moveEvent.clientX; lastY = moveEvent.clientY;
            applyViewTransform();
        }
        function onPanEnd() {
            isPanning = false;
            diagram.classList.remove('panning');
            document.removeEventListener('mousemove', onPanMove);
            document.removeEventListener('mouseup', onPanEnd);
        }
        document.addEventListener('mousemove', onPanMove);
        document.addEventListener('mouseup', onPanEnd);
    } else if (e.target === canvas || e.target === diagram) {
        selectedDeviceIds = [];
        cancelConnectionMode();
        updateSelectionVisuals();
    }
}

function handleDeviceMouseDown(e) {
    e.stopPropagation();
    if (e.button !== 0) return;
    const deviceId = e.currentTarget.id;
    if (!canEdit()) { selectedDeviceIds = [deviceId]; updateSelectionVisuals(); return; }
    if (e.shiftKey) { connectionStartId ? finishConnection(deviceId) : startConnection(deviceId); return; }
    cancelConnectionMode();
    if (e.ctrlKey || e.metaKey) {
        selectedDeviceIds.includes(deviceId) ? selectedDeviceIds = selectedDeviceIds.filter(id => id !== deviceId) : selectedDeviceIds.push(deviceId);
    } else if (!selectedDeviceIds.includes(deviceId)) {
        selectedDeviceIds = [deviceId];
    }
    updateSelectionVisuals();
    busyInteraction = true;
    let dragOffsets = new Map();
    selectedDeviceIds.forEach(id => {
        const dev = devices.find(d => d.id === id);
        dragOffsets.set(id, { x: dev.x, y: dev.y });
    });
    const dragStartX = e.clientX; const dragStartY = e.clientY;
    function onDeviceDrag(dragEvent) {
        const deltaX = (dragEvent.clientX - dragStartX) / scale;
        const deltaY = (dragEvent.clientY - dragStartY) / scale;
        selectedDeviceIds.forEach(id => {
            const device = devices.find(d => d.id === id);
            const deviceEl = document.getElementById(id);
            const offset = dragOffsets.get(id);
            device.x = offset.x + deltaX;
            device.y = offset.y + deltaY;
            deviceEl.style.left = `${device.x}px`;
            deviceEl.style.top = `${device.y}px`;
            updateConnectionsForDevice(id);
        });
    }
    function onDeviceDragEnd() {
        document.removeEventListener('mousemove', onDeviceDrag);
        document.removeEventListener('mouseup', onDeviceDragEnd);
        busyInteraction = false;
        saveState();
    }
    document.addEventListener('mousemove', onDeviceDrag);
    document.addEventListener('mouseup', onDeviceDragEnd);
}
