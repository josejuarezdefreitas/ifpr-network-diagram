// Modelo compatível com os arquivos JSON e arrays já usados pelo diagrama.
export const clone = value => JSON.parse(JSON.stringify(value));
const stable = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
export const equal = (a, b) => stable(a) === stable(b);
export const connectionKey = c => JSON.stringify([c.from, c.to].sort());
export function normalizeState(raw) {
    if (raw == null) return { devices: [], connections: [] };
    if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Estrutura do mapa inválida.');
    const list = (v, name) => {
        if (v == null) return [];
        if (!Array.isArray(v)) throw new Error(`${name} deve ser uma lista.`);
        return v.filter(x => x != null);
    };
    const devices = list(raw.devices, 'Dispositivos');
    const ids = new Set();
    for (const d of devices) {
        if (!d || typeof d.id !== 'string' || !/^[\p{L}\p{N}_-]+$/u.test(d.id) || /^(canvas|connections-svg|networkDiagram|main-content|auth-overlay|edit-modal|connection-modal|search|search-results|link-list|sync-status|connection-status|device-count|mode-label|user-status|user-email|empty-message|login-form|edit-form|link-form|import-file|zoom-level)$/.test(d.id) || /^(btn-|modal-|link-|filter-|zoom-|add-|login-)/.test(d.id) || ids.has(d.id)) throw new Error('Equipamento com identificador inválido ou repetido.');
        if (typeof d.name !== 'string' || typeof d.type !== 'string' || !Number.isFinite(d.x) || !Number.isFinite(d.y)) throw new Error('Equipamento sem nome, tipo ou posição válida.');
        for (const field of ['ip', 'info', 'photoUrl', 'websiteUrl', 'location', 'mac', 'patrimony', 'ssid', 'vlans', 'uplink', 'customIcon', 'customColor']) {
            if (d[field] != null && typeof d[field] !== 'string') throw new Error(`Campo ${field} inválido.`);
        }
        ids.add(d.id);
    }
    const connections = list(raw.connections, 'Conexões');
    const keys = new Set();
    for (const c of connections) {
        if (!c || !ids.has(c.from) || !ids.has(c.to) || c.from === c.to || keys.has(connectionKey(c))) throw new Error('Conexão inválida, repetida ou sem equipamento.');
        for (const field of ['fromPort', 'toPort', 'medium', 'speed', 'vlans']) if (c[field] != null && typeof c[field] !== 'string') throw new Error(`Campo ${field} da conexão inválido.`);
        keys.add(connectionKey(c));
    }
    return clone({ devices, connections });
}
// Aplica somente as alterações locais. Uma alteração concorrente no mesmo item
// interrompe a gravação; alterações em equipamentos diferentes são preservadas.
export function mergeChanges(base, local, remoteRaw) {
    const remote = normalizeState(remoteRaw);
    const mergeList = (before, after, current, key) => {
        const b = new Map(before.map(x => [key(x), x]));
        const a = new Map(after.map(x => [key(x), x]));
        const r = new Map(current.map(x => [key(x), x]));
        for (const id of new Set([...b.keys(), ...a.keys()])) {
            if (equal(b.get(id), a.get(id))) continue;
            if (!equal(r.get(id), b.get(id)) && !equal(r.get(id), a.get(id))) throw new Error('Outro usuário alterou o mesmo item. Exporte sua cópia antes de carregar a versão do servidor.');
            if (a.has(id)) r.set(id, a.get(id)); else r.delete(id);
        }
        return [...r.values()];
    };
    return normalizeState({
        devices: mergeList(base.devices, local.devices, remote.devices, d => d.id),
        connections: mergeList(base.connections, local.connections, remote.connections, connectionKey)
    });
}
export function safeUrl(value, image = false) {
    try {
        const url = new URL(value);
        return (image ? ['https:'] : ['https:', 'http:']).includes(url.protocol) ? url.href : '';
    } catch { return ''; }
}
export const searchText = d => [d.name, d.ip, d.mac, d.patrimony, d.location, d.info, d.ssid, d.vlans, d.uplink].filter(Boolean).join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
