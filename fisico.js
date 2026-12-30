let rooms=[],index=new Map()
const floors={3:['Administrativo · Térreo',2680,2340],1:['Administrativo · Superior',2800,2340],5:['Didático · Planta 01',2840,1600],4:['Didático · Alternativa 01b',2840,1600],2:['Campus · Implantação',1600,1660]}
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()
export function sala(d){
 const n=norm(d.location)
 return index.get(n)||index.get(n.replace(/^sl /,'sala da '))
}
export function iniciar(root,go,saveSeat){
 const $=s=>root.querySelector(s)
 const floor=$('select'),area=$('.planta'),list=$('.records'),picker=$('.room'),search=$('input')
 let all=[],chosen=0,zoom=1
 for(const n of [3,1,5,4,2])floor.add(new Option(floors[n][0],n))
 const datalist=document.createElement('datalist')
 datalist.id='modal-salas'

 document.getElementById('modal-location').setAttribute('list',datalist.id)
 root.append(datalist)
 let editing=false,active=null
 const mode=document.createElement('button')
 mode.className='seatmode'
 $('.back').before(mode)
 root.addEventListener('keydown',e=>e.stopPropagation())
 let seats={},images={},connected=false,busy=false,expected=null,selectedKey=null,notice=''
 const key=d=>'p'+floor.value+'_s'+sala(d)?.slot+'_'+d.id
 const status=$('.seatStatus')
 function point(d){
 const p=seats[key(d)]
 if(p&&[p.x,p.y].every(v=>Number.isFinite(v)&&v>=0&&v<=1))return [p.x,p.y]
 }
 function choose(d){
 active=d.id;selectedKey=key(d);expected=seats[selectedKey]??null
 notice='';status.classList.remove('error');draw()
 }
 async function save(d,xy){
 if(!editing||busy||sala(d)?.slot!==chosen||!connected)return
 const k=key(d)
 if(xy&&(selectedKey!==k||!xy.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))return
 const before=xy?expected:(seats[k]??null)
 busy=true;active=null;notice='Aguardando confirmação do Firebase…';draw()
 try{
 await saveSeat(k,before,xy)
 notice=(xy?'Posição salva':'Posição removida')+' no Firebase · '+d.name
 status.classList.remove('error')
 }catch(err){
 notice=err.code?'Falha de gravação no Firebase. Confira o acesso e tente novamente.':err.message
 status.classList.add('error')
 }finally{busy=false;if(root.open)draw()}
 }
 mode.onclick=()=>{editing=!editing;active=null;draw()}
 area.onclick=e=>{
 if(!editing||!active||e.target.closest('button'))return
 const d=all.find(o=>o.id===active&&sala(o)?.slot===chosen)
 if(!d)return
 const box=area.getBoundingClientRect()
 save(d,[(e.clientX-box.left)/box.width,(e.clientY-box.top)/box.height])
 }
 function select(i){
 active=null
 chosen=i
 if(i>=0&&!(+floor.value===4&&rooms[i].alt))floor.value=rooms[i].plan
 draw()
 }
 function draw(){
 const n=+floor.value,[title,w,h]=floors[n]
 const visible=rooms.filter(r=>n===4?r.alt:r.plan===n)
 const counts=new Map()
 for(const d of all){const k=sala(d)?.slot??-1;counts.set(k,(counts.get(k)||0)+1)}
 picker.replaceChildren(new Option('Todas as salas','-2'),new Option('Sem sala vinculada ('+(counts.get(-1)||0)+')','-1'))
 for(const r of rooms)picker.add(new Option(r.name+' ('+(counts.get(r.slot)||0)+')',r.slot))
 picker.value=chosen
 area.style.aspectRatio=w+'/'+h
 area.style.width=(100*zoom)+'%'
 const img=new Image();img.alt=title;img.src=images['p'+n]
 area.replaceChildren(img)
 const target=matchesId()
 function matchesId(){return all.find(d=>d.id===active&&sala(d)?.slot===chosen)}
 if(!target)active=null
 mode.disabled=busy||!connected
 status.textContent=!connected?'Sem conexão. Aguarde para editar.':notice||'Posições compartilhadas pelo Firebase'
 mode.textContent=editing?'Concluir posições':'Posicionar PCs'
 mode.setAttribute('aria-pressed',editing)
 area.classList.toggle('placing',!!active)
 if(!editing)for(const r of visible){
 const pin=document.createElement('button')
 const x=n===4?r.alt:r.left
 pin.style.left=x/12+'%';pin.style.top=r.top*w/(12*h)+'%'
 pin.setAttribute('aria-pressed',r.slot===chosen)
 pin.title=r.name+' · '+(counts.get(r.slot)||0)+' equipamentos'
 pin.setAttribute('aria-label',pin.title)
 pin.textContent=counts.get(r.slot)||'·'
 pin.onclick=()=>{search.value='';select(r.slot)}
 area.append(pin)
 }
 const query=norm(search.value)
 const matches=all.filter(d=>(chosen===-2||(sala(d)?.slot??-1)===chosen)&&norm([d.name,d.location,d.ip,d.patrimony,d.mac].join(' ')).includes(query)).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR',{numeric:true}))
 $('h2').textContent=chosen>=0?rooms[chosen].name:chosen===-1?'Sem sala vinculada':'Campus inteiro'
 $('.count').textContent=matches.length+' de '+all.length+' equipamentos'
 $('.note').textContent=n===4?'Planta alternativa. Salas 05 e 06 e cantina aparecem na planta 01.':n===2?'Localização aproximada por bloco. Confirme a sala no mapa lógico.':'Os números indicam equipamentos por sala. Selecione um ponto para consultar.'
 if(editing)$('.note').textContent=(target?'Clique na planta para posicionar '+target.name+'. ':chosen<0?'Escolha uma sala. ':'Escolha um equipamento na lista e clique na mesa. ')+'As alterações ficam visíveis para quem tem acesso ao mapa. Use + para ampliar.'
 for(const d of all){
 if(sala(d)?.slot!==chosen)continue
 const xy=point(d)
 if(!xy)continue
 const dot=document.createElement('button')
 dot.className='seat';dot.title=d.name;dot.setAttribute('aria-label','Mesa de '+d.name)
 dot.textContent=d.name.match(/[0-9]+$/)?.[0]||'PC'
 dot.style.left=xy[0]*100+'%';dot.style.top=xy[1]*100+'%'
 dot.setAttribute('aria-pressed',active===d.id)
 dot.onclick=()=>{if(editing){choose(d)}else{root.close();go(d.id)}}
 area.append(dot)
 }
 list.replaceChildren()
 for(const d of matches){
 const b=document.createElement('button'),label=document.createElement('strong'),detail=document.createElement('span')
 label.textContent=d.name+' ↗'
 detail.textContent=[d.ip,d.location||'Local não informado',d.patrimony&&'Patr. '+d.patrimony].filter(Boolean).join(' · ')
 b.append(label,detail);b.title='Ver no mapa lógico';b.onclick=()=>{root.close();go(d.id)}
 if(editing){
 const placed=point(d)
 label.textContent=d.name+(placed?' · posicionado':'')
 b.title='Escolher para posicionar'
 b.setAttribute('aria-pressed',d.id===active)
 b.onclick=()=>{search.value='';select(sala(d).slot);choose(d)}
 b.disabled=!sala(d)||busy||!connected
 list.append(b)
 if(placed&&chosen===sala(d)?.slot){
 const clear=document.createElement('button')
 clear.textContent='Remover posição de '+d.name
 clear.disabled=busy||!connected;clear.onclick=()=>save(d,null)
 list.append(clear)
 }
 }else list.append(b)
 }
 if(!matches.length)list.textContent='Nenhum equipamento encontrado.'
 }
 floor.onchange=()=>{search.value='';zoom=1;chosen=rooms.find(r=>+floor.value===4?r.alt:r.plan===+floor.value).slot;draw()}
 picker.onchange=()=>{search.value='';select(+picker.value)}
 search.oninput=()=>{if(search.value)chosen=-2;draw()}
 $('.zoomIn').onclick=()=>{zoom=Math.min(6,zoom+.5);area.style.width=zoom*100+'%'}
 $('.zoomOut').onclick=()=>{zoom=Math.max(1,zoom-.5);area.style.width=zoom*100+'%'}
 $('.back').onclick=()=>root.close()
 root.onclose=()=>{notice='';status.textContent='';editing=false;active=null;all=[];list.replaceChildren();area.replaceChildren();search.value=''}
 function update(devices,data,online){
 const catalog=data?.catalog
 if(!catalog||!Array.isArray(catalog.rooms)||![1,2,3,4,5].every(i=>catalog.images?.['p'+i]?.startsWith('data:image/png;base64,'))){
 update.reset();root.close();return
 }
 rooms=catalog.rooms
 index=new Map(rooms.map(r=>[norm(r.name),r]))
 images=catalog.images;seats=data.seats||{};connected=online;all=devices
 datalist.replaceChildren(...rooms.map(r=>new Option(r.name,r.name)))
 draw()
 }
 update.reset=()=>{
 rooms=[];index.clear();seats={};images={};all=[];active=null;expected=null;chosen=0;connected=false;editing=false;notice=''
 floor.value='3';picker.replaceChildren();datalist.replaceChildren();area.replaceChildren();list.replaceChildren()
 $('h2').textContent='';status.textContent='';$('.count').textContent='';$('.note').textContent=''
 }
 return update
}
