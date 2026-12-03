import test from 'node:test';
import assert from 'node:assert/strict';
import {clone, normalizeState, mergeChanges, safeUrl, searchText} from './model.mjs';
const d = (id, name=id) => ({id, name, type:'switch', x:100, y:200, ip:'10.10.0.1'});
const base = {devices:[d('a'),d('b')], connections:[{from:'a',to:'b'}]};
test('mantém metadados de cadastro e conexões no JSON', () => {
    const state=clone(base); Object.assign(state.devices[0],{location:'Bloco 1',mac:'00:11:22:33:44:55',patrimony:'123',ssid:'IFPR',vlans:'40',uplink:'SW 01 / 12',extra:'legado'});
    Object.assign(state.connections[0],{fromPort:'24',toPort:'1',medium:'Fibra',speed:'10 Gbps',vlans:'40'});
    assert.deepEqual(normalizeState(JSON.parse(JSON.stringify(state))),state);
});
test('banco vazio não inventa equipamento; arrays omitidos pelo Firebase são aceitos',()=>{
    assert.deepEqual(normalizeState(null),{devices:[],connections:[]});
    assert.deepEqual(normalizeState({devices:[d('a')]}),{devices:[d('a')],connections:[]});
});
test('duas pessoas alterando equipamentos distintos preservam ambas as alterações',()=>{
    const local=clone(base),remote=clone(base); local.devices[0].name='Local'; remote.devices[1].location='Sala remota';
    const merged=mergeChanges(base,local,remote); assert.equal(merged.devices[0].name,'Local'); assert.equal(merged.devices[1].location,'Sala remota');
});
test('conflito no mesmo item não sobrescreve a versão remota',()=>{
    const local=clone(base),remote=clone(base); local.devices[0].name='Local'; remote.devices[0].name='Remoto';
    assert.throws(()=>mergeChanges(base,local,remote),/Outro usuário/);
    assert.equal(remote.devices[0].name,'Remoto');
});
test('exclusão concorrente não recria silenciosamente dispositivo',()=>{
    const local=clone(base); local.devices[0].name='Local';
    assert.throws(()=>mergeChanges(base,local,{devices:[d('b')],connections:[]}),/Outro usuário/);
});
test('nova conexão concorrente impede exclusão que a deixaria órfã',()=>{
    const initial={devices:base.devices,connections:[]};
    assert.throws(()=>mergeChanges(initial,{devices:[d('b')],connections:[]},base),/Conexão inválida/);
});
test('importação inválida é recusada antes de gravar',()=>{
    for (const value of [{devices:{}}, {devices:[d('a'),d('a')]}, {devices:[{...d('a'),x:NaN}]}, {devices:[{...d('a'),id:'a\" onclick=\"x'}]}, {devices:[d('a')],connections:[{from:'a',to:'missing'}]}]) assert.throws(()=>normalizeState(value));
});
test('busca encontra patrimônio, MAC, localização e nomes com acentos',()=>{
    const text=searchText({...d('a','Administração'),location:'Bloco 2',mac:'aa:bb:cc',patrimony:'456'});
    for(const query of ['administracao','bloco 2','aa:bb:cc','456']) assert.ok(text.includes(query));
});
test('URLs de gerenciamento aceitam HTTP interno; scripts e fotos HTTP são recusados',()=>{
    assert.equal(safeUrl('http://10.10.0.1'),'http://10.10.0.1/'); assert.equal(safeUrl('javascript:alert(1)'),''); assert.equal(safeUrl('http://example.com/a.png',true),''); assert.equal(safeUrl('https://example.com/a.png',true),'https://example.com/a.png');
});
